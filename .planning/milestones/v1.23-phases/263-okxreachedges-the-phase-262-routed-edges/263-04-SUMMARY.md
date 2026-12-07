---
phase: 263-okxreachedges-the-phase-262-routed-edges
plan: 04
subsystem: analytics-service
tags: [deribit, sfox, mt5, marks, nav-mark, refusal, early-write, sc-4]
status: complete

requires:
  - phase: 262-okxreachguard
    provides: "the early-write pattern of plan 03: `_write_nav_mark_for_this_derive`, `_nav_mark_written_early`, and the guarded tail call"
  - phase: 263-03
    provides: "file ownership of services/job_worker.py (waves serialized)"
provides:
  - "The Deribit early mark write: a Deribit derive stores the closed UTC day's mark right after its summaries read, before the empty-ledger, crawl, completeness, valuation, reconstruction and kill-switch refusals"
  - "A measured refusal table, kind, reachability and verdict for each of Deribit, sFOX and MT5 at HEAD, with the reassignment census 263-05 and 263-07 read"
  - "PROD gap counts per venue (counts, dates and class tokens only)"
affects: [263-05, 263-07]

actuals:
  tokens: 5160     # chars/4 over the realized analytics-service diff (20640 chars)
  tasks: 3
  commits: 3       # measured: git rev-list --count plan_head_before..HEAD, taken before this SUMMARY's own commit
plan_head_before: ed7b5cb32676eee60e8846e73c39f6e9ac3026ef
plan_head_after: 55670c98ea84862c1fc5a812d0319dcfe8bb0309
commits: 3

tech-stack:
  added: []
  patterns:
    - "Deribit joins the ccxt venues on 262 plan 03's early-write shape: two statements right after the equity assignments, the tail guarded by `_nav_mark_written_early`"

key-files:
  created:
    - analytics-service/tests/test_nav_mark_before_refusal_venues.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_nav_marks_reads.py
    - analytics-service/tests/test_job_worker_flipretry.py
    - analytics-service/tests/test_worker_isolation_e2e.py

key-decisions:
  - "Deribit is a confirmed loss and is fixed here with the 262 plan 03 shape; the equity snapshot cannot be re-read and a closed day cannot be re-marked."
  - "MT5's two server-clock refusals keep refusing before any write: the founder's ruling of 2026-12-01 (CONTEXT \"SC-4 MT5 clock gate\", verbatim choice \"Keep refusing (Recommended)\")."
  - "sFOX is a confirmed loss on every reachable post-read site (CONTEXT's CORRECTED \"SC-4 sFOX\" bullet); measured here, fixed in 263-07."

requirements-completed: []
---

# Phase 263 Plan 04: SC-4 measurement for all three venues and the Deribit early mark Summary

A Deribit derive now stores the closed UTC day's mark right after its account-summaries read, so the empty-ledger refusal, the cash-pass timeout, the ledger incomplete and scope refusals, the ledger valuation refusal, the NAV reconstruction refusal and the dormant smoothed-basis kill-switch can no longer throw the night's mark away; the shared tail skips its own call, so a derive writes once and records a refused mark once. Deribit, sFOX and MT5 each carry a measured refusal table and verdict below.

## What shipped

1. `services/job_worker.py`, inside `run_derive_broker_dailies_job` only, the Deribit branch: ONE block (a 4-line comment and two statements, `_stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()` then `_nav_mark_written_early = True`) directly after `upnl_unreadable = account_state.upnl_unreadable` and before `pnl_basis = (`. Nothing else in the file changed (6 inserted lines; no sFOX, MT5, ccxt, writer or Phase 261 line).
2. `tests/test_nav_marks_reads.py`: the writer call-count pin in `test_every_uniform_read_venue_stamps_its_read_time_where_it_reads` 2 -> 3 with the dated `# 2026-12-01 Phase 263 SC-4` note; the `_mark_read_at = _utc_now()` count stays 4.
3. `tests/test_nav_mark_before_refusal_venues.py` (new): 8 test functions, 10 collected cases. `TestADeribitRefusalKeepsItsMark` (empty ledger, cash-pass timeout, ledger incomplete and scope refusal [2 cases], ledger valuation, NAV reconstruction [2 cases], dormant kill-switch) and `TestOneWritePerDeriveOnDeribit` (clean derive, refused mark).
4. Two census test stand-ins widened under the intent-change rule (below).

