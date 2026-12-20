---
phase: 300-outofwindow
reviewed: 2026-12-20T14:27:35Z
reviewed_round_1: 2026-12-20T14:16:39Z
reviewed_at_sha: 91445ffa01599a12018c8f93416ac11ccb746110
reviewed_round_1_at_sha: 5e45109d6ef23e1364ee67f53de37eef742b1058
review_round: 2
diff_base: 689333e21
depth: deep
files_reviewed: 2
files_reviewed_list:
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_bybit_first_mark_freeze.py
findings:
  critical: 0
  high: 0
  medium: 0
  warning: 0
  info: 0
  total: 0
  resolved: 1
status: clean
---

# Phase 300: Code Review Report

**Reviewed:** 2026-12-20T14:16:39Z
**Depth:** deep (cross-file: `nav_marks_apply.apply_marks`, `broker_dailies.combine_realized_and_funding`, `transforms.trades_to_daily_returns_with_status`, `nav_twr.reconstruct_nav_and_twr`, the post-combine readers, the marks-apply seam and the key-mode anchor ladder)
**Files Reviewed:** 2
**Status:** issues_found
**Scope reported:** MEDIUM and above only, per the brief. Necessity findings (Warning/Info only by definition) were not assessed.

## Summary

I reviewed the Bybit-gated freeze before the single ccxt `combine_realized_and_funding(` call in `run_derive_broker_dailies_job`, the new pure helper `_realized_era_frozen_at_first_mark`, `_FrozenRealizedEra`, and the new test module.

**What holds, checked against the code:**

- **The seam algebra.** The frozen chain is anchored at `w_S = nav - open_pnl` on day S. The flows are the same ones the apply counts on S: dated flows plus the rule-10 moved-in amount, using `amount_prior_day` when present, exactly as `apply_marks` does. `chain_linked_twr`'s convention is `r_t = (NAV_t - NAV_{t-1} - F_t) / NAV_{t-1}`. So the rule-3 base `(w_S - F_S) / (1 + r_S)` equals the frozen chain's own `L(S-1)`.
- **Rule 6.** The apply drops every input day on or after S, so cutting the combine at S does not change which days the apply sees.
- **Live variables are not rebound.** `equity`, `balance_error`, `external_flows`, `realized`, `funding`, `open_unrealized_usd` and `_event_flow_instants` keep their live values. The DQ-02 terminus evidence, the full flows and instants handed to the apply, the anchor ladder and the completion line all read the live values.
- **Strategy mode is gated correctly.** `_returns_are_allocated` is Deribit-only, so a Bybit strategy applies every stored mark and the frozen S is always the apply's S.
- **The R2-WR-02 terminal is not stored.** It stays off because Bybit's wedge is structurally 0.0.
- **The function-local import is safe.** The new local `from services.broker_dailies import _funding_iso_day` makes the name local to the whole derive function. The only other use inside that function is in the nested `_book_switched_series`, which imports the name itself. No UnboundLocalError path.
- **mypy:** `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/job_worker.py` reports no issues.
- **Logging.** The log lines carry the closed token, the ISO day and ints only, and the scrubber leaves them unchanged.

**The tests:** `tests/test_bybit_first_mark_freeze.py` gives `48 passed`. I spot-checked two PROOF-01 rows by runtime patching from a scratchpad test, with no worktree edits:

- The helper forced to return a fallback token turns the tracer RED with `['out_of_window_flow']`.
- The era's `account_balance` set to `nav` turns `test_pre_mark_rows_ignore_the_live_wallet[key-mode-conversion]` RED at `2026-03-03`.

Both gates can fail. No arm covers the state in HR-01.

**Recorded and not re-reported:** `_reconstruct_ccxt_member` (the composite member) keeps the live anchor. It is out of scope by 300-CONTEXT.md and recorded in 300-01-SUMMARY.md, 300-02-SUMMARY.md (Record B) and 300-03-SUMMARY.md.

