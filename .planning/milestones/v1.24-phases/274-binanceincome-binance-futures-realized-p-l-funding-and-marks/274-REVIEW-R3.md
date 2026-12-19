---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
round: 3
reviewed: 2026-12-09T23:59:00Z
depth: deep
files_reviewed: 12
files_reviewed_list:
  - analytics-service/services/binance_income.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_allocator_equity_realized_basis.py
  - analytics-service/tests/test_binance_income_walk.py
  - analytics-service/tests/test_dailies_writer_no_hole.py
  - analytics-service/tests/test_derive_broker_dailies_dualmode.py
  - analytics-service/tests/test_job_worker.py
  - analytics-service/tests/test_key_mode_linked_strategy_recompute.py
  - analytics-service/tests/test_okx_archive_derive_survival.py
  - analytics-service/tests/test_okx_reach_guard.py
  - analytics-service/tests/test_stitch_composite_job.py
  - analytics-service/tests/test_tradesync_legacy_merge.py
findings:
  critical: 2
  warning: 1
  info: 5
  total: 8
  necessity: 1
status: issues_found
---

# Phase 274: Code Review Report, round 3 (final re-review of the round 2 fixes)

**Reviewed:** 2026-12-09
**Depth:** deep. I re-ran the R2-H1 reproduction through the real derive, probed it with marks
gaps, drove the real composite member with marks against a fetch that honours `since`, and
measured the old and new income walks side by side on the same bisect-backed fake.
**Scope:** the fix diff `git diff e7e9ce8c4 HEAD -- . ':!.planning'` (commits ce2c1c372, 7d14cab48,
f9af3b5fd, cd7202408). I read the full phase diff `662deaf3e..HEAD` for context, plus CONTEXT's
"after review round 2" bullets.
**Status:** issues_found

## Summary

**Severity mapping (same as rounds 1 and 2).** CRITICAL and HIGH count as `critical`, MEDIUM as
`warning`, LOW and INFO as `info`.
Counts: **CRITICAL 0, HIGH 2, MEDIUM 1, LOW 4, INFO 1.**

- Both HIGHs are phase-level. They have the same root cause as R2-H1: flows are fetched only from
  the 85-day floor, while the marks own older days. The R2-H1 fix closes the shape round 2
  reproduced, a marks-owned day older than the floor in the single-key derive. It does not close
  two neighbouring paths:
  - R3-H1: a marks gap that straddles the floor, in the derive.
  - R3-H2: the composite member, which applies every stored mark against the same 85-day flows and
    rewrites its whole series on every build.
- The MEDIUM was introduced by the fixes. The density-sized walk is better on uniform and random
  arrival, but worse than the doubling walk when fills cluster within the day. Around
  950-1000 fills a day it pushes a clustered account over the deadline that the old walk fitted.

Gates run at HEAD `ee9b14a36`:
- Full `analytics-service` suite (`pytest -n 8 tests/`): **23157 passed, 104 skipped, 2 xfailed**,
  exit 0.
- CI's mypy invocation (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/
  routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): **Success: no
  issues found in 152 source files**.
- No tracked source still names the removed `_binance_income_reach_day` or
  `_realized_reach_floor_day`. Only the round 2 review prose names them.

Necessity: I read `necessity-review.md`. One finding qualifies (R3-L3).

## Per-finding verdicts