## Commits

| Commit | Message |
|--------|---------|
| 512368eb6 | fix(263-04): a refused Deribit derive stores the day's mark its summaries read made |
| 4bef38639 | test(263-04): every reachable Deribit refusal keeps the mark, one write per derive |
| 55670c98e | test(263-04): Deribit read stand-ins carry the fields the early mark reads; PROOF-01 counts |

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug in test stand-ins, the intent-change rule] Two hand-rolled Deribit account states lacked the fields the early mark reads**
- **Found during:** Task 3 step 2 (the census run after Task 2).
- **Issue:** 3 census tests failed with `AttributeError: 'types.SimpleNamespace' object has no attribute 'native_upnl'` (or classified `unknown`). A refused Deribit derive now runs the mark seam before its refusal, and the seam reads `native_upnl`, `native_options_value`, `native_balance`, `native_options_session_upl` and `index_usd_snapshot` off the account state. Their `SimpleNamespace` stand-ins carried only the five fields the pre-263 branch read. The failing assertions were never about the mark; they were red solely because the mark seam now runs first.
- **Fix:** each stand-in gains the five fields as empty mappings, with a dated note beginning `# 2026-12-01 Phase 263 SC-4: the mark seam runs before this refusal on Deribit, so the stand-in carries the read fields the mark's open profit and native detail are taken from.` No assertion was narrowed or weakened, and no production line changed.
- **Files modified:** `tests/test_job_worker_flipretry.py` (`_deribit_account_state`, shared by `test_deribit_cash_pass_hang_is_bounded_transient_not_permanent` and `test_deribit_fast_structural_error_still_permanent_wrap_is_transparent`), `tests/test_worker_isolation_e2e.py` (`TestHungCrawlAndRoleIsolation::test_hung_crawl_times_out_worker_stays_live`).
- **Commit:** 55670c98e

Shared harnesses (`test_nav_mark_before_refusal.py`, `test_nav_marks_derive_apply.py`, `test_mtm_single_key.py`, `test_mt5_derive_branch.py`, `test_nav_marks_writer.py`, `conftest.py`) were imported and never edited (`git diff` against the merge base is empty for them).

## Census tests changed under the intent-change rule

| Test | Change | Note carried |
|------|--------|--------------|
| `tests/test_nav_marks_reads.py::test_every_uniform_read_venue_stamps_its_read_time_where_it_reads` | the writer call-count pin 2 -> 3 (the planned census edit) | `# 2026-12-01 Phase 263 SC-4: Deribit writes its mark right after its summaries read (a third site); a fourth site lands with MT5 in plan 263-05.` |
| `tests/test_job_worker_flipretry.py::_deribit_account_state` (2 tests) | five empty fields added to the stand-in | `# 2026-12-01 Phase 263 SC-4: ...` |
| `tests/test_worker_isolation_e2e.py` (`account_state` stand-in, 1 test) | five empty fields added to the stand-in | `# 2026-12-01 Phase 263 SC-4: ...` |

## Verbatim readings

### Census (the `<verification>` command, from `analytics-service/`)

Baseline before any edit (`census-head.txt`, last line):
```
3824 passed, 6 skipped, 326 warnings in 274.62s (0:04:34)
```
After Task 2, before the stand-in fix (first census run): `3 failed, 3831 passed, 6 skipped`. After the stand-in fix, final (`census-final.txt`):
```
3834 passed, 6 skipped, 326 warnings in 188.73s (0:03:08)
```
3834 = 3824 + the 10 new cases. The 6 skips are the pre-existing ones in the baseline; none is new.

### mypy strict (CI command, from `analytics-service/`)