**Other checks:** I found no skip-trailer token in `git log 689333e21..HEAD`. The fixtures hold only synthetic values: no PROD value, no label and no id.

## Narrative Findings (AI reviewer)

## Warnings

### HR-01 [HIGH]: a flows-only realized era with a flow counted on S gives the combine no records, so the frozen derive raises `AttributeError` in both modes where today's live call succeeds

**status:** fixed in 4a585560e (the reviewer's condition, checked against `transforms.trades_to_daily_returns_with_status`'s early return on no trades; gate arm `test_a_flows_only_era_with_a_flow_counted_on_s_still_freezes` plus helper arm `flows-only-flow-on-S-gets-a-zero-record`, PROOF-01 row N20)

**Classification:** WARNING (severity HIGH; it is a regression against the base for a reachable state, and it fails the nightly derive)

**File:** `analytics-service/services/job_worker.py:6906-6915`. The cause meets `analytics-service/services/transforms.py:137` and `analytics-service/services/nav_marks_apply.py:249-256`, and it surfaces at `analytics-service/services/job_worker.py:14068`.

**The state that triggers it:**
- a stored first mark on S;
- no realized record and no funding row dated on or before S;
- at least one flow dated before S (the opening deposit);
- a flow counted on S, either dated S or dated S + 1 and made before the mark's read (rule 10);
- P&L records after S.

Example: an account funded on D0 that tops up on the first mark day and trades only after it.

**How it fails:**
1. `dated_on_s` is set by a flow: `_seen(flow.utc_day_iso)` at :6896, or the moved-in flow at :6904-6906.
2. Because of that, the quiet-S zero record at :6910 is not appended.
3. The era comes back with `realized == []` and `funding == []`.
4. `trades_to_daily_returns_with_status` returns an empty series on `if not trades:` (:137), before the flows are unioned into the index. The frozen combine therefore returns an EMPTY series.
5. `apply_marks` on an empty, non-DatetimeIndex input builds its output index from ISO strings (`_output_index`, :253-256).
6. The key-mode csv builder then calls `ts.date()` at :14068 and raises.

The live call, given the same inputs, unions the flows into the index and stores the pre-mark rows.

**Evidence:** a scratchpad pytest that drives the REAL derive through this module's own harness. Its fixture has pnl only from S + 1, a 10 000 deposit on D0 and a 500 deposit on S (or on S + 1 at 00:05Z), with `live_wallet=consistent_wallet(fx)`.

```
RAISED key on-S AttributeError 'str' object has no attribute 'date'
RAISED strategy on-S AttributeError 'str' object has no attribute 'date'
RAISED key S+1-before-read AttributeError 'str' object has no attribute 'date'
RAISED strategy S+1-before-read AttributeError 'str' object has no attribute 'date'
```

Control: the same derive with the helper patched to return `no_realized_era_before_first_mark`, which is today's live call.

```
base   rows<=S: 15 ['2026-03-03', '2026-03-04'] 0.0025 min 2026-03-03
base   degrade: []
```

**Impact:** the exception is not a `NavReconstructionError`, so it escapes the derive's typed disposition. The key and its linked strategy then fail on every nightly derive, and nothing is written. Today the same account derives cleanly. Even if the crash were guarded, the frozen output would lose every pre-mark row and S's seam row. The first stored day would then move past the D0 deposit, which is the `out_of_window_flow` state this phase exists to remove.

The helper's own docstring states the parity it is missing here: "Without it the chain would end at the last active day before S and the quiet 0.0 rows through S - 1, which the live chain stores today, would vanish."

**Minimal fix (verified):** append the zero record also when the era kept no record and no funding row. `dated_on_s` set by a flow alone must not suppress it.