| id | verdict | evidence |
|---|---|---|
| R2-H1 | **PARTIAL** | The round 2 reproduction is green. The neuter makes it RED again (table below). Two neighbouring paths still book a pre-floor flow as P&L: R3-H1 (derive, marks gap across the floor) and R3-H2 (composite member). CONTEXT's [Write floor, after review round 2] bullet promises "a deposit older than the flow floor is never re-booked as P&L on a stored row". R3-H1 falsifies that promise inside the derive itself. |
| R2-M1 | **RESOLVED** | `job_worker.py:15747-15752`. A verdict whose tokens are all transient raises `ccxt.NetworkError`, which `classify_exception` reads as transient. A permanent token, alone or beside a fetch error, still degrades, and it names the permanent token. The new tests cover three venues × `RequestTimeout`/`ExchangeNotAvailable`/`InvalidNonce`, the 429 arm, and permanent-beside-transient. The behaviour matches the single-key derive (`job_worker.py:10955-10962`) and round 2's own suggested fix. One residual is graded LOW (R3-L1). |
| WR-01-R | **PARTIAL** | Uniform and random arrival are fixed: the 1150/day cliff (316) becomes 203 (uniform) / 198 (random). Order independence, completeness, the per-(window,type) cap and the whole-window prefix all hold (measured below). Intraday-clustered arrival regressed. See R3-M1. |
| N2 | **RESOLVED** | `job_worker.py:15757-15779`. The composite member calls all three funding fetchers with `on_malformed="raise"` and maps `FundingRowsMalformed` to `_CcxtMemberDegrade("funding_rows_malformed")`. The test covers three venues and asserts the kwarg. CONTEXT's bullet names Binance only, while the code covers all three venues (R3-L2). |

### R2-H1: rerun (real derive, real combiner, stored marks, a transfer fetch that honours `since`)

Marks run daily from today-92. NAV rises 10 a day, and a 5000 USDT deposit lands on day D. The
stored row on D is 0.0123. The floor is today-85 (2026-09-15 at review time). The neuter patches
`_binance_write_floor_day` to `1970-01-01`.

| D (days back) | first mark | HEAD row on D | neuter row on D |
|---|---|---|---|
| 70 | 92 | 9.98e-05 (netted) | 9.98e-05 |
| 84 | 92 | 9.99e-05 | 9.99e-05 |
| 85 (the floor day) | 92 | 9.99e-05 (netted: the flow on the floor day is fetched) | 9.99e-05 |
| 86 | 92 | **0.0123 kept** | 0.0501 |
| 88 | 92 | **0.0123 kept** | 0.0501 |
| 88 | 89 | **0.0123 kept** | 0.0501 |
| 100 | 120 | **0.0123 kept** | 0.0500 |

No upsert is older than the floor, and no delete names a day older than it. The new
`TestBinanceMarksOwnedDayOlderThanTheFlowFloor` pins rows 1 and 5.

**Midnight (`_binance_write_floor_day` vs `flow_retention_floor`), measured.** Both values come
from the same `now_utc`. Over 200000 random instants from 2020 to 2030, plus 23:59:59.999,
00:00:00, a year end and 29 February, the walk day and the flow-floor day never differed. The real
exposure is the three separate clock reads:
- the realized walk (`exchange._now_ms`, read through `fetch_all_trades` near `job_worker.py:10888`);
- the flow fetch (`datetime.now` at `job_worker.py:11088`);
- the floor (`_utc_now()` at `job_worker.py:12398`).

In code order the floor is read last. A UTC midnight between the reads can only move the floor one
day later, which leaves one more stored row in place. That is the safe direction.

### WR-01-R: walk measurements (real `walk_binance_income`, a bisect-backed fake that honours `incomeType`, `startTime`, `endTime` and `limit`)

The fixture is the test's own shape: one COMMISSION row per fill and one REALIZED_PNL row every
second fill, over 85 days. The budget is `DAILY_PNL_READ_DEADLINE_S / 1.5`, about **265 requests**.