Before (`mypy-head.txt`): `Success: no issues found in 150 source files`
After the production change (`mypy-final.txt`): `Success: no issues found in 150 source files`

### RED on the pre-plan code, Task 1 (`red-head-task1.txt`, unmodified services)

```
E   AssertionError: expected exactly one mark written before the refusal, saw 0
E   assert 0 == 1
E    +  where 0 = len([])
FAILED tests/test_nav_mark_before_refusal_venues.py::TestADeribitRefusalKeepsItsMark::test_an_empty_ledger_refusal_stores_the_mark
1 failed in 18.77s
```
By assertion on the writer spy's call count (the arm's earlier assertions on outcome `FAILED`, error kind and message passed), not by a harness error.

### RED on the pre-plan code, Task 2 (`red-head-task2.txt`; `services/job_worker.py` replaced by `git show 512368eb6~1:...`, restored with `cp` from `job_worker.py.task2`, `cmp` silent)

```
AssertionError: expected exactly one mark written before the refusal, saw 0     (x8, tests/test_nav_mark_before_refusal_venues.py:207)
PASSED tests/test_nav_mark_before_refusal_venues.py::TestOneWritePerDeriveOnDeribit::test_a_clean_derive_writes_the_mark_once
PASSED tests/test_nav_mark_before_refusal_venues.py::TestOneWritePerDeriveOnDeribit::test_a_refused_mark_is_recorded_once_and_never_fails_the_derive
FAILED ...::TestADeribitRefusalKeepsItsMark::test_an_empty_ledger_refusal_stores_the_mark
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_cash_pass_crawl_timeout_stores_the_mark
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_ledger_incomplete_or_scope_refusal_stores_the_mark[ledger-incomplete]
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_ledger_incomplete_or_scope_refusal_stores_the_mark[scope-auth]
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_ledger_valuation_refusal_stores_the_mark
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_nav_reconstruction_refusal_stores_the_mark[unmarkable]
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_nav_reconstruction_refusal_stores_the_mark[inception]
FAILED ...::TestADeribitRefusalKeepsItsMark::test_the_dormant_smoothed_basis_kill_switch_refusal_stores_the_mark
8 failed, 2 passed in 19.08s
```
Exactly as predicted: every refusal arm RED on the spy, the two once-per-derive arms GREEN (they pin the flag, and the tail still writes once on the pre-plan code).

## PROOF-01: N1 and N2

Each neuter was applied ALONE after a byte backup (`job_worker.py.nK`), the two test modules were run, the file was restored with `cp` from the backup, `cmp` printed nothing (silent), `git diff` of the file was empty, and the modules were rerun GREEN.

### N1: the Deribit early call (delete its two statements)

```
-            _stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()
-            _nav_mark_written_early = True
8 failed, 14 passed in 20.00s
FAILED ...::TestADeribitRefusalKeepsItsMark::test_an_empty_ledger_refusal_stores_the_mark
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_cash_pass_crawl_timeout_stores_the_mark
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_ledger_incomplete_or_scope_refusal_stores_the_mark[ledger-incomplete]
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_ledger_incomplete_or_scope_refusal_stores_the_mark[scope-auth]
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_ledger_valuation_refusal_stores_the_mark
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_nav_reconstruction_refusal_stores_the_mark[unmarkable]
FAILED ...::TestADeribitRefusalKeepsItsMark::test_a_nav_reconstruction_refusal_stores_the_mark[inception]
FAILED ...::TestADeribitRefusalKeepsItsMark::test_the_dormant_smoothed_basis_kill_switch_refusal_stores_the_mark
```
Restore: `cp job_worker.py.n1 services/job_worker.py`; `cmp` silent. GREEN: `22 passed in 18.84s`. The once-per-derive arms and all of 262's arms stayed GREEN under N1 (14 passed), as predicted.

### N2: the tail guard (`if not _nav_mark_written_early:` -> `if True:`)

