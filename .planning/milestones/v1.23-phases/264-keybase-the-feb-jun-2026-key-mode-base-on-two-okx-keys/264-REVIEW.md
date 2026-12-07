---
phase: 264-keybase
reviewed: 2026-12-06T14:50:00Z
depth: standard
files_reviewed: 12
files_reviewed_list:
  - analytics-service/services/exchange.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/okx_transfer_flows.py
  - analytics-service/tests/test_allocator_equity_compose_joiner_pin.py
  - analytics-service/tests/test_derive_broker_dailies_dualmode.py
  - analytics-service/tests/test_job_worker.py
  - analytics-service/tests/test_okx_transfer_flows.py
  - analytics-service/tests/test_okx_transfer_flows_derive.py
  - analytics-service/tests/test_okx_transfer_flows_switched.py
  - analytics-service/tests/test_okx_unit_switch_derive.py
  - analytics-service/tests/test_okx_unit_switch_edges.py
  - analytics-service/tests/test_okx_unit_switch_key_mode.py
findings:
  critical: 0
  warning: 3
  info: 9
  total: 12
  necessity: 1
status: issues_found
---

# Phase 264: Code Review Report

**Reviewed:** 2026-12-06T14:50:00Z
**Depth:** standard (plus targeted cross-file traces into `broker_dailies.py`, `nav_twr.py`, `unit_switch_series.py` and `okx_archive_job.py`)
**Files Reviewed:** 12
**Status:** issues_found

## Summary

Scope: `git diff origin/main...HEAD -- analytics-service` on `phase-264-keybase`. Decisions are read from 264-CONTEXT.md and the 264-03/04/05/06 SUMMARYs. The necessity rubric (`necessity-review.md`) was read.

What holds up:
- **Partial windows.** The typed pass runs only after a window's instType reads complete. Its rows join only when the whole window completes, and a cap or deadline stops the walk under the existing `daily_pnl_*_okx` flags, which `daily_pnl_read_verdict` refuses before any flow is booked.
- **Dedup by billId.** It works across windows and endpoints, and the 7-day copy is kept.
- **No double count with the realized walk.** Transfer rows never reach `all_bills`.
- **Replace rule.** It is applied at one seam, key and strategy mode alike.
- **Direction and sign.** The flow's sign comes from the subType, and the magnitude is `abs(balChg)`.
- **Anchor adjustment for a transfer dated today, switched path.** The anchor is reduced by the signed amount times the live coin price, and the flow is left to the next derive (SF-02 symmetry, pinned by S4).
- **Option A on the switched path is safe.** `build_switched_series` starts both segments at or after `bills_from_day` (`unit_switch_series.py`: `first_coin_ts = coin_base_day + 1`, USD funding bounded at `bills_from_day`). So `headline.index[0] >= reach` and no pre-reach day can be NaN'd and deleted.
- **The joiner pin (D-03).** It has an independent `Fraction` oracle, and its neuter turns the window-return test RED.
- **The scoping question checks out.** The local `import pandas as pd` at `job_worker.py:11627` does not change scoping: `pd` was already a function local of `run_derive_broker_dailies_job` through the import at `:13071`.

Three MEDIUM findings:
1. A `direction_conflict` rule that would permanently refuse a legitimate trading-to-trading (master/sub-account) transfer on every key of the account.
2. Option A's premise, "flow coverage starts at the bills reach", contradicts 263 WR-01's recorded fact that the archive does not serve the 1-3 days between the reach and the 3-month floor. Each transfer can then leave the KEYBASE base error frozen on the days just before it.
3. The archive rebuild's live window still uses deposit/withdrawal history (L3). That reproduces the phase's defect on archive-era rows that the nightly derive never rewrites, and it is recorded but not routed.

## Warnings

### WR-01: [MEDIUM] `direction_conflict` refuses a legitimate trading-to-trading transfer and storms every key on the account for up to 93 nights

**File:** `analytics-service/services/okx_transfer_flows.py:195-204` (refusal raised at `job_worker.py:11079-11087`, `permanent=True`)
**Issue:** The classifier refuses in two cases:
- subType 11 (in) when `from == "18"`;
- subType 12 (out) when `to == "18"`.

The OKX docs quoted in 264-03-SUMMARY say Funds transfer moves funds "between your funding account and trading account, and from the master account to sub-accounts", and that `from`/`to` are drawn from {6, 18}. A master-trading to sub-trading move, or the reverse, therefore plausibly carries `from = 18, to = 18`. That bill is a real external flow for this trading account, and it is exactly what the replace rule says the anchor (`totalEq`) gains or loses capital through.

Under the current rule the whole read refuses with `okx_transfer_bill_unreadable`. The refusal is permanent, and the bill stays inside the 93-day walk. So every key on the account, plus the strategy derive on the same account, refuses every night until the bill ages out, and no day is written in that time.

Unverified: no live master/sub transfer bill was captured. This is a docs-based reading of a case no test fixture exercises.

The bills endpoint only returns this trading account's bills. So the only field that can contradict the subType is this account's own side: `to` for an inbound bill, `from` for an outbound one.

**Fix:** Constrain only the bill's own side, and leave the counterpart unconstrained:
```python
if sub_type == _SUBTYPE_IN and beneficiary not in ("", _TRADING_ACCOUNT):
    raise _refuse("direction_conflict", sub_type)
if sub_type == _SUBTYPE_OUT and remitting not in ("", _TRADING_ACCOUNT):
    raise _refuse("direction_conflict", sub_type)
```
Update the parametrized `test_a_contradicting_account_code_refuses` and `test_a_blank_or_agreeing_account_code_passes` (`tests/test_okx_transfer_flows.py:174-190`) to add `11/from 18/to 18` and `12/from 18/to 18` as passing arms. Ask 264-07 to record whether any PROD OKX key has sub-accounts.

### WR-02: [MEDIUM] Option A treats the 93-day reach as covered, but the archive serves about 90 days, so a transfer in that band is missed on the final write of the days before it

**File:** `analytics-service/services/job_worker.py:11631-11642` (terminus), `services/exchange.py:2148-2222` (walk start at the reach); test `tests/test_okx_transfer_flows_derive.py:584-610` (D5)
**Issue:** Option A rests on "the transfer bills are read over the same walk", so OKX flow coverage is said to start at `_okx_bills_reach_day` (today − 93). But 263 WR-01 records the opposite for the same walk, in `broker_dailies.okx_zero_lead` and in the `_okx_archive_floor_day` docstring: "the bills archive is documented as the last 3 months (at most 92 days), so the 1-3 days between the two were never returned, whether or not they held a bill." Today that band is [today−93, today−90).

A transfer dated t inside that band is not returned, while the days d in [reach, t) are still written from in-reach funding rows. The last write of a day comes on the night it is the reach day, and after that it freezes (Phase 262). The day before a transfer is therefore finalized on a base that is wrong by the transfer amount, which is the exact shape this phase fixes.
- The band is usually 3 days wide, so about 2 frozen days per transfer.
- For a 95k move on a 195k account, those days carry roughly 2x returns.

This is a residual, not a regression: before 264, no transfer was booked at all. Two further points:
- Option A also means the OKX DQ-02 terminus can never fire on real data. The non-switched returns start at or after the reach because funding is cut at `realized_reach_start`, and the switched headline does too. Nothing now marks the band as untrusted.
- D5 cannot catch this. Its `FakeOkx` serves bills on today-92 and today-91, which are the days the venue is documented not to serve. So the test pins behaviour on a fixture that contradicts the venue's service window.

If the venue honours the docs, the same band already lacks realized bills on its final write. That is a 262 premise worth measuring alongside this one.

**Fix:**
1. Measure first: in 264-07, record whether `bills-archive` returns any row older than `_okx_archive_floor_day` for a PROD key.
2. If it does not, treat [reach, archive floor) as unserved. Leave those days out of the derive's upsert and its reconcile delete, so the stored row from the last fully served night stands. This is the same bound 263 applied to `okx_zero_lead` and to `covered_from` (`job_worker.py:13177`).
3. Make the option A terminus `max(reach, archive floor)` only together with that write bound. A NaN there alone would delete the rows.
4. Add a D5 twin whose fake archive drops rows older than the floor.

### WR-03: [MEDIUM] The archive rebuild's live window still books deposit/withdrawal history (L3), rebuilding frozen archive-era rows on the KEYBASE base error; recorded, not routed