```python
    if not dated_on_or_before:
        return "no_realized_era_before_first_mark"
    if dated_after and (not dated_on_s or not (kept_realized or kept_funding)):
        kept_realized.extend(
            funding_rows_to_daily_pnl_records(
                [{"timestamp": f"{s_day}T00:00:00+00:00", "amount": 0.0}]
            )
        )
```

I ran the same behaviour from the scratchpad as a wrapper around the real helper: append the zero record when the era's `realized` and `funding` are both empty. It gives `DispatchOutcome.DONE`, 15 rows on or before S that equal the live-call rows exactly, and no compose degrade reason, in key and strategy mode and in both variants.

Add a gate arm, for example `flows-only-era-flow-on-S` in `HELPER_ARMS` and a derive-level arm in `PLACEMENT_ARMS` with pnl only after S. Prove it with a PROOF-01 neuter, which reverts the condition to `if not dated_on_s and dated_after:`.

Separately, the `apply_marks` empty-input index flavour is a latent second cause: an empty input yields an ISO-string index that the derive's csv writer cannot read. Today the live path reaches it only with no records, funding or flows at all. Record it rather than fix it here, unless the fix above is rejected.

---

_Reviewed: 2026-12-20T14:16:39Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 2

**Reviewed:** 2026-12-20T14:27:35Z at HEAD `91445ffa01599a12018c8f93416ac11ccb746110`. The fix is `4a585560e669636fb2840a1d0d5f5a0be098c30f`.
**Depth:** deep. **Scope reported:** MEDIUM and above only.
**Verdict:** clean. HR-01 is fixed at its cause, the fix introduces no regression, and a re-scan of `git diff 689333e21 -- analytics-service` finds nothing new at MEDIUM or above.

### (1) HR-01 is fixed at its cause

The change is one condition in `_realized_era_frozen_at_first_mark` (`analytics-service/services/job_worker.py:6912`):

```python
if dated_after and (not dated_on_s or not (kept_realized or kept_funding)):
```

Before the fix, a flow that set `dated_on_s` suppressed the zero record. The new disjunct appends it whenever the era kept no record and no funding row. That is the case where `trades_to_daily_returns_with_status` returns early on `if not trades:` (`services/transforms.py:137`), before the flows reach the index. The early return is the cause round 1 named, and the fix answers it in the helper, where the record decision is made. It does not guard the csv writer downstream.

It also covers a case round 1 did not list: an era whose only on-or-before-S input is the rule-10 moved-in flow. `kept` is empty there, so the zero record is now appended. Before the fix that era returned an empty series too.

**PROOF-01 neuter (N20), run on a scratchpad copy of `analytics-service/`.** The worktree was never edited. The copy's `job_worker.py` was then restored from the worktree, and `cmp` reported the two files identical.

- **Neuter:** `if dated_after and (not dated_on_s or not (kept_realized or kept_funding)):` becomes `if not dated_on_s and dated_after:`, applied with `sed` to `services/job_worker.py:6912` of the copy.
- **Command:** `.venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -rf --tb=line`
- **RED:** `5 failed, 48 passed in 6.59s`. The five are exactly the N20 arms:
  - `test_a_flows_only_era_with_a_flow_counted_on_s_still_freezes[key-mode-flow-dated-S]`
  - `[key-mode-flow-on-S+1-before-read]`
  - `[strategy-mode-flow-dated-S]`
  - `[strategy-mode-flow-on-S+1-before-read]`
  - `test_the_helper_cuts_at_the_first_mark_inclusive[flows-only-flow-on-S-gets-a-zero-record]`

  The four derive arms raise `AttributeError: 'str' object has no attribute 'date'` at the csv writer (`job_worker.py:14070` and `:14082` in the copy), which is HR-01's own failure.
- **GREEN:** on the worktree, `tests/test_bybit_first_mark_freeze.py tests/test_allocator_equity_inception.py` gives `107 passed in 7.27s`.