| arrival | fills/day | old walk (e7e9ce8c4) | new walk (HEAD) |
|---|---|---|---|
| uniform | 600 / 1000 / 1200 / 1500 | 157 / 157 / 316 / 316 | 113 / 157 / 216 / 249 |
| random | 600 / 1000 / 1200 / 1500 | 172 / 157 / 333 / 316 | 112 / 158 / 220 / 255 |
| 80% in a 4h block | 800 / 900 / 950 / **1000** / 1050 | 177 / 163 / 157 / **157** / 384 | 195 / 158 / 250 / **278 (over)** / 381 |
| 90% in a 2h block | 800 / 900 / 950 / **1000** / 1050 | 177 / 177 / 168 / **170** / 417 | 212 / 172 / 244 / **275 (over)** / 483 |
| 50% in an 8h block | 800 / **1000** / 1050 / 1100 | 157 / **157** / 180 / 372 | 185 / **224** / 233 / 301 |

What held:
- **Order independence.** On a random 900/day fixture (152 requests) and a clustered 1300/day
  fixture (610 requests), ascending, descending and shuffled venue order sent the identical
  request sequence and returned the exact tranId set. The sizer reads only `len(reply)` of a
  non-full reply and the bisection splits on time, so this follows from the code too.
- **Completeness.** The tranId set was exact on every walk above.
- **Whole-window prefix.** A deadline after k = 1, 3, 17, 40, 80, 120, 150 or 200 requests always
  returned exactly the rows of the whole windows before the stopped one.
- **Request cap.** The largest per-(window, type) count was 65 at 2000/day and 129 at 5000/day,
  under 200. At 10000/day the cap fires `window_request_cap` by name, which is the intended
  ceiling.

## Critical Issues

### R3-H1 (HIGH, phase-level; residual of R2-H1): a marks gap that straddles the floor books a pre-floor flow as P&L on a day inside the floor, and the wrong row then freezes

**Files:**
- `analytics-service/services/job_worker.py:12395-12402` (the Binance write floor) and `:13326-13342` (span shift and filter): the only bound is the day.
- `analytics-service/services/job_worker.py:11096-11100` (`_flow_since_ms` from `flow_retention_floor`, 85 days for Binance since this phase, `services/nav_twr.py:137`).

**Issue:** under D-05, the first mark after a gap owns one return that spans the gap days. Its
numerator is NAV(M) − NAV(B) − flows(B, M], where B is the last mark before the gap. When B is
older than the floor, the flows on the gap days below the floor are not fetched. M is on or after
the floor, so the write floor lets its row through. The flow is read as P&L.

**Proof (run).** I used the same harness as the table above, with marks seeded daily from today-92
except the gap days. The control lifts only the flow floor (`flow_retention_floor` returns None,
so `since=0`). The write floor stays at 85.

| gap (days back) | deposit | probed day | HEAD | flow floor lifted |
|---|---|---|---|---|
| 84-88 | 87 | 83 | **0.0506** | 5.7e-04 (correct) |
| 84-87 | 86 | 83 | **0.0505** | 4.8e-04 |
| 86 (one missed night) | 86 | 85 (the floor day) | **0.0502** | 1.9e-04 |
| 84-88 | 84 (inside the floor) | 83 | 5.7e-04 | 5.7e-04 (control) |

**Failing scenario:** a Binance key misses one nightly mark, on day G, and its owner deposits 5000
on G. Every night while G is inside the floor, the row for G+1 is correct. On the night the floor
reaches G+1, the flow on G drops out of the fetch, and G+1 is overwritten with the deposit as +5%.
The next night G+1 is older than the floor, so the derive never writes it again and the wrong row
stays for good. This is silent: the outcome is `DONE` and nothing is flagged. It needs a mark gap
next to a flow, but every gap crosses the floor exactly once. It is latent only because PROD has
0 Binance keys.

**Fix (choose one; a day-based write floor cannot close this):**
- (a) Fetch Binance flows back to the first mark day (or `since=0`, as before the phase). Clip
  flows older than the series' first return day before the combine, so a pre-reach deposit still
  cannot open the series. This closes R3-H1 and R3-H2 in one place. It partly reverses the
  recorded [Days before the reach] decision, and it rests on round 2's unverified claim that
  Binance serves deposit history beyond 85 days. No key exists to measure it.