**File:** `analytics-service/services/okx_archive_job.py:1685-1719` (`_live_reference`), `:2310-2327` (`rebuild_union(..., live_flows=live.flows, live_flows_from_day=live.flow_window_first_day)`)
**Issue:** `_live_reference` reads `fetch_all_trades` without `okx_transfers` and books `fetch_ccxt_transfers` deposits and withdrawals as the live flows from the 90-day floor. `rebuild_union` rolls the archive-era levels back from the live anchor through those flows. The result:
- Any funding-to-trading transfer in the last 90 days is missing from that roll.
- An on-chain move on the funding account is booked as if it hit `totalEq`, which the replace rule says it never does.
- Every archive-era day the rebuild writes therefore carries the same base error 264 was opened to fix.
- Those days are older than the reach, so no nightly derive ever rewrites them.

The archive's own `flows_by_day`, before the floor, are already type-1 bills. That makes the rebuild internally inconsistent: transfers before the floor, on-chain history after it.

264-03 records this as L3, and 264-05 restates it. It is in no ROADMAP phase, no TODOS entry and no 264-07 gate. Per CLAUDE.md rule (b) and the MEDIUM routing rule, a data-integrity limit needs an owner. Out of this diff's files, but in the phase's subject.

**Fix:** In `_live_reference`:
- pass `okx_transfers=True`;
- drain `get_and_clear_last_okx_transfer_read()` on the statement after the read;
- classify with `okx_transfer_flow_rows`, refusing by name exactly as the derive does;
- value the stable rows through the same `ccxt_rows_to_dated_flows`;
- set `flow_window_first_day` to `_okx_bills_reach_day(now_utc)`, or to the archive floor per WR-02.

Otherwise, route it to a phase now, and until then make `run_okx_archive_rebuild_job` refuse `apply` on an account with a transfer bill in its live window.

## Info

### IN-01: [LOW] A `None` transfer channel on OKX is silently read as "no transfers"

**File:** `analytics-service/services/job_worker.py:11080` (`okx_transfer_flow_rows(_okx_transfer_bills or ())`)
**Issue:** On OKX the derive always asks for the read, and every exception sets `daily_pnl_fetch_error`, which is refused. So `None` is unreachable today. But with no deposit-history fallback left, a future regression to `None` (a dropped keyword, a different reader) would book zero flows silently. The `test_job_worker` `_flow_harness` arms already run OKX on that silent path, because they patch `fetch_all_trades` and never fill the channel.
**Fix:** For `venue == "okx"`, treat `None` as a refusal, `okx_transfer_bill_unreadable` with detail `channel_unset`, and set the channel in the harnesses that need it.

### IN-02: [LOW] `okx_transfer_non_usd` refuses every key on the account for up to 93 nights on one coin transfer (by design; consequence surfaced)

**File:** `analytics-service/services/job_worker.py:11088-11107`
**Issue:** CONTEXT's currency rule chooses refusal. Before 264, a non-stable on-chain flow was priced through `_resolve_ccxt_flow_price_index`, which is still called a few lines below. Now one BTC transfer on a non-switched account stops all four keys and the strategy derive until the bill leaves the walk. This is a deliberate decision, not overruled here. 264-07 should count it explicitly.
**Fix:** None required. Keep the 264-07 storm route (revert on a storm across all four keys) covering this token.

### IN-03: [LOW] The read deadline is not re-measured for the 1.25x request count

**File:** `analytics-service/services/exchange.py:2193-2222`; `DAILY_PNL_READ_DEADLINE_S = 397.0` (`exchange.py:310`)
**Issue:** The typed pass adds 15 requests to 60. Under R2-05, a repeated deadline is permanent, so an account that read in more than about 318 s now refuses nightly. This is mitigated by 264-07's per-key duration read and its revert route (T-264-26).
**Fix:** None before deploy, beyond keeping T-264-26's route.

### IN-04: [LOW] Two clocks around midnight for option A

**File:** `analytics-service/services/job_worker.py:11628-11642`
**Issue:** The helper uses a fresh `datetime.now`, while the reach uses `_now_utc`, which is taken after the walk. A derive that crosses UTC midnight puts the reach one day after the walk's first day. If evidence exists, the terminus would then NaN, and the reconcile delete, the walk's first day. That is unlikely in practice: the nightly chain runs after 01:45Z, and for non-switched returns the terminus never fires (see WR-02).
**Fix:** Pass `_now_utc.replace(tzinfo=None)` to `flow_coverage_terminus_day`.

### IN-05: [LOW] A subType that contradicts the sign of `balChg` is resolved silently by the subType

**File:** `analytics-service/services/okx_transfer_flows.py:219`
**Issue:** A subType 11 bill with a negative `balChg` is booked as a deposit of `abs(balChg)`. A reversal or correction bill would be booked in the wrong direction without a word.
**Fix:** Refuse `direction_conflict` when `sign(balChg)` disagrees with the subType, adding one parametrized arm.

### IN-06: [LOW] S4 fails between 00:00 and 00:02 UTC

**File:** `analytics-service/tests/test_okx_transfer_flows_switched.py:232-234`
**Issue:** `min(at_0005, now - 120 s)` dates the bill on yesterday during the first two minutes of a UTC day. The test then expects a flow dated today and fails.
**Fix:** Skip or re-seed when `now - 120 s` falls before today's midnight, or take the bill's instant from `cal`.

### IN-07: [LOW] D8 asserts that some earlier day moved, not the pre-transfer base

**File:** `analytics-service/tests/test_okx_transfer_flows_switched.py:292`
**Issue:** `any(a[day] != b[day])` passes on any perturbation, including a wrong amount or the wrong sign.
**Fix:** Assert at least one earlier day against an independent roll (`roll_return`-style), as the tracer does.

### IN-08: [INFO] Phantom requirement: the `amount_established` arm cannot fire outside a test patch

**File:** `analytics-service/services/okx_transfer_flows.py:112, 232-234`; `services/job_worker.py:11261-11262, 11485-11492`
**Category:** necessity
**Issue:** `ARCHIVE_BALCHG_IS_CCY_AMOUNT` is a `Final` `True`, so `amount_established` is always `True` and `okx_transfer_coin_amount_unestablished` is unreachable in production. 264-05 says so itself. It is kept as a switch for a finding that could be reversed, so this rests on judgement (Info).
**Fix:** Keep it or remove it as a scope decision. If kept, say in the token's comment that it is a reversible-finding switch.

### IN-09: [INFO] The OKX evidence-floor swap is unreachable on real data

**File:** `analytics-service/services/job_worker.py:11662`
**Issue:** For OKX, `_okx_flow_reach` is non-`None` only when `returns.index[0] < reach`. Neither the non-switched path (funding is cut at `realized_reach_start`, realized starts at the reach) nor the switched headline (it starts at `bills_from_day`) produces that. The `retention_floor=_okx_flow_reach` branch therefore runs only under the patched-helper fixtures. This is dead code (category 3) and evidence for WR-02's point that OKX DQ-02 never fires now.
**Fix:** Fold it into WR-02's resolution, or remove it with a comment stating the invariant.

---

_Reviewed: 2026-12-06T14:50:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

---

## Silent-failure hunt (round 1, 2026-12-06), MEDIUM+ only

- **SFH-M1 [MEDIUM]** `services/okx_transfer_flows.py:219` books `abs(balChg)` in the subType's direction, so a bill whose sign contradicts its subType is booked anyway. Fix: refuse `direction_conflict` on a sign contradiction.
- **SFH-M2 [MEDIUM]** `services/job_worker.py` ~11080-11087 passes the exception class name, so the classifier's closed reason never reaches the marker or result. Fix: pass the closed reason.
- **SFH-M3 [MEDIUM]** `ARCHIVE_BALCHG_IS_CCY_AMOUNT = True` is unmeasured live and its refusal is unreachable outside a test patch. Orchestrator decision: keep True (docs plus the repo evidence in 264-03-SUMMARY; False would refuse every switched OKX key on an archive-served coin transfer) and log the count of archive-served switch-coin transfers valued under it.
- **SFH-M4 [MEDIUM]** `okx_transfer_flow_rows(_okx_transfer_bills or ())` turns an unset channel into "no transfers". Fix: on OKX refuse (transient) when the channel is None.
- LOW (recorded only, not fixed): SFH-L1 typed pass under the same read deadline (264-07 measures it); SFH-L2 `okx_transfer_non_usd` conflates causes; SFH-L3 refusal logs carry no key or strategy id; SFH-L4 no runtime signal for the replace rule's limit L1.