**The derive arm's oracle is independent.** `Fixture.pre_mark_rows()` and `consistent_wallet()` are forward `Fraction` arithmetic over the fixture's own P&L and deposits. They never call the combine, the helper or the apply, so the row assertions are not circular. The arm also compares against the live-call control (the helper patched to fall back) and checks key mode's compose for `out_of_window_flow`.

### (2) No regression

- **The new disjunct is reachable only where the era kept nothing.** A kept record or funding row leaves the round-1 behaviour byte-identical. Every pre-existing arm is unchanged: 48 of 48 still pass.
- **Wider suites.** I ran the 20 other test modules that drive `run_derive_broker_dailies_job` with a Bybit path, among them `test_broker_dailies`, `test_job_worker`, `test_nav_marks_derive_apply`, `test_nav_marks_compose_roundtrip`, `test_derive_broker_dailies_dualmode`, `test_tiny_base_derive_flags` and `test_stitch_composite_job`. Result: `1376 passed, 1 skipped`.
- **mypy.** `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/job_worker.py` gives `Success: no issues found in 1 source file`.
- **The branch the fix still leaves alone.** This is the case of records kept before S, none on S, a flow counted on S and records after S. No zero record is appended there, so the chain reaches S only if the combine puts the flow day on its index. No committed arm covers it: the placement fixtures carry P&L on S. I probed it from a scratchpad test on this module's harness. The probe used the quiet-S fixture plus a 300 deposit dated S, or dated S + 1 at 00:05Z before the read, in both modes, with a consistent live wallet and a converted one. `8 passed`. The rows on or before S equal the forward oracle and the live-call control, and the compose shows no `out_of_window_flow`.

### (3) Re-scan of the phase diff

I found no new CRITICAL, HIGH or MEDIUM finding. Checked and held:

- **The freeze reads the same first mark the apply uses.** `read_key_marks` is ascending by `mark_day` (`services/nav_marks.py:467-494`), so `[:1]` is the first mark. `_marks_in_series_unit(..., None)` is the apply's own conversion for a non-MT5 series. `_marks_to_apply` is all stored marks for Bybit, because only Deribit is allocated.
- **A refused apply loses no post-S data.** Every `_marks_refusal` path returns FAILED before the csv write (`job_worker.py` lines 12992-13021), so a frozen series that ends at S is never stored on its own.
- **`_combine_balance_error = False` and `_combine_upnl = 0.0` affect only the combine's call and its meta.** `upnl_unreadable` (:12533), the R2-WR-02 terminal gate (:12627-12637) and the apply's flows (:12951-12954) read the live `balance_error`, `equity`, `open_unrealized_usd` and `external_flows`.
- **The function-local import of `_funding_iso_day` (:12460) does not shadow another use.** The derive function's only other uses (:12064 and :12204) are inside the nested `_book_switched_series`, which imports the name itself. So no `UnboundLocalError` or free-variable path exists.
- **The test harness does not read the wall clock.** `_utc_now` and `flow_coverage_terminus_day` are patched (`tests/test_bybit_first_mark_freeze.py:344-346`), so the Bybit 365-day terminus cannot turn the fixture's 2026-03 days red as the date moves on.

**Considered and not reported (below MEDIUM):**

- **The condition tests `kept_funding`, not what it yields.** A kept funding row with an undatable timestamp or a non-numeric amount is dropped by `funding_rows_to_daily_pnl_records` (`services/broker_dailies.py:193-200`), so it would still give the combine no records. The Bybit producer contract types `timestamp` as a datetime, and the fixture rows are float amounts. The state also needs such a row, no other kept record, and a flow on S at the same time. Recorded here only.
- **Funding or P&L dated S + 1 and realized before the mark's read is not moved into S.** It is inside `w_S`, but the cut leaves it on S + 1. This is the same placement the apply makes, since rule 10 moves flows only. It is a sub-minute boundary effect and not a regression.

---

_Round 2 reviewed: 2026-12-20T14:27:35Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