```
-    if not _nav_mark_written_early:
+    if True:
5 failed, 17 passed in 20.39s
FAILED tests/test_nav_mark_before_refusal_venues.py::TestOneWritePerDeriveOnDeribit::test_a_clean_derive_writes_the_mark_once
FAILED tests/test_nav_mark_before_refusal_venues.py::TestOneWritePerDeriveOnDeribit::test_a_refused_mark_is_recorded_once_and_never_fails_the_derive
FAILED tests/test_nav_mark_before_refusal.py::TestOneWritePerDerive::test_a_clean_derive_writes_the_mark_once
FAILED tests/test_nav_mark_before_refusal.py::TestOneWritePerDerive::test_a_refused_mark_is_recorded_once
FAILED tests/test_nav_mark_before_refusal.py::TestARetryAfterTheEarlyWriteKeepsTheStoredMark::test_a_good_retry_read_leaves_the_stored_row_as_the_mark
```
Restore: `cp job_worker.py.n2 services/job_worker.py`; `cmp` silent. GREEN: `22 passed in 19.54s`. Predicted RED: the Deribit clean-derive and refused-mark arms and 262's `TestOneWritePerDerive`. Measured: those four plus 262's good-retry arm (which also counts writer calls), as 262's own N4 found. No arm failed to go RED as predicted.

## Acceptance checks (all as planned)

- Writer call sites outside comments: 3 (HEAD was 2). The awk ordering check (fourth assignment < call < `pnl_basis = (`) exits 0. The pin line matches (`== 3`). 8 test functions in the new module (plan minimum 8).
- Shared harness diff against the merge base: exit 0. sFOX diff lines in `job_worker.py`: 0. CHANGELOG.md / VERSION / package.json in the diff: 0.
- `test_no_per_account_dispatch_flag_source_scan` passes inside the census (the Deribit block grew by 6 lines, far under the 400-line window).

## SC-4 verdicts (for VERIFICATION)

One mark per derive: the early call and the guarded tail are mutually exclusive on Deribit (N2). Nothing was changed for MT5 or sFOX here.

