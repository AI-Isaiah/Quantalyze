---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
round: 4 (narrow re-review of the plan 274-08 gap closure)
reviewed: 2026-12-10T14:01:43Z
depth: deep
scope: "git diff 82894494e d838d8a6f -- . ':!.planning' (commits 4f4d791cf, 0247c9065, 3f76faa70)"
head: d838d8a6f
files_reviewed: 10
files_reviewed_list:
  - analytics-service/services/job_worker.py
  - analytics-service/services/nav_twr.py
  - analytics-service/tests/test_allocator_equity_realized_basis.py
  - analytics-service/tests/test_binance_income_walk.py
  - analytics-service/tests/test_csv_analytics_runner.py
  - analytics-service/tests/test_derive_broker_dailies_dualmode.py
  - analytics-service/tests/test_job_worker.py
  - analytics-service/tests/test_nav_twr.py
  - analytics-service/tests/test_okx_reach_guard.py
  - analytics-service/tests/test_stitch_composite_job.py
findings:
  critical: 0
  warning: 1
  info: 4
  total: 5
  necessity: 0
status: issues_found
---

# Phase 274: Code Review Report, round 4 (plan 274-08 gap closure)

**Reviewed:** 2026-12-10T14:01:43Z
**Depth:** deep (cross-file: derive, composite member, `nav_marks_apply`, the combiner, the transfer crawl, ccxt's exception mapping)
**Files Reviewed:** 10
**Status:** issues_found

## Summary

Plan 274-08 does what it says:
- It reverses the plan-05 Binance flow bound (`BINANCE_DEPOSIT_TERMINUS_DAYS = None`, `nav_twr.py:139`).
- It adds `_drop_binance_flows_before_the_series` (`job_worker.py:6317-6377`) at the single-key derive (`:11803-11815`) and at the composite member (`:16078-16105`).
- It keeps `_binance_write_floor_day`.
- It adds `_is_ccxt_network_error_class` (`:5349-5364`), so a non-network realized-read failure degrades only its composite member (`:15997-16003`).

All three gaps are **RESOLVED**:
- I re-ran each reproduction against the real derive and the real composite.
- Each fix neutered alone turns its reproduction RED again.
- The RESEARCH section 4 hazard (an old deposit opening the series with invented flat days) cannot return in either path.

There is no new MEDIUM-or-higher defect in the plan-08 diff. The one WARNING (WR-01) is a crash I hit while probing the hazard. It is pre-existing: it reproduces with the clip neutered and with the 85-day bound restored, Bybit has the same crash, and the phase base crashes on the same input one loop later. It is reported because it is reachable and nothing records it.

Already known from the parallel silent-failure hunt and not re-reported: SF-M1 (flows are priced before the clip) and SF-M2 (the F1 predicate keys on `NetworkError` instead of `OperationFailed`, and the log drops the class).

Gates run at HEAD `d838d8a6f`, analytics-service venv:
- Full suite (`pytest -n 8 tests/`): **23359 passed, 104 skipped, 2 xfailed**, exit 0.
- CI's mypy invocation (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): **Success: no issues found in 152 source files**.
- `git status --short` was empty before this file was written. The only change is this file.

Necessity: I read `necessity-review.md`. None of the findings qualifies. IN-02 is unreachable code, which the rubric files under code quality rather than necessity.

How I reproduced: scratch pytest files outside the repo import the committed harnesses:
- `TestBinanceMarksOwnedDayOlderThanTheFlowFloor._run` for the derive (the real derive, the real combiner and the real transfer converter, with a transfer fake that honours `since`, and marks seeded from a NAV dict);
- the `test_stitch_composite_job.py` helpers for the composite.

Each neuter is a `patch` in the test process. No source file was edited.

## Per-gap verdicts

| id | verdict | evidence |
|---|---|---|
| R3-H1 (derive, marks gap across the 85-day line) | **RESOLVED** | Every row of round 3's table now equals the rule-5 value. Restoring the plan-05 bound (`FLOW_TERMINUS_DAYS_BY_VENUE["binance"] = 85`) or passing `first_mark_day=None` into the clip each brings back about 0.05 (table below). The committed `TestBinanceMarksGapAcrossTheIncomeReach` pins the five-night and one-missed-night arms. |
| R3-H2 (composite member, pre-floor flow booked as P&L) | **RESOLVED** | The committed test puts the deposit on a marked day (95): HEAD 0.009615 = `10 / nav[96]`, plan-05 bound 4.8173. I added the gap shape round 3 described: HEAD equals rule 5, the plan-05 bound gives 4.5 to 4.7 (table below). |
| F1 (= R3-L1, composite transient raise ignored the error class) | **RESOLVED** within the scope CONTEXT [Gap closure, F1] decides. SF-M2 stays open with the fixer. | The predicate matrix matches the docstring. A neuter of each arm turns its tests RED (below). |

### R3-H1: rerun (real derive; marks daily from 92 or 100 days back except the gap; NAV +10 a day, +5000 on the deposit day)

Expected = `(nav[probe] - nav[base] - 5000) / (nav[base] + 5000)`, from `nav_marks_apply` rule 5 and the fixture's own NAV dict.

| gap (days back) | deposit | probe (first mark after gap) | HEAD | expected | plan-05 bound | clip `first_mark_day=None` |
|---|---|---|---|---|---|---|
| 84-88 | 87 | 83 | 5.712e-04 | 5.712e-04 | **0.0506** | **0.0506** |
| 85-88 | 86 | 84 | 4.760e-04 | 4.760e-04 | **0.0505** | n/r |
| 86 (one missed night) | 86 | 85 (the floor day) | 1.904e-04 | 1.904e-04 | **0.0502** | **0.0502** |
| 85-95 (marks from 100) | 90 | 84 | 1.142e-03 | 1.142e-03 | **0.0512** | **0.0512** |
| 84-88 (control) | 84 | 83 | 5.712e-04 | 5.712e-04 | 5.712e-04 | 5.712e-04 |

Why the gap is closed by construction rather than by these cases:
- The clip day is `min(first P&L day, first mark day)`, so it is never later than the first mark S.
- Rule 5 reads flows only on days strictly after a previous mark p ≥ S.
- Rule 3 reads only the flow on S.
- Rule 10 moves a flow from d+1 to d with d ≥ S.

So no flow the marks read can be clipped, and `since=0` fetches it.

### R3-H2: rerun with a gap (composite member; window opens 110 days back; marks from 100 except the gap; real combiner)

| gap | deposit | probe | HEAD | expected (rule 5) | plan-05 bound |
|---|---|---|---|---|---|
| 86-88 | 87 | 85 | 6.5466e-03 | 6.5466e-03 | **4.5405** |
| 84-90 | 88 | 83 | 1.3136e-02 | 1.3136e-02 | **4.6606** |

The composite clip reads the member's marks with the same `window_end` filter as `_apply_member_marks` (`job_worker.py:16087-16096` against `:15446-15449`), so its first mark day is the first mark the apply uses.

### F1: predicate and neuters

`_is_ccxt_network_error_class` on ccxt 4.5.89:
- True: RequestTimeout, ExchangeNotAvailable, InvalidNonce, RateLimitExceeded, DDoSProtection, OnMaintenance, ChecksumError, NetworkError.
- False: OperationFailed (SF-M2, known), AuthenticationError, PermissionDenied, AccountSuspended, ExchangeError, BadSymbol, BadResponse, NullResponse, KeyError, `binance` (an exchange class ccxt exports), `""` and None.

Neuters:
- Predicate patched to always True: all 15 cases of `test_ccxt_member_non_network_realized_failure_degrades_only_that_member` (3 venues × 5 classes) go RED with the raised `NetworkError`.
- Predicate patched to always False: all 9 cases of `test_ccxt_member_transient_realized_read_failure_retries_the_job` go RED.

The arm is order-correct: a permanent token beside a fetch error still degrades by the permanent token (`:16003-16005`).

### Plan deviation 1 (the R3-H1 oracle): correct, not weakened

The plan wrote the expected row as `(nav[d] - nav[base] - 5000) / nav[base]`. The executor changed the denominator to `nav[base] + 5000`. That is the right value, for three reasons:
1. `services/nav_marks_apply.py` is not in this diff, so the rule the oracle cites was not moved to fit the code. Rule 5 (`nav_marks_apply.py:47-54`) puts a gap-day flow in the base: `base = level(p) + sum(F_g)` and `r = (M_d - base - F_d) / base`.
2. The compose identity gives the same thing independently. The compose treats a gap day as r = 0 with its flow, so the level steps to `level(p) + F_gap`. The single return must then land on the mark, `(level(p) + F_gap)(1 + r) = M_d`, which is the corrected formula. The plan's formula would not roll back onto `M_d`, which breaks the SC-3 pin.
3. The tolerance separates the two. Measured on the 85-88/84 case: rule 5 gives 4.760e-04 and the plan's formula 4.998e-04, about 5 percent apart, against `rel=1e-3`. The tests also keep the absolute `abs(row) < 1e-3` assertion, and the RED arms print about 0.05.

## Task 2: can the RESEARCH section 4 hazard return?

**No, in either path.** Measured cells, each with a deposit 200 days back:

| path | P&L | marks | what reached the combiner | outcome |
|---|---|---|---|---|
| derive | realized from 80 back | none | no flow | first row on the first income day (pinned by `TestBinanceFlowsAreClippedAtTheSeriesStart`) |
| derive | realized from 80 back | from 120 back | no flow (clip = 120) | writes start at the 85-day write floor |
| derive | none | none | the 200-day flow, unclipped | the combiner returns an empty series without P&L records, so the derive refuses `<2 interpretable daily-return days` and writes nothing |
| derive | none | from 5 back | n/a | crashes before any write (WR-01, pre-existing). A direct helper call (`realized=[]`, `funding=[]`, `first_mark_day` set) drops every flow older than the mark and filters the instants in place |
| composite | realized from 80 back | none | no flow | first published member day = 80 back |
| composite | realized from 80 back | from 95 back | no flow | first published member day = 94 back (the first mark has no base, rule 4) |
| composite | none | none / from 95 | n/a | `insufficient_history` degrade |

The remaining shape is first mark S older than the first P&L day R. There, flows in [S, R) are kept and may open days before R. Every such day is on or after S, and rule 6 (`nav_marks_apply.py:55-58`) removes every input day on or after S. A refused apply writes nothing: the derive returns FAILED above every write (`job_worker.py:12402-12431`), and in the composite `MarkApplyRefusal` stops the build. Neutering the clip turns both committed pins RED (`['2026-05-24']` reaches the combiner).

One wording gap (IN-01): with no P&L day and no mark, nothing is clipped. "Dropped before the combine" is not literally true there. It is harmless only because the combiner opens no day without a P&L record.

## Warnings

### WR-01 (WARNING, pre-existing; not introduced by plan 274-08 or by Phase 274): a ccxt key with stored marks and no P&L in its read window crashes the derive with `AttributeError`

**File:** `analytics-service/services/job_worker.py:12646` (the Binance/OKX write-floor filter) and `:13492` (the rows payload, reached by Bybit). Root cause: `analytics-service/services/nav_marks_apply.py:249-256` (`_output_index`).

**Issue:** with no realized records and no funding rows, `combine_realized_and_funding` returns an empty float series on a `RangeIndex`. `apply_marks` then builds its output index in "the input's flavor". The input is not a `DatetimeIndex`, so the output is a `pd.Index` of ISO strings. The next `ts.date()` raises `AttributeError: 'str' object has no attribute 'date'`. It escapes as `unknown`, is retried on the transient budget, and never becomes a named refusal.

**Measured:**
- Real derive, marks from 5 days back, `realized=[]`, `funding=[]`: Binance raises at `:12646` and Bybit at `:13492`.
- Binance still crashes with the clip neutered to identity and with the 85-day bound restored.
- One funding row makes the derive succeed.
- At the phase base (`09d75190`) the same Binance input reaches the rows-payload loop (`ts.date()` at base `:13349`/`:13361`), so the crash predates the phase. Phase 274 only moved it earlier.

**Reach:** a key whose marks are stored and whose read window holds no fill and no funding fee:
- an idle Binance futures account for 85 days with no open position (an open perp position pays funding, which avoids the crash);
- a newly connected, funded key that has not traded yet, from its second night on (night one writes the first mark).

The series stops updating while the key is otherwise healthy. PROD holds 0 Binance keys, but the Bybit and OKX twins are live code.

**Fix:** fix it at the source, so the combiner's empty answer has the derive's index type:

```python
# services/broker_dailies.py, combine_realized_and_funding: an empty result keeps the
# index type every caller iterates with ts.date().
if returns.empty:
    returns = pd.Series(dtype="float64", index=pd.DatetimeIndex([]))
```

Alternatively, `_output_index` can return a `DatetimeIndex` when the input is empty and not string-typed. Pin it with the idle-key case on Binance and on Bybit, and neuter it to see RED. This is outside plan 08. It should be booked in `TODOS.md` as its own entry and not folded into this phase's fixer round.

## Info

### IN-01: CONTEXT [Gap closure, 2026-12-10] says "first realized day"; the code uses the first P&L day, and clips nothing without P&L and marks

**File:** `analytics-service/services/job_worker.py:6351-6368`

**Issue:** the clip day uses realized records plus funding rows. That is correct, because a funding-only day opens a Binance series, and the helper's docstring says so. With no P&L day and no mark the clip day is None, and every fetched flow reaches the combiner. The CONTEXT bullet wording diverges on both points. Both are harmless, as measured above.

**Fix:** reword the CONTEXT bullet: "the earlier of the first P&L day (realized or funding) and the first mark day; with neither, nothing is clipped and the combiner opens no day".

### IN-02: dead branch in `_binance_write_floor_day`

**File:** `analytics-service/services/job_worker.py:6309-6314`

**Issue:** `flow_retention_floor("binance", …)` is now always None, because `BINANCE_DEPOSIT_TERMINUS_DAYS = None` (`nav_twr.py:139`). `max(walk_day, flow_floor…)` therefore never runs. The docstring keeps it on purpose for a future cap. This is the R3-L3 lineage, now unreachable rather than redundant.

**Fix:** return the walk day directly. A future flow cap would come with its own test.

### IN-03: a non-connection aiohttp error reaches F1 as `ExchangeError`, so it degrades the member

**File:** `analytics-service/services/job_worker.py:16000-16003`. Mapping: ccxt async `base/exchange.py:286-288` (`except aiohttp.ClientError: raise ExchangeError`).

**Issue:** a truncated body (`aiohttp.ClientPayloadError`) is transient, but ccxt raises it as `ExchangeError`. F1 then degrades the member for one build. The composite publishes without that leg and flags `degraded_members`, then heals on the next build. This conforms to the decision: CONTEXT [Gap closure, F1] names ExchangeError as a degrading class. SF-M2's `OperationFailed` change does not cover it, because `ExchangeError` is not an `OperationFailed` subclass.

**Fix:** none required by the decision. If it matters, the walk can record the `__cause__` class when it is an aiohttp error.

### IN-04: the `since=0` Binance flow crawl, quantified; the venue premise is still unmeasured

**File:** `analytics-service/services/ccxt_flow_fetch.py:199-300`

**Arithmetic:**
- From the epoch to 2026-12 is about 231 windows of 90 days per kind.
- An empty window costs one request plus `rateLimit` (50 ms on ccxt binance). At about 0.3 s latency that is about 80 s per kind.
- Each kind runs inside its own `asyncio.wait_for` of `_BROKER_CRAWL_TIMEOUT_S` (900 − 90 = 810 s). This is not a standing refusal unless latency passes about 3.5 s per request.
- The composite member's crawl has no bound (pre-existing, and the same as before the phase).

Two premises are still unmeasured, because no Binance key exists to test them:
- Binance accepts a 1970 `startTime`.
- Binance serves deposit and withdrawal history older than 90 days.

The coordinator's decision rests on them, as round 3 noted. If either fails, the derive refuses by the fetch's error class rather than mis-booking, because `fetch_ccxt_transfers` bubbles every error except `NotSupported`.

**Fix:** measure both with the first real Binance key.

---

_Reviewed: 2026-12-10T14:01:43Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Disposition (orchestrator, 2026-12-10)

- R3-H1, R3-H2 and F1 are RESOLVED per this round.
- SF-M1 and SF-M2, from the round-3 silent-failure hunter appendix, were fixed by fixer F in commits `d5370a719` and `f93baf349`, merged as `merge(274-fixF)`, with the PROOF-01 RED and GREEN transcripts in the fixer hand-back. The orchestrator reviewed the diff: the clip day now has one definition (`_binance_series_clip_day`), and `realized` and `funding` are bound for Binance at the new derive cut site.
- WR-01 predates Phase 274: an empty combiner series crashes when marks exist but there are no P&L rows. It is outside the phase scope. It is booked as a MEDIUM TODOS entry at ship and gets no fixer round.
- IN-01 to IN-04: per the review rule, INFO is recorded here only. IN-04's two venue premises are carried in the ship notes as unmeasured until a real Binance key exists.

## PROOF-01 transcripts for fixer F (SF-M1 and SF-M2), copied from the fixer hand-back

All commands ran from `analytics-service/`, as `python -m pytest -q --no-cov -p no:cacheprovider ...`.

**SF-M2 (`f93baf349`):**
- Selector: `tests/test_binance_income_walk.py tests/test_stitch_composite_job.py tests/test_okx_reach_guard.py -k 'mid_walk_transient or transient_realized_read or non_network_realized'`.
- RED, with the pre-fix `job_worker.py` and `exchange.py` copied in: `29 failed, 11 passed, 262 deselected`.
  - 9 transient cases failed (OperationFailed, BadResponse and NullResponse on each of the 3 venues).
  - 18 degrade-log cases failed.
  - 2 Binance walk cases failed. Example: `OperationFailed` returned the spot-fallback row, with the log `Binance futures-income failed (falling back to BTC spot trades), exc_class=OperationFailed`.
- Restore: `cp` from the fixed backup, then `cmp` showed both files identical.
- GREEN: `40 passed, 262 deselected`.

**SF-M1 (`d5370a719`):**
- Selector: `tests/test_okx_reach_guard.py tests/test_stitch_composite_job.py -k 'unpriced or no_resolvable_price'`.
- RED, with the pre-fix `job_worker.py`: `2 failed, 2 passed`. The controls passed and both pre-series tests failed:
  - derive: `ccxt flow valuation failed structurally — ... id='dep-200': no same-UTC-day (...) price for non-stable 'OBSCURECOIN'` and `FAILED == DONE`;
  - member: `assert not [[{'seq': 2, 'venue': 'binance', 'reason': 'reconstruction_failed'}]]`.
- Restore: `cp`, then `cmp` returned ok.
- GREEN: `4 passed, 240 deselected`.

The re-verification (e157e2c57) independently re-neutered both fixes RED. Full suite on the merged tree: 23377 passed, 104 skipped, 2 xfailed. CI's strict mypy run is clean on 152 files.