- (b) Do not write (and do not name in the span) a marks-owned day whose base mark is older than
  the flow fetch's `since` day. In practice the write floor becomes the first mark day M ≥ floor
  whose previous mark is ≥ floor − 1.

Pin it with the one-missed-night row above. The neuter must turn it RED.

### R3-H2 (HIGH, phase-level; R2-H1 in the composite path, missed in round 2): a Binance composite member with marks older than 85 days publishes a pre-floor deposit as P&L on every composite build

**Files:**
- `analytics-service/services/job_worker.py:15796-15809`: the composite member fetches flows from `flow_retention_floor(venue, now)`, 85 days for Binance since this phase.
- `analytics-service/services/job_worker.py:15199-15227` (`_apply_member_marks`): every stored mark before the member's window end is applied (`relevant` filters by `window_end` only) against those flows.
- The composite owns its whole series and rewrites it on every build (`tests/test_dailies_writer_no_hole.py::test_h2_composite_never_opens_a_hole_and_keeps_full_series_ownership`), so the derive's "stored rows survive" protection does not exist here.

**Proof (run).** I used `tests/test_nav_marks_composite.py::run_ccxt_composite` with these
changes:
- a transfer fetch that records `since`;
- a flow converter that returns the deposit only when `since` reaches it;
- one Binance member whose window opens at today-110, with daily marks from today-100, NAV +10 a
  day, and 5000 on day D.

I ran it with the member's realized series starting at today-110 and at the real reach
(today-85), and with the harness's `flow_coverage_terminus_day` patch replaced by the real
function. All four combinations agree:

| D | flow `since` | composite row on D |
|---|---|---|
| 70 | 85 days back | 9.97e-05 (correct) |
| 88 | 85 days back | **0.0500** |
| 95 | 85 days back | **0.0501** |
| 88 / 95 | lifted (`since=0`, the pre-phase Binance behaviour) | 9.99e-05 / 1.0e-04 (correct) |

The real DQ-02 terminus does not clip this, because the deposit was never fetched, so there is no
gap evidence. This is the same reason round 2 gave for the derive.

**Reach:** the cash pass applies marks to every ccxt member (`_member_mark_seq` is set unless the
member is a Deribit member with allocated returns, `job_worker.py:16153-16158`). The member's
stored marks only need to reach past 85 days.

**Failing scenario:** a composite holds a Binance member with nightly marks. From the day one of
its deposits or withdrawals passes 85 days, every composite build publishes that day as a ±5% (or
any size) return. This is deterministic, silent and user-facing (the published composite). The
same shape on OKX past 90 days is pre-existing and not counted here. Before this phase,
`BINANCE_DEPOSIT_TERMINUS_DAYS` was None, so Binance flows were fetched from 0 and this was correct.

**Fix:** (a) under R3-H1 fixes this path too. Without (a), the composite member needs its own
bound: refuse or degrade the member (for example `flow_coverage_incomplete`), or drop
marks-owned days whose base mark is older than the flow `since`. Pin it with the D = 88 row, with
`since=0` as the neuter.

## Warnings

### R3-M1 (MEDIUM, introduced by the WR-01-R fix): density sizing regresses intraday-clustered accounts into a deadline refusal at about 950-1000 fills a day, and every new walk test is uniform

**File:** `analytics-service/services/binance_income.py:196-230` (`_read_window_type`, the span update).

**Issue:** the next span is sized from the density of the last completed leaf alone. When fills
cluster within the day, the last leaf of a chunk usually sits in the quiet hours. Its sparse
density, and an empty reply reads as one row, widens the span by up to 900×, clamped to the
window. The next chunk then runs into the next busy block, comes back full, and bisects through
several levels. Then the cycle repeats. The doubling walk at most doubled per step and did not
overshoot this way.