## Round 1 routing (orchestrator)

All MEDIUMs are data-integrity, so all are fixed. Topic A (classifier and seam): WR-01, SFH-M1..M4. Topic B (write bounds): WR-02, WR-03.

## Round 2 (code review)

**Reviewed:** 2026-12-06T19:10:00Z, head `c0a81916a`, scope `git diff origin/main...HEAD -- analytics-service`, with the focus on `git diff 03b264db0..HEAD -- analytics-service` (fixer topics A to D). The rulings and decisions come from 264-CONTEXT.md and 264-REVIEW-FIX.md: the marks carve-out, the rebuild seam `max(90-day retention, archive floor)`, the DQ-02 terminus left at the reach, a coin transfer in the rebuild's live window refusing, and M3 staying True with an info log. None of them is re-argued here.
**Reviewer:** Claude (gsd-code-reviewer), read only. Two throwaway probes were run outside the repo against the unmodified branch:
- a direct call of `_unit_segments_payload` over three nights;
- topic D's stored-band-coin scenario run through the real `run_switched_derive` harness, with stored marks added.

No source file was edited.

### Verdict per round-1 item

| Item | Verdict |
|---|---|
| WR-01 (own-side account code) | Fixed. Only `to` on 11 and `from` on 12 are checked; 18-to-18 books. |
| SFH-M1 (sign vs subType) | Fixed. The check runs after the zero skip and the unknown-subType check. The sign convention agrees with `okx_archive_classify`, which signs FLOW by `balChg`. |
| SFH-M2 (closed reason) | Fixed. `_transfer_exc.reason` reaches the marker's `error_class`. |
| SFH-M3 (assumption visible) | Fixed as decided. `amount_established` is unchanged in value; `amount_assumed` and one count-only info line were added. |
| SFH-M4 (unset channel) | Fixed. It is a transient refusal in the derive (`job_worker.py:11090`) and in the rebuild (`okx_archive_job.py:1714`). Every non-raising exit of the OKX window loop reaches `_LAST_OKX_TRANSFER_READ.set` (`exchange.py:2264`), and the channel is a `ContextVar` read in the same task (`asyncio.timeout`, Python 3.12). So no nightly path is turned into a refusal. |
| WR-02 (archive-floor write bound) | Fixed for the csv upsert and the reconcile delete. The `("", "")` span sentinel is read only at `job_worker.py:13278-13288`, and it is guarded there. |
| WR-03 (rebuild live flows) | Fixed. The rebuild now uses transfer bills with the derive's classifier and seam `max(...)`. With `live_p0` about 87 days back, which is later than the seam, no day is left without a flow source. |
| Topic C (USD segment bounded) | Fixed for the points. It introduced a disclosure regression: **R2-WR-01**. |
| Topic D (coin segment bounded) | **Incomplete.** It is a no-op on any key whose marks start before the band, and that is the founder's case: **R2-WR-02**. |

### Warnings

#### R2-WR-01 [MEDIUM] (user-facing): topic C silently and permanently drops `estimated_days` labels from band days, while their USD points carry

**File:** `analytics-service/services/job_worker.py:6511-6515` (cut `fresh_usd_start`), `:6552-6558` (`carried_estimated`) and `:6614` (`estimated_fresh` requires `day in final_days`). The cause is the change from `returns` to `_segment_returns` at `:12655` and `:13597`.

**Issue:**
- `final_days` is now built from the floor-bounded `_segment_returns`.
- `estimated_fresh` keeps a builder estimated day only when it is in `final_days`, so an estimated (R3-07) mixed day in the band `[reach, floor)` is dropped from the fresh list.
- `carried_estimated` keeps a stored estimated day only when it is before `fresh_usd_start`, which is still the builder's unbounded USD start (the reach). So the band day is not carried either.
- The stored USD point for the same day is carried (`_carry_older_points`), because it is older than the first fresh point.

The record therefore keeps an estimated return with no "estimated" label. When the day ages past the reach, nothing can restore the label, because the stored list no longer holds it.

**Measured** with a direct `_unit_segments_payload` probe (S inside the window, estimated days S-3..S):

| Night | Stored `estimated_days` | Output `estimated_days` | USD points |
|---|---|---|---|
| N (band covers the first two estimated days) | all four | only the two at or after the floor | all five carried |
| N+3 (the rest now in the band) | the two survivors | `None` | all five still carried |

Before topic C (unbounded `final_returns`) all four were kept.

**When it bites:**
- A switched OKX key in the estimate regime (no mark before the move, or a first mark on a mixed day), about 90 days after its switch, as its mixed span crosses the band.
- With the marks carve-out lowering the floor below the band, the band days are in `final_days` and the loss does not occur.
- Disclosed by neither topic C nor topic D. Topic D's disclosure pins cover `unpriced_days` and `withheld_days` only.

`withheld_days` and `unpriced_days` do not have this hole. Their fresh filter is `not in final_days`, so the builder re-names a band day every night, and the record carries it once it is older than the reach.

**Fix:** carry the stored labels up to the same seam the points use, by bounding the cut by the floor that `_unit_segments_payload` already receives:
```python
fresh_usd_start = (
    switched.usd_returns.index.min().date().isoformat()
    if len(switched.usd_returns)
    else switch.first_coin_return_day
)
if write_floor is not None:
    fresh_usd_start = max(fresh_usd_start, write_floor)
```
This also carries stored band `withheld_days`, which is harmless because they are unioned with the fresh ones. Add a two-night arm: a stored record whose `estimated_days` includes a band day. Night 2 must still list it. That arm is RED on the current head.

#### R2-WR-02 [MEDIUM] (data integrity, founder's keys): the marks carve-out disables topic D's coin bound, so band coin points are still rewritten nightly on every marked switched OKX key

**File:** `analytics-service/services/job_worker.py:12312-12317`:
```python
_okx_write_floor = min(floor, covered_from)
```
That value is then passed as `write_floor=_okx_write_floor` at `:12658` and `:13600` and applied to the coin points at `:6500-6504`.

**Issue:** The carve-out rests on "the marks own every day from their first covered day". That is true for the USD headline (csv and USD segment), but not for the coin segment. `switched.coin_returns` is native coin returns that the builder computes from the bills walk; marks never enter it. Topic D says so itself: "Coin days are native-unit returns that the builder computes from bills, not from the marks". It then concludes the carve-out "never adds a coin point", which is the wrong conclusion. When `covered_from` is older than the band, `write_floor` drops below the band and the coin filter passes every band coin point. `_carry_older_points` then drops the stored band points, because they are at or after the first fresh point, and the unserved read rewrites them. This is exactly the defect topic D was opened to fix.

**Measured** through the real `run_switched_derive` harness, topic D's scenario unchanged (floor today-8, S today-14, stored sentinels 0.777 on today-13 and 0.333 on today-10), plus daily stored marks from today-100 as in topic C's marks arm:
- night one writes every band coin day (today-13..today-9);
- night two leaves the sentinels as `{13: 0.0, 10: 0.0}`;
- this happens in both key and strategy mode.

**Why it is the live case:** 262 WR-01 and 263 SC-3 record that the founder's OKX keys are on the switched path and have a first mark older than the bills reach. So `covered_from` is older than the floor, and the coin bound is off for exactly the accounts topic D called "the live case". All six topic D arms run without marks, so none of them can see this.

**Fix:** the coin points take the archive floor without the marks carve-out. The carve-out stays for the csv and the USD segment, which the marks do own:
```python
_okx_archive_floor: str | None = _okx_archive_floor_day(_utc_now()) if venue == "okx" else None
_okx_write_floor = _okx_archive_floor
if _okx_write_floor is not None and _applied_marks is not None and _applied_marks.covered_from is not None:
    _okx_write_floor = min(_okx_write_floor, _applied_marks.covered_from)
...
_unit_segments_payload(..., write_floor=_okx_archive_floor)   # both call sites; coin filter only
```
Add the marked twin of `test_a_stored_band_coin_point_survives_unchanged_and_later_days_are_written`, both modes. It is RED on the current head, as measured above.

### Info (LOW, recorded here only, per the CLAUDE.md TODOS rule (a))