- **Deribit:** confirmed real loss on five reachable sites plus one dormant config site; FIXED in this plan.
- **MT5:** confirmed real loss on three reachable post-read sites (`Mt5DealClassificationError`, `NavReconstructionError`, the material-equity `<2` refusal), to be fixed in 263-05. The two server-clock sites are the founder's 155.1 D-01 rule, KEPT by the founder's ruling of 2026-12-01 (CONTEXT "SC-4 MT5 clock gate", verbatim choice "Keep refusing (Recommended)"); no write moves above the gate and that night's mark is lost as an accepted cost.
- **sFOX:** a confirmed loss on every reachable post-read site (CONTEXT's CORRECTED "SC-4 sFOX" bullet: nothing in the product re-marks a missed day, and `apply_marks` lists it in `mark_gap_days`), to be fixed in 263-07, which reads the sFOX table below (raising call per site, empty-history behaviour, reassignment census). The documentation sentence is recorded with its caveats (the docs state no retention or timestamp convention; RESEARCH assumption A2) and does not change the verdict.

No unexplained difference from RESEARCH's three tables was found; every site, line, kind and reachability matched.

The documentation pages were re-read on 2026-12-01 (Deribit `private/get_account_summary` and `private/get_transaction_log`, sFOX "Get Portfolio Valuation", MetaTrader5 Python `account_info`); the deciding sentence per venue is quoted in each table below.

## Refusal tables (SC-4 measurement, from `refusal-table-head.md`)

Line numbers are `analytics-service/services/job_worker.py` at HEAD, cited as locators only; the arms are located by symbol.
Method: every `return` / `raise` between each venue's `_mark_read_at = _utc_now()` and the end of the venue branch, plus
exceptions that propagate without a statement. "Equity usable" = the equity or NAV the mark would be built from had been read
and was finite. The mark label rule (`api_key_nav_marks_label_chk`: `mark_day` = marked_at minus one day) means a closed
day cannot be re-marked from a later live read.

Comparison with RESEARCH's three tables: **no unexplained difference.** Every site, line, kind (transient or permanent) and
reachability below equals RESEARCH's; the only change is the sFOX "Mark lost?" column, superseded by CONTEXT's CORRECTED
"SC-4 sFOX" bullet (a post-read sFOX refusal is a confirmed loss).

### Deribit (summaries read `:7920`, `_mark_read_at` `:7931`, four equity assignments `:7991-7994`, tail write `:10874`)

| Site | What | Kind | Reachable | Equity usable | Mark lost today |
|---|---|---|---|---|---|
| `:7946` | `raise DeribitTransientReadError` (balance_error and no native equity) | transient | yes | no | no (no usable equity; the builder would refuse `balance_error`) |
| `:8020` | `pnl_basis == smoothed_mtm` with `SMOOTHED_MTM_ENABLED` off, FAILED | permanent | config only (dark flag) | yes | yes |
| `:8186` | `EmptyLedgerRefusal` (equity above `_DERIBIT_EMPTY_LEDGER_FLOOR_USD`, zero return rows) | permanent | yes | yes | yes |
| `:8806` | `asyncio.TimeoutError` on the cash-pass crawl | transient | yes | yes | yes if the fault outlasts the retry burst |
| `:8831` | `LedgerCompletenessError` / `LedgerTruncatedError` / `CurrencyEnumerationError` / `ScopeAuthError` | permanent | yes | yes | yes |
| `:8858` | `LedgerValuationError` | permanent | yes | yes | yes |
| `:8887` | `NavReconstructionError` | permanent | yes | yes | yes |
| implicit | `DeribitTransientReadError` from the crawl, an unclassified ValueError, a database error | transient/unknown | yes | yes | yes if persistent |

No other `return` or `raise` follows `:8887` before the branch ends (the branch ends at `elif venue == "sfox":`, `:9004`).

Re-readability of a past day's balance: **No.** Deribit `private/get_account_summary` (docs.deribit.com): "Retrieves the
account summary for a specific currency." Its parameters are `currency`, `subaccount_id` and `extended`; none takes a
timestamp, and "Session PnL fields reset at daily settlement". `private/get_transaction_log` entries carry `equity`
("Updated equity value after the transaction"): an event-time figure, not an end-of-day snapshot (RESEARCH assumption A4).
**Verdict: confirmed real loss on five reachable sites (`:8186 :8806 :8831 :8858 :8887`) plus the dormant `:8020`. Fixed here.**

Reassignment census, from the insertion point (after `upnl_unreadable = account_state.upnl_unreadable`, `:7994`) to the shared
tail: `grep` for assignments (plain, annotated, augmented, walrus, `for`/`with` targets) to `equity`, `balance_error`,
`open_unrealized_usd`, `upnl_unreadable`, `account_state`, `_mark_read_at`: **none** between `:7994` and the tail. Later mentions
are keyword arguments. `account_state` is assigned once, `:7920`. The writer's other inputs (`cash_basis_open_profit_usd`,
`cash_basis_open_profit_native`, `deribit_native_detail`) are pure functions of `account_state`. No changing reassignment.

### sFOX (history crawl `:9047`, `_mark_read_at` `:9058`, transactions crawl `:9068`, tail write `:10874`)

`:9015` `SFOX_DISABLED` returns before any read (not a loss: no read).