**Measured:** see the table above.
- At 1000 fills a day with 80% in a 4-hour block, the old walk sends 157 requests and fits. The new
  walk sends 278, over the budget of about 265. The 90%-in-2h shape is the same (170 → 275). At
  50% in 8h the new walk fits but is worse (157 → 224).
- On clustered arrival the new walk is worse at 700-850 and 950-1000 fills a day.
- Both walks are over budget above about 1050.
- The real limit for clustered accounts is about 950 a day, not the "about 1600/day" that the test
  docstring and the commit claim.
- In the single-key derive this is a refusal (transient, then permanent from attempt 2,
  `job_worker.py:10936-10962`). In the composite there is no deadline (`read_deadline_s=None`), so
  it shows up as duration instead.

**Tests:** `test_a_heavy_account_walk_fits_the_derive_deadline` and
`test_the_request_count_grows_smoothly_with_the_load` use only `_heavy_account_rows`, which places
fills uniformly. Neither can see this regression. The 1500/day case passes at 249 requests against
265, with no margin for arrival shape.

**Fix:** bound the growth per step, for example
`span = min(density_estimate, span * 2)`, while still shrinking immediately on density. Or size
from the density of the whole completed chunk (its rows over its width) rather than the last
leaf. Add a clustered fixture (80% in 4h at 1000/day) to the deadline test, and record the
clustered limit in CONTEXT and the SUMMARY. Order independence is unaffected, because the sizer
reads only non-full reply lengths.

## Info

### R3-L1 (LOW): the R2-M1 transient raise ignores the error class, so AuthenticationError, PermissionDenied or a code bug becomes "failed transiently"
`analytics-service/services/job_worker.py:15747-15752`. `daily_pnl_fetch_error` is stamped for any
exception the realized read swallows (`services/exchange.py:2971-2987`). I measured three venues
× `AuthenticationError`, `PermissionDenied`, `AccountSuspended`, `KeyError` and `BadSymbol`. Every
one ends as `NetworkError`, classified `transient` with the message
`stitch_composite: realized read failed transiently`. The class is erased, so `classify_exception`'s
permanent arm (`job_worker.py:1595-1599`) and its `unknown` "needs a human look" arm never see it.

This is LOW, not MEDIUM:
- The single-key derive treats the same token as transient whatever the class.
- CONTEXT records "as the single-key derive does".
- The code is round 2's own suggested fix.
- For a dead member key the end state matches the pre-phase code: the composite fails. Before the
  phase this happened on the funding read's `AuthenticationError`; now it happens after the
  retries run out.

Both the pre-phase code and HEAD are in tension with the founder rule that a dead key affects only
itself. The round 2 state, which degraded the member, honoured it. Suggested fix: raise transient
only when `error_class` names a `ccxt.NetworkError` subclass, otherwise degrade, and put the class
in the message.

### R3-L2 (LOW): the CONTEXT bullet says Binance funding, but the code reads all three venues in raise mode
CONTEXT's [Composite member, after review round 2] bullet says "the composite reads Binance funding
in raise mode". `job_worker.py:15761-15775` does it for OKX and Bybit too, which is a behaviour
change for live venues. The impact is bounded. The single-key derive has called the same three
fetchers in raise mode since Phase 186 (`job_worker.py:10997-11033`), so a member degrades only
where its own key's derive already refuses. The TS readers drop the server `reason`
(`src/lib/factsheet/composite-read-path.ts`), so no closed list lacks `funding_rows_malformed`. Fix
the bullet's wording.

### R3-L3 (LOW, necessity): Impossible-state guard: the `max()` and the `None` branch in `_binance_write_floor_day`
**File:** `analytics-service/services/job_worker.py:6170-6184`
**Category:** necessity
**Issue:** The walk day and the flow-floor day come from the same `now_utc`. Both are "UTC day of
now, minus `BINANCE_INCOME_REACH_DAYS`" (`binance_income.py:125-135`; `nav_twr.py:137`, `:1283-1295`,
where `FLOW_TERMINUS_DAYS_BY_VENUE` holds `binance`). They are equal by construction (measured 0 of
200000) and `flow_floor` is never None. The docstring says "the later one is taken if a UTC midnight
splits them", which cannot happen. The rubric would call a repo-provable case a Warning. It is
graded LOW here because it has no behavioural effect.
**Fix:** Keep one computation and state the equality in the docstring. Or keep the `max()` and
correct the docstring, which removes the false clock claim.