- **R2-IN-01 [LOW]** `okx_archive_job.py:1716-1724`: the rebuild refuses on any coin or classifier-refused transfer bill the walk returns, including ones dated before the seam, which the archive file owns and the rebuild drops (`okx_archive_rebuild.py:283`). This over-refuses for up to about 2 days. Fix: classify only the bills dated on or after `flow_window_first_day`.
- **R2-IN-02 [LOW]** `job_worker.py:12313` and `:13245`: `_utc_now()` is read twice for the archive floor (write floor and the 263 `covered_from` bump). A derive that crosses UTC midnight between the two can disagree by one day. Fix: compute the floor once and reuse it.
- **R2-IN-03 [LOW]** `job_worker.py:12136-12173`: the carve-out's upper bound is in practice the last mark, because `apply_marks` drops walk rows after it. One exception: a closed allocated mandate's tail (`_tail`) is kept walk-derived after the last mark. If that tail falls in the band while `covered_from` is older, band rows are written funding-only. This is narrow. Fix: when the tail is concatenated, bound it by the unlowered floor.
- **R2-IN-04 [LOW]** Topic B residual 6 (a tiny-base band day stated in `key_inputs` while its stored row survives, giving `key_inputs_mismatch`) needs a 95% NAV drop between band days, measured over a 30-day peak window that the series' first days lack. No reachable construction was found. It stays recorded, not routed.
- **R2-IN-05 [INFO]** `tests/test_okx_archive_apply.py:224` stamps `_served_by` as `"bills-archive"`, but production writes `"bills_archive"`. No arm depends on it: only coin rows read the field, and they compare it against `"bills"`.
- **R2-IN-06 [INFO]** `tests/test_okx_transfer_flows_switched.py:591` compares night two's post-floor coin points with night one's output from the same derive. That checks the two nights agree, not that the values are right. The RED-proven sentinel asserts above it carry the claim.
- **Disclosed by the fixers, not new findings:** `test_s5c` (negative guard, green before the fix by design), the marks arms of topics B and C (pins bitten only by the carve-out neuter), and topic D's disclosure-list tests (pins, measured unchanged against the pre-topic-C code).

### Tests that cannot fail: checked

- The eleven harnesses that patch the channel to `()` unconditionally are venue-agnostic and do not hide the opt-in: `run_transfer_derive` and `run_switched_derive` drive the real walk, which fills the channel only under `okx_transfers=True`. So dropping `**_okx_transfer_kwargs` from either `fetch_all_trades` call form turns the booking arms RED.
- `test_a_nan_day_older_than_the_archive_floor_is_not_deleted` inspects the delete's day list and has a non-vacuity arm (the floor day is deleted).
- The rebuild's seam arm patches `_okx_archive_floor_day` with `raising=False`, but its assertion (`live_from.flows == "2026-08-02"`) fails if the job does not use the helper.

### Round 2 summary