| Site | Return | Raised by (the call) | Kind | Reachable | Observed NAV existed | Mark lost today |
|---|---|---|---|---|---|---|
| `:9084` | `asyncio.TimeoutError` arm | EITHER `crawl_sfox_balance_history` (before `_mark_read_at`, no NAV read: not a loss) OR `crawl_sfox_transactions` (after `_mark_read_at`, NAV read: a loss) | transient | yes | history timeout: no; transactions timeout: yes (rows read, not yet parsed) | transactions timeout: yes |
| `:9102` | `SfoxCrawlTruncatedError` | EITHER crawl (`sfox_read.py` raises it in both `crawl_sfox_balance_history` and `crawl_sfox_transactions`) | permanent | yes (huge ledgers) | history: no; transactions: yes | transactions: yes |
| `:9129` | `SfoxFlowValuationError` | `_sfox_rows_to_usd_value_series` (the NAV parse: a missing or non-finite NAV point) | permanent | yes | no usable NAV | no (no equity to mark) |
| `:9129` | `SfoxFlowValuationError` | `sfox_flows_by_day` (the flow parse: non-USD flow, malformed amount, unrecognised action) | permanent | yes | **yes** (NAV parsed) | **yes** |
| `:9156` | material equity (`abs(_sfox_terminal_usd) > floor`) with fewer than 2 usable NAV days | the branch's own check | permanent | yes | yes | yes |
| `:9188` | `NavReconstructionError` via `_dispose_broker_nav_error` | `combine_sfox_balance_history` | permanent | yes | yes | yes |

The two arms sharing one `return` (`:9084`, `:9102`, `:9129`) cover two distinct raising calls each: 263-07 must treat the
history-crawl half as "no NAV observed, nothing to mark" and the rest as post-read.

Today's tail on an EMPTY history: `crawl_sfox_balance_history` returns `([], ...)` for an empty account; `_sfox_rows_to_usd_value_series([])`
returns an empty Series; `_sfox_terminal_usd` is the `0.0` default (no NAV observed); the `<2` check does not fire (0.0 is
below the floor); **`combine_sfox_balance_history` does NOT refuse an empty series** (it returns `(empty, {})`); the branch
sets `equity = 0.0`, `balance_error = False`, `open_unrealized_usd = 0.0`, `upnl_unreadable = False`, and reaches the shared
tail. The tail calls the writer: `build_mark_read` returns the refusal token `nonpositive` (`nav_usd <= 0.0`), so **no mark is
written and an owner-only `nav_mark_refusal:` row with token `nonpositive` is recorded**; the derive continues and ends at the
shared `<2` short-circuit. An early write placed after the NAV parse would see the same `0.0` and record the same `nonpositive`
refusal exactly once.

Re-readability of a past day's balance: **the venue serves it; the product does not re-mark.** sFOX "Get Portfolio Valuation"
(docs.sfox.com): "usd_value: USD valuation of your portfolio as of the timestamp", with `start_date`, `end_date` and
`interval` 3600 or 86400. The page states no retention window, no price source and no timestamp convention (RESEARCH
assumption A2). Per CONTEXT's CORRECTED bullet this does not change the verdict: nothing in the product re-marks a missed
day, `api_key_nav_marks_label_chk` ties `mark_day` to `marked_at` minus one day, and `apply_marks` lists the unmarked day in
`mark_gap_days`. **Verdict: confirmed loss on every reachable post-read site (the transactions-crawl timeout and truncation,
the flow-parse `SfoxFlowValuationError`, the material `<2` refusal, `NavReconstructionError`). Fixed in 263-07, not here.**

sFOX reassignment census, from the planned insertion point (after `_usd_value = _sfox_rows_to_usd_value_series(_bh_rows)`,
`:9117`, before the transactions crawl, as 263-07 plans it) to the shared tail: assignments to the writer's inputs and to
`_usd_value` / `_sfox_terminal_usd` / `_mark_read_at`:

| Name | Assignment | Same value as the early read? |
|---|---|---|
| `_usd_value` | `:9117` (the parse itself; the early call sits after it) | n/a |
| `_sfox_terminal_usd` | `:9144`, first and only assignment, `float(_usd_value.iloc[-1])` or `0.0` | yes (derived from `_usd_value`) |
| `equity` | `:9207` `= _sfox_terminal_usd`; **not assigned before `:9207`**, so 263-07 must assign `equity = _sfox_terminal_usd` itself before its early call | yes |
| `balance_error` | `:9208` `= False`; not assigned earlier, so 263-07 assigns it before the call | yes |
| `open_unrealized_usd` | `:9209` `= 0.0`; likewise | yes |
| `upnl_unreadable` | `:9210` `= False`; likewise | yes |
| `_mark_read_at` | `:9058` only (the history-crawl instant); not reassigned | n/a |