### R3-L4 (LOW): no test sends more than one production-size delete batch any more
`analytics-service/tests/test_dailies_writer_no_hole.py:409-450`. The batching test was moved from
500 days to 80 so it fits under the Binance floor, and `_RECONCILE_DELETE_IN_BATCH` was patched
from 200 to 20. The loop it exercises is the same code. But no test now proves that a long
refused span splits into several 200-date `in.()` lists. That is the case that matters for a
Deribit full-history derive, which can span thousands of days, and it is what the test's name
promises. Suggested fix: run the harness on a venue without a write floor (Deribit, or Bybit at
365 days) with the original 500-day shape and the real cap.

### R3-I1 (INFO): the re-dated tests use two conventions and read the live clock
The neuter evidence says the re-dating did not weaken what the tests prove. I widened the span
hull's start back to the floor (a plugin patching `_reconcile_hull`). That turned 8 tests RED across
`test_tradesync_legacy_merge.py` (its `gte` and `in` assertions), `test_dailies_writer_no_hole.py`
and `test_okx_archive_derive_survival.py`. The CLOBBER fixtures (11-42 days back) sit inside the
floor, so the span bound, not the floor, is what keeps them.

Two conventions now coexist:
- `test_job_worker.py` and `test_allocator_equity_realized_basis.py` lift the floor with a patch.
- The other six files compute fixture days from `datetime.now()`. Some do it per call (`_day`,
  `_recent`, `_utc_day`), some at import (`_NOW`, the class attribute `_TODAY`).

The margins to the floor are 4 days or more, so a midnight crossing between collection and run is
harmless. A crossing inside one test, between two `_day()` calls, would misalign fixture and
assertion. That window is tiny but real. Freezing `_utc_now` in the shared derive helpers would
remove it.

---

_Reviewed: 2026-12-09_
_Reviewer: Claude (gsd-code-reviewer), round 3_
_Depth: deep_

## Silent-failure hunter, round 3

- N1: RESOLVED. N2: RESOLVED for the composite (`run_sync_funding_job` drop mode stays LOW).
- F1 (MEDIUM, low end; = R3-L1 raised): the composite's transient raise treats every `daily_pnl_fetch_error` as a network error and drops its class, so a revoked or permission-less Binance member now retries the whole composite to `failed_final` instead of degrading one leg (parity with the single-key derive, larger blast radius).
- F2 (LOW): the key-mode "fewer than 2 interpretable days" exit does not apply the Binance write floor (same pre-existing gap on OKX).
- F3-F6 (LOW): floor lifted in two broad suites; long-span batching test shape; uniform-fill heavy-account pin; composite `funding_truncated` not mapped; raise mode on OKX/Bybit composites as a behaviour note.

## Disposition after three review rounds (orchestrator, 2026-12-09)

Three review rounds are spent. Per the project's review rule, the data-integrity survivors are routed to a follow-up phase, not fixed in a fourth round: R3-H1 (gap straddling the 85-day floor), R3-H2 (composite member applies every stored mark against 85-day flows), R3-M1 (density sizing on clustered fills), F1/R3-L1 (composite transient raise ignores the error class). All are latent: PROD holds 0 Binance keys (measured 2026-12-07). The pre-existing OKX twin of R2-H1 (90-day flow floor; oldest OKX mark on PROD is 44 days old on 2026-12-09, so it becomes reachable around 2027-01-24) is to be booked in TODOS.md in the ship PR (not yet booked on 2026-12-10).