| Severity | Count | Items |
|---|---|---|
| CRITICAL / HIGH | 0 | |
| MEDIUM | 2 | R2-WR-01 (user-facing disclosure); R2-WR-02 (data integrity on the founder's switched keys) |
| LOW / INFO | 6 | Recorded above only |

_Reviewed: 2026-12-06T19:10:00Z. Reviewer: Claude (gsd-code-reviewer). Depth: standard plus targeted cross-file traces._

---

## Round 2 (silent-failure hunt)

**Hunted:** 2026-12-06, head `94c7750f8`, scope `git diff origin/main...HEAD -- analytics-service`, focus `git diff 03b264db0..HEAD -- analytics-service` (round 1 topics A to D). R2-WR-01 and R2-WR-02 from the code-review round are known and not re-reported here. Read only; no source edited.

**Measured (throwaway probes outside the repo, unmodified branch):**
- The classifier plus `ccxt_rows_to_dated_flows(..., price_index={})` over 16 hand-built bills (signs, whitespace, `+` prefix, exponent, NaN, `-0`, int and `None` account codes, 18 to 18, USDE as a stable, a stray `from` 6 on an outbound bill): every case books or refuses as documented, and the valuer needs no price for the stable rows (the rebuild's `price_index={}` is safe).
- `_okx_archive_floor_day` over 730 consecutive days: the floor never precedes the 93-day reach, and the gap between them is 2 days on 428 dates, 3 on 122, 4 on 124 and 5 on 56. The code and the docstrings say "1-3 days" (see IN below).
- `tests/test_okx_transfer_flows.py`, `_derive.py`, `_switched.py` and `tests/test_okx_archive_apply.py`: 303 passed.

### Verdict

No new CRITICAL, HIGH or MEDIUM silent failure. The round 1 fixes do what they say, with one partial fix (SFH-L below) and no new swallowed exception, no `except Exception` and no empty handler in the diff. What was checked, each one a way round 1 could have introduced a silent path:

| Check | Result |
|---|---|
| `None` channel read as "no transfers" (SFH-M4) | Closed in both readers. Every non-raising exit of the OKX window loop reaches `_LAST_OKX_TRANSFER_READ.set`; an exception exit leaves `None` but is preceded by `daily_pnl_fetch_error`, which the derive's verdict and the rebuild's `_check_live_realized_flags` refuse first. The ContextVar survives `asyncio.wait_for` and `asyncio.timeout` on the shipped runtime (Python 3.12, same task), the same dependency the DQ flags already have. |
| Refusal that can fire wrongly (sign conflict, own-side code) | The sign check sits after the zero skip and the unknown-subType refusal, so a zero amount or an unrelated subType never reaches it. NaN and infinite amounts are `malformed` before the sign check, so they cannot slip through `< 0` / `> 0` comparisons. Own-side check treats blank, int and padded codes correctly. Loud (named, marker), not silent. |
| Typed pass partial reads (cap, deadline, error) | All three stamp a flag the derive refuses (`daily_pnl_truncated_okx`, `daily_pnl_deadline_okx`, `daily_pnl_fetch_error`), and the rebuild refuses the first and third; the second cannot occur there (no deadline passed). |
| Rebuild seam double count | `rebuild_union` filters `live_flows` to `>= flows_from`, so the live walk's rows dated before the seam (the walk reaches back to the archive floor, the seam can be 2 days later) are dropped, not added to the archive's transfers. |
| `("", "")` span sentinel | Read only at the delete guard (`_span_start` falsy gives no delete). No other reader of `_span_start` / `_span_end` exists. |
| `returns` reassigned after `_segment_returns` is cut | No assignment to `returns` between the cut and the two call sites (the last ones are before it). |
| `_okx_write_floor` on non-OKX venues | `None`, so `_segment_returns is returns` and every upsert filter is the identity; `_applied_marks` is never touched off OKX (short circuit). |
| `amount_assumed` leaking into a stored record | Read in one place (a count for a log line); the held rows are not serialised into `key_inputs` or `unit_segments`. |

### Findings

**CRITICAL / HIGH / MEDIUM: none.**

### LOW and INFO (recorded here only, per the TODOS rule (a))

- **SFH-L1 [LOW]** `services/job_worker.py:6935-6937` and `:6975-6983`: SFH-M2 is fixed for the key-mode marker only. The closed reason is passed as `error_class`, which reaches the log line and `_record_read_incomplete`, but in strategy mode the stamp's `detail` and the result's `error_message` are built from `_token_text`, which is the token alone (`okx_transfer_bill_unreadable`). A founder reading a strategy's failed stamp still cannot tell `direction_conflict` from `malformed` without the worker log (it is there: the classifier logs the reason at WARNING, and the refusal line carries `class=`). Fix if wanted: also pass the reason as `detail` on a closed set, or accept and say so in 264-07.
- **SFH-L2 [LOW]** `services/job_worker.py:11289-11296`: the M3 count line is INFO, is logged before the later `SWITCH_ANCHOR_UNPRICED` refusals can return (so it can claim a valuation that is then not written), and nothing on the stored record says a coin transfer was valued on the unmeasured basis. This is the decided disclosure (count only); it is log-only and reads as a statement of fact when the derive then refuses. Move the line to just before the builder call if it is kept.
- **SFH-L3 [LOW]** `services/job_worker.py:13157-13172`: a derive that skips band days says nothing (no log, no flag). For a stored key this is the intended "stored row stands". For a key whose first derive follows connection, the 2 to 5 band days have no stored row, so the series starts that much later than the walk, silently. Not a data error (the days are unserved), but a first-derive log line with the count would make a short track record explainable.
- **IN-A [INFO]** The band between the reach and the archive floor is 2 to 5 days wide, not "1-3" as `_okx_archive_floor_day`'s docstring, the REVIEW WR-02 text and several test comments say (measured across 730 dates). The mechanism is unchanged; the stale count is what a reader sizes the exposure by (about 2 frozen days per transfer, per WR-02, is up to 5). Same docstring also says "Only `okx_zero_lead` reads it", which stopped being true (the write bound, the span block and `_live_reference` read it).
- **IN-B [INFO]** `services/okx_archive_job.py:1668-1670`: the rebuild's `_live_reference` keeps the `supabase` parameter unused. Harmless; noted in the fix record already.
- **IN-C [INFO]** `services/okx_archive_job.py:1681-1700`: the rebuild's walk now makes about 75 requests (was 60) under the same `_BROKER_CRAWL_TIMEOUT_S` cap and no read deadline. A walk that crosses the cap ends as `claim_budget_exceeded` (transient, named, retried), never as a short read. Same family as SFH-L1 of round 1 (264-07 measures the derive's duration; the rebuild's is not named there).
- **IN-D [INFO]** Composite OKX members still use deposit history (L4, recorded in 264-03 and in ROADMAP 263 as having no PROD member). Not re-opened.

### Round 2 (silent-failure hunt) summary

| Severity | Count |
|---|---|
| CRITICAL / HIGH | 0 |
| MEDIUM | 0 new (R2-WR-01 and R2-WR-02 stand) |
| LOW / INFO | 7 (SFH-L1 to L3, IN-A to IN-D) |

_Hunted: 2026-12-06. Reviewer: Claude (silent-failure-hunter). Read only._


---

## Round 3 (code review)

**Reviewed:** 2026-12-06, head `53f8a5535`, scope `git diff a9686b8c0..53f8a5535 -- analytics-service` (topic E: R2-WR-01 and R2-WR-02), read against `git diff origin/main...HEAD -- analytics-service`.
**Reviewer:** Claude (gsd-code-reviewer), read only. No source file was edited and nothing was committed.

**How it was measured.** Throwaway pytest probes outside the repo drove the real `run_switched_derive` harness in both modes, over chains of nights in which each night carries the previous night's record. They patched the archive floor and, where noted, `OKX_BILLS_REACH_DAYS`, so S and the mixed span could sit older than the reach (the founder's geometry). The neuters ran on a scratch copy of `analytics-service/`, and every variant was restored and checked byte-equal with `cmp`. Gates at head: the touched-area set (`tests/test_okx_transfer_flows*.py`, `test_unit_switch*`, `test_okx_unit_switch*`, `test_job_worker.py`, `test_okx_reach_guard.py`) gives `552 passed, 1 skipped`.

### Verdict per round-2 item

| Item | Verdict |
|---|---|
| R2-WR-02 (coin bound under the marks carve-out) | **Fixed.** The coin filter reads `coin_floor`, which is the raw archive floor (`job_worker.py:6508`, `:12322-12329`). Both call sites pass it (`:12669`, `:13611`). Measured in both modes: (a) marks from today-100 with S inside the reach, which is the committed arm; (b) the founder geometry, with the reach patched to 12 days, S older than the reach, and stored sentinels both older than the reach and in the band. In (b) all three sentinels survive and the days from the floor on are written fresh. Off OKX both floors are `None` and the payload is unreachable: `_unit_switch` is only set from the OKX walk's switch read (resolver at `:7279`, which is `None` off OKX). |
| R2-WR-01 (estimated labels in the band) | **Fixed as described.** Band labels survive in both modes, with no marks and with marks inside the move. They also survive when the reach is patched so that some estimated days are older than the reach and some are in the band. One estimated day is still lost on marked R3-07 keys: the first-mark day, which drops its label for good while its USD point carries. That is an older defect of the same class. It reproduces with every phase-264 floor out of play, both at head and pre-fix, so topic E did not cause it and its seam did not reach it. See R3-WR-01. |

The committed tests are RED on the pre-fix `job_worker.py` (`4 failed, 27 passed`, re-measured). The per-call-site neuters the fixer did not run were run here, and each one bites alone:
- `coin_floor=_okx_write_floor` at the key site turns `[key]` RED.
- The same change at the strategy site turns `[strategy]` RED.
- Removing the `max(..., write_floor)` turns both label arms RED.

### Warnings

#### R3-WR-01 [MEDIUM] (user-facing; PRE-EXISTING, not introduced by phase 264): the label carry and the point carry use different seams, so the first-mark day of an R3-07 key loses its `estimated` label for good while its estimated USD point carries

**File:** `analytics-service/services/job_worker.py:6516-6522` (the label cut `fresh_usd_start`), `:6564` (`carried_estimated`), `:6621` (`estimated_fresh` requires `day in final_days`), and `:6528` with `_carry_older_points` (the points cut at the first fresh point).

**Cause:** R2-WR-01 asked for the labels to be carried "up to the same seam the points use", and the two seams still differ:
- The points carry up to the **first fresh USD point** (`_carry_older_points`).
- The labels carry up to `max(builder USD start, write_floor)`.

They disagree on the first-mark day M of a key whose first mark falls on a mixed day (the R3-07 "first mark inside the move" regime, where M is itself an estimated day):
- Once the walk's input starts at or after M, the builder's USD index starts at M (`early_pnl.setdefault(first_mark, 0.0)`).
- The first day of a series has no return, so M is not in `final_days` and is not fresh.
- `fresh_usd_start` is then M, so the stored label for M is not carried either (`M < M` is false).
- The stored USD point for M does carry, because it is older than the first fresh point (M+1).
- The trigger is the input start, not the band. Negative control: with the real 93-day reach and only the floor patched, so that M sits inside the band, the label survives all three nights.

**Measured** (mixed fixture, first mark on today-10, a chain of nights with the reach patched from 20 down to 6 days, each night carrying the last record). Two floor settings were used: floor = reach - 2, and floor at 200 days, which takes every phase-264 floor out of play. The head, pre-fix and variant rows ran in both modes:

| Source | `estimated_days` after the reach passes the bills before M |
|---|---|
| head `53f8a5535`, either floor | today-13, today-12, today-11 (**today-10 lost** from reach today-13 on; its USD point is still in the segment) |
| pre-fix `a9686b8c0` | floor = reach - 2: today-12 and today-11 (today-13, which R2-WR-01 covers, and today-10 lost). Floor at 200: today-13, today-12 and today-11 (today-10 lost) |
| labels carried up to the first fresh USD point (variant below) | all four kept, on every night |

The no-marks twin keeps all six labels at head across the same walk, in both modes. Without a first mark there is no `setdefault` day that leads the USD index with no return of its own.

**Reach:**
- Every switched OKX key whose first mark landed on an estimated mixed day.
- One day per key, lost on the night the bills walk stops seeing any P&L or funding day before M. The stored list never holds it again.
- The masthead's estimated note (`unit-segments.ts`, `unitSwitchEstimatedNote`) then counts one day fewer than the figures contain.
- Not the founder's keys: their first mark is older than the move, so they are not in the estimate regime.
- The seam dates from the R3-07 carry (Phase 261), not from phase 264. It is reported here because it is the remaining hole in the class R2-WR-01 closes, and its one-line fix sits in the function topic E edited. Routing is the orchestrator's call: fix it in this phase, or book it, since it is MEDIUM and user-facing.
- The fixer's choice of the carved floor over the raw floor is neither the cause nor a cure. A key-mode run with the raw floor in the label cut also loses M once the input starts at M.

**Fix (one line, measured):** carry the labels up to the same day the points are cut at.
```python
if write_floor is not None:
    fresh_usd_start = max(
        fresh_usd_start,
        fresh_usd_points[0]["date"] if fresh_usd_points else write_floor,
    )
```
Measured with that line:
- all four labels are kept on every night in both modes, with either floor;
- the 552-test touched-area set gives `549 passed, 1 skipped, 3 failed` on the scratch copy. The 3 failures are `tests/test_okx_unit_switch_readers.py` arms that read repo files outside `analytics-service/`, and they fail identically on the unmodified head in that copy; in the worktree head runs `552 passed`.

Add a marked arm: marks from a mixed day, with `OKX_BILLS_REACH_DAYS` patched so the walk sees no bill before M (the floor patch alone cannot reach it; see the negative control). Night two must still list M. It is RED at head and at `a9686b8c0`.

### Checked (item 2: coin and USD segments after the split)

- **Labels against points, measured:** across every derive-written chain run (no marks, marks from today-100, marks starting inside the move, reach patched and unpatched, both modes), no record held a day both estimated and withheld, a withheld USD day with a USD point, or a withheld coin day with a coin point. The two exceptions are R3-IN-03 and R3-IN-04, whose states were injected.
- **By reading, not measured in general:** a carried label is older than `fresh_usd_start`, which is at least `write_floor`, and the fresh points start at or after `write_floor`. When marks are older than the reach, `fresh_usd_start` is the builder start, so a carried label could in principle sit on a day the marks give a figure. That does not arise in practice: labels name only mixed days at or before the first mark, and those days get no figure from the marks.
- **`unpriced_days`, by reading only:** the split does not touch its filter (`not in final_days`). No probe had a missing close.
- **Off OKX:** `write_floor` and `coin_floor` are both `None`, so `fresh_usd_start` and the coin filter are identical to before.

### Info (LOW and INFO, recorded here only, per the CLAUDE.md TODOS rule (a))

- **R3-IN-01 [LOW] (NEW AT HEAD and user-facing; marked keys, first switched derive only; the orchestrator may regrade):** with marks older than the band, the coin bound now starts at the raw floor. So on a derive with no stored record, the SF2-03 gap rule (`:6587`) names the band coin days in `withheld_days`, and the UI words that as "The USD figures leave those days out". But the csv holds mark-written rows for exactly those days. Measured in the marked twin's night one: csv rows for today-13..today-9 against `withheld_days` today-13..today-9. Before topic E, the carved coin floor wrote those coin points, so there was no gap.
  - The class is older: the gap rule never checks `final_days`, so gap days older than the reach on a marked key already read this way. Topic E adds the 2 to 5 band days.
  - Reach: a first switched derive at least about 88 days after S on a key with old marks, for example an allocator key with months of marks newly linked to a strategy.
  - Fix if wanted: leave a coin-gap day out of `withheld_days` when it is in `final_days`, or word coin-gap days apart in the reader.
- **R3-IN-02 [LOW] (pre-existing since topic C, first derive only):** on a first switched derive under the floor, the R2-03 seed carries stored csv rows for band days as USD points, while `estimated_fresh` drops their labels (they are not in `final_days`) and there is no stored record to carry from. Measured: USD points today-13..today-11 from the seed, `estimated_days` only today-10..today-8. The seeded value's provenance is the earlier derive, so whether it is an estimate is unknowable here. No fix proposed.
- **R3-IN-03 [INFO] (test construction):** topic D's arm `test_a_stored_band_coin_point_survives_unchanged_and_later_days_are_written` (`tests/test_okx_transfer_flows_switched.py:561`) injects band coin points into a night-one record whose `withheld_days` already names those days as gap days. At head, night two now carries those `withheld_days` (they are older than `write_floor`), so its output names today-13 and today-10 withheld while holding coin points for them. Pre-fix, night two named none. No assertion reads `withheld_days` there.
  - No derive-written chain reaches this state: a gap day is older than the first coin point and every later floor, so it never gains a point.
  - Fix if wanted: drop the injected days from the injected record's `withheld_days`.
- **R3-IN-04 [INFO]:** if the estimate flips from estimated to withheld while the span is in the band, the night writes a record that has the same day both estimated (carried) and withheld (fresh), with the withheld days keeping USD points. Measured by switching the holdings fixture between nights. Not reachable through the writers: the holdings read is unbounded, there is no retention on `allocator_holdings`, a late re-poll only overwrites the same asof day, and the closes read is unbounded. The estimate's known set therefore only grows. The opposite flip (withheld to estimated) now keeps `withheld_days` and `mixed_days_unvalued` where pre-fix it left the days with neither a label nor a point, which is the honest direction.
- **R3-IN-05 [INFO]:** using the carved floor rather than the raw floor for the label cut is not pinned by any test: both variants pass the whole file. Moot if R3-WR-01's fix is taken, since the seam then becomes the first fresh point.
- **R3-IN-06 [INFO]:** R2-IN-02 stands. `:13256` still reads `_okx_archive_floor_day(_utc_now())` a second time, although `_okx_archive_floor` now holds the same value from `:12322`.
- **R3-IN-07 [INFO] (pre-existing, outside topic E; an inference, not measured; no stored record was read):** carrying a band coin point freezes whatever value the last derive before the deploy stored. By 263 WR-01's account of the band, records written by `main` last rewrote each coin day older than the floor while it was in the band, so those historical points would keep the band-read value. Phase 264 stops new rewrites and does not repair old ones.

### Round 3 summary

| Severity | Count | Items |
|---|---|---|
| CRITICAL / HIGH | 0 | |
| MEDIUM | 1 | R3-WR-01 (user-facing, PRE-EXISTING since the R3-07 carry; the same class as R2-WR-01, on marked R3-07 keys; the fix is one line and was measured) |
| LOW / INFO | 7 | R3-IN-01 to R3-IN-07, recorded above only |

R2-WR-01 and R2-WR-02 are closed as described. Topic E introduced no MEDIUM; R3-IN-01 is the one new behaviour it adds, and it is LOW.

_Reviewed: 2026-12-06. Reviewer: Claude (gsd-code-reviewer). Depth: standard plus cross-file traces and runtime probes._


---

## Round 3 (silent-failure hunt)

**Hunted:** 2026-12-06, head `16fb37463`, scope `git diff a9686b8c0..53f8a5535 -- analytics-service` (topic E: the `coin_floor` / `write_floor` split and the `fresh_usd_start` change), read against `git diff origin/main...HEAD -- analytics-service`. R3-WR-01 and R3-IN-01 to R3-IN-07 from the code-review round are known and not re-reported. Read only; no source edited.

**Measured (throwaway probe outside the repo, driving the real `run_switched_derive` harness in both modes, unmodified branch):** one first derive (no stored record, no marks) per floor, with the founder fixture's S at today-14 and `_okx_archive_floor_day` patched to today-200, today-12 and today-8. Read-back of the stored `unit_segments`, then compared with the reader's parser (`src/lib/factsheet/unit-segments.ts`, `parseUnitSegments`).

| floor | USD segment (from_day, to_day, points) | coin points | withheld days |
|---|---|---|---|
| today-200 | 5 points, today-18 .. today-14 | 13 | 0 |
| today-12 | 0 points (`from_day == to_day == last_usd_day`) | 12 | 1 |
| today-8 | 0 points | 8 | 5 |

Same result in key and strategy mode. The `today-200` row is what `main` writes.

### Verdict

No CRITICAL or HIGH. **One new MEDIUM (SFH3-M1).** The split itself is clean: every `coin_floor` read is a coin-point filter and every `write_floor` read is a USD or label cut, no new `except`, no new swallowed value, and off OKX both are `None` so the payload is byte-identical to before. The `fresh_usd_start` max cannot make a carried label or withheld day collide with a fresh USD day (carried days are `< write_floor`, `final_days` starts at `write_floor`, so they are disjoint by construction).

### Findings

#### SFH3-M1 [MEDIUM] (user-facing, NEW since topic C, not caused by topic E; found while checking what the carved-out floors leave in the record): a first switched derive whose S sits in the reach-to-floor band stores a USD segment with no points, and the reader refuses the whole `unit_segments` record without a word

**File:** `analytics-service/services/job_worker.py:6503` (`fresh_usd_points`, from the floored `final_returns`), `:6567-6574` (the R2-03 seed, which only helps a key that already has stored csv rows), `:6602-6609` (the segment is still emitted, `from_day` and `to_day` both `last_usd_day`, `returns: []`). Refusal site: `src/lib/factsheet/unit-segments.ts:137` (`fromReturns.length === 0` returns `null`).

**Cause:** the USD segment is built from `final_returns`, which topic C cuts at the write floor. When S falls in the 2 to 5 day band between the 93-day reach and the archive floor, every USD day (all of them precede S) is older than the floor, so there are no fresh USD points. With no stored record to carry and no stored csv rows to seed from, `usd_points` is empty. Nothing in the payload refuses or flags this. The derive stores the record and finishes `DONE`. The reader's comment says "A switched strategy always has a USD segment", and it returns `null` for an empty one, so `parseUnitSegments` drops both segments and `fetch-and-build-payload.ts:1120-1123` ships the unit switch with no `unitSegments`. No log line, no `unpriced_days` or `withheld_days` entry, no DQ flag names it.

**Why it stays broken:** the next night the switch is only known from the stored record (S has aged out of the reach). That record's USD segment is empty and carrying an empty list gives an empty list. The floor moves on, so the USD days are never written. A permanent silent loss of the chart's USD segment for that key.

**Not a pre-264 defect:** on `main` the floor is `None`, and the first derive writes the days from the reach to S (the today-200 row, 5 points). The empty segment is created by the topic C bound meeting a first derive.

**Reach (concrete):** a key (or a strategy re-pointed to a key with no stored record) whose first switched derive runs 88 to 97 days after S, so that S is inside the band that night, with no marks covering the days before S and no csv rows from an earlier derive. Narrow today: the founder keys' S is far older than the reach and already has a stored record, so they cannot hit it. It applies to any future account whose unit switch is first read in that window. The orchestrator may regrade it LOW on that reach; it is user-facing, permanent once hit and silent, which is why it is booked at MEDIUM here.

**Test that already stands on this geometry without asserting it:** `tests/test_okx_transfer_flows_switched.py:546-558` (`test_no_band_coin_point_is_newly_written`, floor today-8, S today-14) produces exactly the empty USD segment and asserts only the coin side.

**Minimal fix:** when, after the carry and the seed, `usd_points` is still empty, build the segment from the unfloored returns, since there is nothing stored to freeze:
```python
# call sites pass unfloored_returns=returns beside final_returns
if not usd_points:
    usd_points = _unit_segment_points(unfloored_returns, through=switch.last_usd_day)
```
Add an arm: first derive, floor today-8, S today-14, assert the USD segment has points and the record parses (a non-empty `segments[0].returns`). Not measured with the fix applied; the geometry above reproduces without it.

### LOW and INFO (recorded here only, per the TODOS rule (a))

- **SFH3-L1 [LOW]** `services/job_worker.py:12323` and `:13256`: the archive floor is read twice per derive, at `:12323` into `_okx_archive_floor` and again at `:13256` for the span block, each from its own `_utc_now()`. A derive that crosses UTC midnight between the two would use a coin and USD bound that differs by one day from the span block's, so the span delete guard and the payload would disagree for that night. A derive lasts minutes, so the window is small, but passing `_okx_archive_floor` to `:13256` removes it (R3-IN-06 notes the duplication but not the midnight effect).
- **SFH3-L2 [LOW]** `services/job_worker.py:6516-6522`: the carried withheld days now stop at `max(builder start, write_floor)`, so a stored withheld day in the band is carried and a fresh builder withheld day in the band is also listed (the fresh list is filtered by the floored `final_days`). The union dedupes, so it is the same set, and no divergence was measured. If the builder later values a stored withheld band day, the record keeps naming it withheld although the headline has no figure for it either way. Honest, not wrong; recorded because it differs from the pre-fix carry by exactly that band.
- **SFH3-L3 [LOW]** A derive paused for more than about 91 days leaves a hole in the coin series between the last stored coin point and `coin_floor`, which the SF2-03 gap rule does not name (it only names days before the first coin point, and the stored points start earlier). The floor sits 2 to 5 days later than the reach, so this threshold is 2 to 5 days sooner than `main`'s. Not reachable for a nightly derive.
- **IN-E [INFO]** The round 2 note that `_okx_write_floor` is the raw floor lowered by the marks (`min(...)`) is now the only place the two bounds relate. The comment at `:12310-12321` states the relation; no test pins `coin_floor >= write_floor`, which `payload` relies on (a coin point is never newer-bounded than its USD twin). It holds by construction (`min`), so no arm is proposed.

### Round 3 (silent-failure hunt) summary

| Severity | Count | Items |
|---|---|---|
| CRITICAL / HIGH | 0 | |
| MEDIUM | 1 | SFH3-M1 (new since topic C, narrow reach, silent and permanent once hit; one-line fix, unmeasured) |
| LOW / INFO | 4 | SFH3-L1 to L3, IN-E |

_Hunted: 2026-12-06. Reviewer: Claude (silent-failure-hunter). Read only; not committed._


---

## Round 4 (code review)

**Reviewed:** 2026-12-06, head `417127e6d`, scope `git diff 149a78653..50baa74db -- analytics-service` (round F: the SFH3-M1 fallback through `unfloored_returns`, and the R3-WR-01 label seam). Not re-reported: R3-IN-01..07, SFH3-L1..L3, IN-E.
**Reviewer:** Claude (gsd-code-reviewer), read only. No source file was edited and nothing was committed.

**How it was measured.** Throwaway pytest probes outside the repo drove the real `run_switched_derive` harness in both modes, on a scratch copy of `analytics-service/`. They covered first derives and chains of 4 nights, each night carrying the previous record, with the floor patched. Pre-fix rows used the `149a78653` file. Every neuter was restored and checked byte-equal with `cmp`. The test file at head gives `41 passed`.

### Verdict per round-3 item

| Item | Verdict |
|---|---|
| SFH3-M1 | **Fixed in both modes.** The founder fixture (S today-14) with floor today-12 or today-8 now stores the 80-point USD segment a floor at today-200 writes. That segment stays unchanged over 4 carried nights (floors 12, 11, 10, 8), with no USD day named withheld or unpriced. Topic C's committed arm, which is a first derive with S newer than the floor, stays green. The fallback only fires when the floored headline has no USD point through S (but see R4-L1). |
| R3-WR-01 | **Fixed in both modes.** `fresh_usd_points` arrives floored at `write_floor`, so `fresh_usd_points[0]["date"] >= write_floor`. The new `fresh_usd_start` is therefore never earlier than the old one, so the change can only widen the label carry, and only up to the first fresh point. A fresh day cannot lose a label to it. Neutering the line alone turns both first-mark arms RED. |

**Fixer's two notes, judged.** (1) Fallback points older than the floor have no csv row: true, and the figures go undisclosed (R4-L2). The carry keeps them stable, and the lists stay consistent: across every chain probe (founder, estimated mixed, withheld mixed) no USD day was also withheld or unpriced, no coin day was withheld, and no estimated label lacked a point. (2) Healing a stored empty USD segment: it works, but with one seam collision (R4-IN-01). No reachable chain was found that writes such a record and then heals it.

**Neuters on the 10 new arms (whole file, each alone):**

| neuter | result |
|---|---|
| N1 `not usd_points and` dropped (always fire) | 6 RED (topic C arm x2, floor-today-10 label arms x2, first-mark arms x2) |
| N3 R3-WR-01 line reverted | 2 RED (first-mark arms) |
| N4 `final_returns` reassignment dropped | 2 RED (floor-today-6 label arms) |
| N5 `through=switch.last_usd_day` dropped from the fallback | 6 RED |
| N6 key call site loses `unfloored_returns` | 3 RED, key arms only |
| N7 strategy call site loses `unfloored_returns` | 3 RED, strategy arms only |
| **N2 condition `not fresh_usd_points` (ignores carry and seed)** | **0 RED** |
| **N8 fallback moved above the R2-03 seed** | **0 RED** |

### Warnings

#### R4-WR-01 [MEDIUM] (test gap; the code at head is correct; not user-facing): nothing pins the guard that makes the fallback wait for the carry and the seed

**File:** `analytics-service/services/job_worker.py:6584` (`if not usd_points and ...`, placed after the carry at `:6543` and the seed at `:6576-6582`); `analytics-service/tests/test_okx_transfer_flows_switched.py:745-821`.

**Cause:** the round-F arms are all first derives with no stored record and no stored csv rows. In that state `usd_points` and `fresh_usd_points` are both empty, so the arms cannot tell the shipped condition apart from a weaker one. N2 and N8 above both pass the whole file.

**Reach if either neuter lands later:**
- Under N2, every night after the first in which S is in the band rebuilds the stored USD points from the unfloored headline. That is the topic C defect again: band figures refreshed each night instead of carried. Measured: stored sentinel values of 0.777 were replaced on night 2, in both modes.
- Under N8, a first derive with stored csv rows through S replaces those seeded rows with the funding-only band points. Measured: the segment held more than the 2 seeded rows.

This guard is what keeps the fallback from firing where it should not on every night after the first. Today nothing would catch it being lost.

**Fix (an arm only; no source change), measured RED under N1, N2, N6/N7 and N8 and green at head:**
```python
# night 1: founder fixture, floor today-8, no record -> the fallback writes the USD segment
first = _unit_segments_of(await night(floor=8), key_mode)
for p in first["segments"][0]["returns"]:
    p["value"] = 0.777
second = _unit_segments_of(await night(floor=8, **stored(first)), key_mode)
assert {p["value"] for p in second["segments"][0]["returns"]} == {0.777}   # carry wins
rows = [{"date": cal.day(16), "daily_return": 0.111}, {"date": cal.day(15), "daily_return": 0.222}]
seeded = _unit_segments_of(await night(floor=8, stored_csv_rows=rows), key_mode)
assert [p["value"] for p in seeded["segments"][0]["returns"]] == [0.111, 0.222]  # seed wins
```

### LOW and INFO (recorded here only, per the TODOS rule (a))

- **R4-L1 [LOW]: the fallback also fires when S is NEWER than the floor, if every USD day from the floor through S is a withheld mixed day.** In that case it writes the days older than the floor; in real geometry these are the 1 to 3 band days before the mixed span, which are funding-only. Measured on the withheld mixed fixture (S today-8; floors today-12, -10 and -9; both modes): the USD segment holds today-93..today-14, and `withheld_days` holds today-13..today-8.
  - Pre-fix, the same runs stored an empty USD segment, which the reader drops whole. So this is the SFH3-M1 class in a second geometry, and the fallback makes the same trade the founder ruled for.
  - What is wrong is the text. The comment at `:6585` says "every USD day is older than the floor", and the docstring at `:6506` says "(S in the band, no stored record)". Both are false here.
  - Topic C's rule holds whenever the floored headline has a USD point through S. The rule gives way only when the alternative is a dropped record.
  - Fix: correct the comment and the docstring to "no USD point through S from the floor on (S in the band, or every USD day from the floor through S withheld)".
- **R4-L2 [LOW] (fixer note 1): the fallback's USD points are funding-only band figures with no csv row behind them, and no disclosure names them.** On a first derive with S in the band, the csv starts at the floor, after S. The chart's USD segment is then made entirely of days the KPI series does not hold. Their values are the ones `main` writes for the same days; `main` also wrote them to the csv. Once stored they freeze like any stored band point; on `main` they also froze as they aged out of the reach. This is accepted under the round-F ruling as the alternative to a dropped record. It is recorded so the orchestrator knows it ships undisclosed.
- **R4-IN-01 [INFO] (fixer note 2, the heal path): fallback points can sit below `write_floor`, while the carried labels are cut at `write_floor`.** So a stored withheld day that the fallback now gives a point stays named withheld.
  - Measured with an injected record (empty USD segment, today-12 withheld, estimated mixed fixture, floor today-6, both modes): today-12 ends up with a USD point, in `estimated_days`, and in `withheld_days`. Pre-fix, the same run left today-12 withheld with no point, which was consistent.
  - Reachable only through a stored empty USD segment (round-F code writes one only when the unfloored series is also empty, and none has shipped), followed by a withheld-to-estimated flip from a late holdings fill.
  - Fix if wanted: in the fallback branch, `carried_withheld = [d for d in carried_withheld if d not in final_days]`.

### Round 4 summary

| Severity | Count | Items |
|---|---|---|
| CRITICAL / HIGH | 0 | |
| MEDIUM | 1 | R4-WR-01 (test gap on the guard that orders the fallback after the carry and the seed; the code at head is correct; one arm, measured) |
| LOW / INFO | 3 | R4-L1, R4-L2, R4-IN-01 |

SFH3-M1 and R3-WR-01 are closed in key and strategy mode. Round F introduced no user-facing MEDIUM.

_Reviewed: 2026-12-06. Reviewer: Claude (gsd-code-reviewer). Depth: standard plus runtime probes and neuters._

## Round 4 (silent-failure hunt)

**Reviewed:** 2026-12-06, scope `git diff 149a78653..50baa74db -- analytics-service` (round F: the SFH3-M1 fallback through `unfloored_returns`, and the R3-WR-01 `fresh_usd_start` line). Not re-reported: R4-WR-01, R4-L1, R4-L2, R4-IN-01, and every earlier finding.
**Reviewer:** Claude (silent-failure hunter), read only. No source file was edited and nothing was committed.

**How it was measured.** A scratch copy of `analytics-service/` outside the repo, driven by the real `run_switched_derive` harness in key and strategy mode, plus one direct call of `_unit_segments_payload` with synthetic inputs. The source at head and the `149a78653` source were swapped in turn and restored byte-equal (`cmp`). `tests/test_okx_transfer_flows_switched.py` at head: `41 passed`.

**What was checked and found sound.**
- The call sites pass `returns`, which is never reassigned between the write-floor cut (`job_worker.py:12347`) and either call (`:12683`, `:13626`). So `unfloored_returns` is exactly the pre-cut headline and `_segment_returns` is exactly its floored slice. The fallback cannot mix a different series.
- The fallback points are cut `through=switch.last_usd_day`, are strictly ascending (one headline index) and end on S. Every shape `parseUnitSegments` checks (`from.to_day == S`, last point `<= S`, non-empty, finite) holds, so the reader accepts a fallback segment whenever the fallback produced at least one point.
- `final_days` widening cannot drop a real coin-gap or no-close name: a no-close day has a NaN headline and stays out of `final_days`, and the older-than-floor coin days are named by the SF2-03 gap loop whatever `final_days` holds.
- The R3-WR-01 line only widens the label carry, and only to days that have no fresh point. The estimated-to-withheld flip it might seem to worsen is measured below as unchanged.

### Warnings

None at MEDIUM or above. Round F adds no swallowed exception (no `try`/`except`), no broad catch and no default-on-error value.

### LOW and INFO (recorded here only, per the TODOS rule (a))

- **SFH4-L1 [LOW]: the residual empty USD segment is still written, with no log and no flag.** `job_worker.py:6584-6590`. When the unfloored headline also has no finite USD point through S, the fallback re-assigns `final_returns` and `usd_points` stays `[]`. The record is written with `"returns": []` and `from_day == last_usd_day`, which `parseUnitSegments` refuses whole (`fromReturns.length === 0`).
  - Measured by a direct call: a first derive, S's own return NaN (a withheld S, nothing before it in the window), floor after S, gives `{'from_day': S, 'to_day': S, 'returns': []}`, and no log line is emitted.
  - The reader does disclose it (`unitSwitchSegmentsUnavailableNote`), so a viewer is told. The writer, though, knows it is storing a record its own reader rejects and says nothing, so a nightly empty write is invisible to an operator. It is not permanent: the fallback re-runs each night and heals once a point exists.
  - The new docstring (`:6503-6506`) reads as if the fallback closes the empty-segment hole. It narrows it.
  - Fix if wanted: after the fallback, `if not usd_points: logger.warning("unit_segments: no USD point through S (switch day older than the floor and the reach); the reader will refuse the record")`. No ids, no values.
- **SFH4-L2 [LOW]: the fallback fires with no log line.** `job_worker.py:6584`. It is the only place a derive writes band days the csv does not hold (R4-L2), and nothing records that it happened. Every other seam of this derive logs its decision (the marks line at `:12302`, the Deribit moved-flows line). A single `logger.info` with the counts (points written, oldest day versus floor) would let an operator tell a fallback night from a normal one when a founder asks why the USD line starts before the KPI series. No ids and no values.
- **INFO SFH4-IN-1: the comment at `job_worker.py:12328-12331` is now false.** It says none of the older-than-floor days "enters the switched ``unit_segments`` record as a NEW point". The fallback writes exactly such points. Reword it to name the one exception (first derive, no carry, no seed).
- **INFO SFH4-IN-2 (pre-existing, measured byte-identical on `149a78653`, NOT introduced by round F): an estimated day can also be named withheld, and be drawn.** Night 1 stores the six mixed days as estimated with USD points. Night 2 loses one holdings day (`_mixed_holdings_rows_missing_one_day`) at floor today-10: the record then names today-13..-11 as both estimated and withheld (the carried label meets the fresh name), and all six days are named withheld while their carried USD points are still drawn. Output is identical before and after round F, in both modes, so R3-WR-01 neither causes nor worsens it. It needs a holdings row to disappear from a stored mixed span, which no code path in this diff does. Recorded so the "never also withheld" comment at `:6567` is not read as an enforced invariant.

### Round 4 (silent-failure hunt) summary

| Severity | Count | Items |
|---|---|---|
| CRITICAL / HIGH / MEDIUM | 0 | |
| LOW | 2 | SFH4-L1, SFH4-L2 |
| INFO | 2 | SFH4-IN-1, SFH4-IN-2 |

Verdict: the round-F diff is clean. It adds no swallowed error and writes no segment the reader refuses, apart from the all-empty residual that the reader already discloses. The undisclosed band figures are R4-L2, already ruled.

_Reviewed: 2026-12-06. Reviewer: Claude (silent-failure hunter). Depth: standard plus runtime probes._
