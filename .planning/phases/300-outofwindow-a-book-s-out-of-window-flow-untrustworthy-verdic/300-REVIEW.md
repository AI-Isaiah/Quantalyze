---
phase: 300-outofwindow
reviewed: 2026-12-20T14:16:39Z
reviewed_at_sha: 5e45109d6ef23e1364ee67f53de37eef742b1058
diff_base: 689333e21
depth: deep
files_reviewed: 2
files_reviewed_list:
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_bybit_first_mark_freeze.py
findings:
  critical: 0
  high: 1
  medium: 0
  warning: 1
  info: 0
  total: 1
status: issues_found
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