No later assignment can change a value the writer would read. Constraint for 263-07: `_usd_value` is parsed AFTER the
transactions crawl today, so the early call needs the NAV parse hoisted ahead of the crawl, and the flow parse
(`sfox_flows_by_day`, needs `_txn_rows`) must stay after it; a history-crawl failure raises before `_mark_read_at` is set
(the writer returns `None, None` for an unset read instant).

### MT5 (read `:9444-9479`, `_mark_read_at` `:9479`, tail write `:10874`)

Every `return` from `:9497` to `:9758` sits in an `except` arm of the read `try` (`:9444`): the read itself failed, no
equity exists, nothing to mark (not a loss). The rest, in order:

| Site | What | Kind | Reachable | Equity usable | Mark lost today |
|---|---|---|---|---|---|
| `:9872` | clock-reading insert failed (`_MT5_CLOCK_READING_INSERT_MESSAGE`) | transient | yes | yes | yes, by 155.1 D-01 design ("before any write") |
| `:9950` | clock mismatch on a MAPPED server (`_mt5_clock_mismatch`) | transient | yes | yes | yes, by 155.1 D-01 design; an UNMAPPED server continues (Phase 217) |
| `:9970` | blank account currency | transient | rare | no unit | no |
| `:9987` | malformed currency | permanent | rare | no unit | no |
| `:10025` | unsupported currency (non-key) | permanent | rare | no priceable unit | no |
| `:10048` | currency changed vs stored | transient | rare | yes | no by design (two units must not mix) |
| `:10067`, `:10080` | equity/balance missing, non-numeric or non-finite | permanent | rare | no | no |
| `:10134` | BTC closes unreadable, key mode | transient | yes | yes | no (a BTC mark needs the close; a retry can mark) |
| `:10214` | `Mt5DealClassificationError` | permanent | yes | yes | **yes** |
| `:10223` | `NavReconstructionError` via `_dispose_broker_nav_error` | permanent | yes | yes | **yes** |
| `:10262` | material equity (`> floors.material_equity`) with fewer than 2 usable days | permanent | yes | yes | **yes** |

Re-readability of a past day's balance: **No.** MetaTrader5 Python `account_info` (mql5.com): "Get info on the current trading
account." It takes no argument and no date. `history_deals_get` rebuilds the realized balance from deals, not the floating P&L.
**Verdict: confirmed real loss on three reachable sites (`:10214 :10223 :10262`), fixed in 263-05 by an early write before
the combine `try`. The two clock sites (`:9872 :9950`) are the founder's 155.1 D-01 rule, KEPT by the founder's ruling of
2026-12-01 (CONTEXT "SC-4 MT5 clock gate", verbatim choice "Keep refusing (Recommended)"): no write moves above the gate and
that night's mark is lost as an accepted cost.**

Reassignment census, from the planned insertion point (before the combine `try:`, `:10162`) to the shared tail:

| Name | Assignments after the insertion point | Same value? |
|---|---|---|
| `open_unrealized_usd` | `:10235` `= _mt5_equity - _mt5_balance` | yes: 263-05 assigns the identical expression before the call |
| `equity` | `:10334` `= _mt5_equity` | yes |
| `balance_error` | `:10335` `= False` | yes |
| `upnl_unreadable` | `:10336` `= False` | yes |
| `_mt5_equity`, `_mt5_balance` | assigned once, `:10060-10061` (above the insertion point); not reassigned after | n/a |
| `_mt5_unit` | `:9960`, `:10008` (above the insertion point); not reassigned after | n/a |
| `_btc_closes` | `:10123`, `:10139` (above the insertion point); not reassigned after | n/a |
| `_mark_read_at` | `:9479` only | n/a |

None of `equity`, `balance_error`, `open_unrealized_usd`, `upnl_unreadable` is assigned inside the MT5 branch before `:10235`,
so 263-05 assigns all four immediately before its call. No assignment can change a value the writer would read.

## PROD gap counts (from `prod-gaps.md`)

Read 2026-12-01. The marker query returned `marker_is_prod = 1` as the first column of every read (built from
`scripts/prod-prober/cron-manifest.json` `database_marker`). Window: marks from 2026-10-26 (earliest first mark in
PROD for these venues) to 2026-11-30.

### 1. Marks and missing days inside each key's marked span (the RESEARCH query)

| venue | keys with marks | missing mark days | keys with a gap | first mark | last mark |
|---|---|---|---|---|---|
| deribit | 8 | 0 | 0 | 2026-10-26 | 2026-11-30 |
| sfox | 0 | n/a | n/a | n/a | n/a |
| mt5 | 9 | 2 | 2 | 2026-10-26 | 2026-11-30 |

`0 sfox keys with marks`: PROD holds no sFOX mark rows, so no sFOX gap is measurable and none can coincide with a
post-read refusal (the stop condition of CONTEXT's replaced "SC-4 sFOX" bullet is moot; the CORRECTED bullet rules the
loss from the code path, not from a PROD count).

Caveat: a span measure sees only a hole BETWEEN two marks. A mark lost at either edge of a key's history (before its
first stored mark, or after its latest) is not countable by this query.

### 2. Each missing day: what did the key's derive do on the next UTC day

| gap | venue | missing day | derive_broker_dailies jobs created on the next UTC day |
|---|---|---|---|
| 1 | mt5 | 2026-11-25 | done (no failed_final, no failed_retry) |
| 2 | mt5 | 2026-11-25 | done (no failed_final, no failed_retry) |

Both gaps are one day (2026-11-25) on two MT5 keys, and the derive finished `done` both times: a derive that finished
cannot have been refused after its read, so these two missing marks are NOT post-read derive-refusal losses. The
two keys are not joined to the refusal rows below (no ids were read), so the link is a consistency, not a proof: a mark
the builder declined (section 4) leaves exactly this footprint.

### 3. Derive refusals (failed_final / failed_retry derive_broker_dailies jobs since 2026-10-26), by class token

Class token chosen by message PATTERN only, mapped from each refusal site's message in the code (refusal-table-head.md);
no message text is copied here.

| class token | venue | error_kind | jobs | first day | last day |
|---|---|---|---|---|---|
| mt5_clock_gate | mt5 | transient | 1 | 2026-11-18 | 2026-11-18 |

Deribit: 0 failed derive jobs in the window. sFOX: 0. MT5: 1, the server-clock gate, which the founder's ruling of
2026-12-01 keeps refusing before any write. No `other` class.

### 4. Mark refusals (owner-only `allocator_equity_derived` rows, `kind LIKE 'nav_mark_refusal:%'`), by token

Kept apart from section 3: these are the mark BUILDER refusing, never the derive.

| class | venue | token | refusal rows | earliest first_seen_day | latest last_seen_day |
|---|---|---|---|---|---|
| mark refusal | mt5 | nonpositive | 2 | 2026-10-26 | 2026-11-30 |

Deribit: 0 refusal rows. sFOX: 0 refusal rows.

### Reading

- Deribit: 8 keys, 0 missing days, 0 failed derives. The Deribit loss is real by construction (the code throws a built
  mark away on five reachable sites and the equity snapshot cannot be re-read) but PROD has not hit it in the window; the
  fix is the founder-ordered precaution, as with OKX before 262.
- MT5: the only refused derive in the window is the clock gate (kept by ruling). The 2 missing days are `done` derives
  and the two `nonpositive` mark refusals are the builder declining a non-positive equity (nothing to mark),
consistent with that footprint but not joined to it.
- sFOX: no PROD marks at all.

## Self-Check: PASSED

Created files exist (the new test module); the three task commits are ancestors of HEAD; the census (3834 passed, 6 skipped), mypy strict and PROOF-01 N1/N2 were each run and recorded above. No stubs were introduced and no new security-relevant surface was added (one writer call on an already-trusted read; the writer body is unchanged).
