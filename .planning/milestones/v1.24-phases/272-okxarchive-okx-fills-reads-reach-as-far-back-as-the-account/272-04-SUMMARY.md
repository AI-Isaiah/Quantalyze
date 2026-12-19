---
phase: 272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account
plan: 04
subsystem: analytics-service
tags: [okx, probe, read-only, todo-03, redaction, proof-01]
requires: []
provides:
  - "analytics-service/scripts/okxbegin_probe.py: the reviewed read-only, counts-only OKX begin-reach probe (plan 06 runs it once on the Railway backfill worker)"
  - "analytics-service/tests/test_okxbegin_probe.py: 119 arms, a fake OKX venue modelled independently of the probe"
affects: [272-06]
tech-stack:
  added: []
  patterns: ["bybitreads/derivegaps probe model: ReadOnlySupabase, ReadOnlyRecordingExchange per shape, emit_record closed vocabulary, deploy_fingerprint"]
key-files:
  created:
    - analytics-service/scripts/okxbegin_probe.py
    - analytics-service/tests/test_okxbegin_probe.py
  modified: []
key-decisions:
  - "Answer 'error' is decided from the failure_token class (BadRequest or ExchangeError), never from isinstance, because ccxt's AuthenticationError and PermissionDenied subclass ExchangeError and must read as an unfinished walk"
  - "floor_verdict tests the both-rules-consistent row before the two single-rule rows so those rows need not repeat a negation; the function equals the objective's table and the row order is what makes P-N1 bite"
  - "An unreadable, capped or malformed stored band makes every stored reading field-absent (never zero); the verdict then falls to undecided unless a row that needs no stored reading matches"
requirements-completed: [TODO-03]
duration: 70min
completed: 2026-12-09
status: complete
commits: 3
plan_head_before: a24d461a734dd4bf29033a2e54053c60d675bebb
plan_head_after: 59110a51e6a12263d6b247eaa1f17b653068232c
actuals:
  tokens: 24700
  tasks: 3
  commits: 3
---

# Phase 272 Plan 04: the OKX begin probe Summary

A read-only, counts-only probe that sends three `fills-history` shapes per eligible OKX key (begin at now minus 94 days, begin at the shipped floor, no begin), reads the account's stored fills in the 85 to 94 day band as ground truth, and reduces the readings to one of eight verdict tokens by a pure, total, precedence-ordered `floor_verdict`.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 (tracer) | 2e7b3bd1b | feat(272-04): read-only OKX begin probe tracer, one shape-A walk to one validated record |
| 2 | 55a1c5737 | feat(272-04): OKX begin probe three shapes, stored-band ground truth and a total floor verdict |
| 3 | 59110a51e | feat(272-04): OKX begin probe run loop, summary, exit codes, fingerprint and redaction gate |

`git show --stat --format=%h <sha>` for each of the three names only `analytics-service/scripts/okxbegin_probe.py` and `analytics-service/tests/test_okxbegin_probe.py`.

## What was built

- **Walk** (`walk_shape`): one GET-only, counted view per shape (`A_CEILING`, `B_CEILING`, `C_CEILING`, 150 each); `begin` on every page of shapes A and B, `after` = last `billId` from page 2, `instType` over `_OKX_FILL_INST_TYPES`, `limit "100"`, per-type page cap `INST_PAGE_CAP` 30. A reply with no `data` list, a non-object row, or a row without `tradeId` or a digit `ts` raises and reads `failed`; a full page with a missing or repeated `billId`, or a spent page cap, reads `incomplete`. Answer `error` only for BadRequest or ExchangeError (by class token) raised before any row.
- **Stored band** (`read_stored_band`): api_keys of the same `venue_account_id` (the key alone when blank), their strategies, then `trades` with `exchange` okx, `is_fill` true, `timestamp` in [now-94d, now-85d), ONE `in_` per query, `order("id")` plus `range` paging, integer-millisecond timestamp arithmetic, dedupe by `exchange_fill_id`. Any failure, id-less row or cap makes the band unavailable.
- **Verdict** (`floor_verdict`): the objective's nine rows, total over its inputs, never raises, an absent reading makes its row not match. Edge rules (calendar by the probe's own `_calendar_edge_ms`, and 90 days) are decided in process at millisecond precision; only booleans and whole-day ages leave.
- **Run layer**: `run`, `summarize` (summary verdict = the measured keys' common verdict or `undecided`), `deploy_fingerprint`, `main` (no arguments, exception TYPE only). Exit 0 only when a key was measured, every eligible key was measured, no shape was incomplete and the summary verdict is not `undecided`.
- Record vocabulary: 45 key-record keys, 8 summary keys, 8 verdict tokens, 4 shape states.

## Fingerprint (printed at commit 59110a51e)

```
okxbegin 0 1 45 8 8 4
```

Command: `cd analytics-service && .venv/bin/python -c "import scripts.okxbegin_probe as p; print(p.deploy_fingerprint())"`. Plan 06 compares the deployed worker's line with this one. The test literal in `test_deploy_fingerprint_is_one_line_and_moves_with_the_vocabulary` moves with any vocabulary change.

## Test and type results

- `cd analytics-service && .venv/bin/python -m pytest tests/test_okxbegin_probe.py -q -p no:cacheprovider`: `119 passed in 4.97s`
- `... pytest tests/test_bybitreads_probe.py tests/test_okxbegin_probe.py -q -p no:cacheprovider`: `237 passed in 18.57s`
- CI's strict mypy, `.venv/bin/python -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 151 source files`
- The same flags on `tests/test_okxbegin_probe.py scripts/okxbegin_probe.py`: `Success: no issues found in 2 source files` (run after Task 1, Task 2 and Task 3; the plan's note that `scripts/` and `tests/` are outside CI's mypy gate was overridden by the dispatch's instruction to check the named test file)

## PROOF-01 transcripts

Scratch backups live in the session scratchpad under `<scratchpad>/272-p04/` (`okxbegin_probe.py.bak` before P-N1, `okxbegin_probe.py.t3.bak` before P-N2 to P-N4 and P-X1). Every restore was `cp <backup> analytics-service/scripts/okxbegin_probe.py` followed by `cmp <backup> analytics-service/scripts/okxbegin_probe.py` (nothing printed, `cmp exit 0`) and a GREEN re-run. No `git checkout`, `restore` or `stash` was used. Test command for all: `cd analytics-service && .venv/bin/python -m pytest tests/test_okxbegin_probe.py -q -p no:cacheprovider [-k precedence]`.

### P-N1: verdict precedence (Task 2)

Neuter edit, in `floor_verdict`: the both-rules row moved from before the two single-rule rows to after them (the single-rule rows then match first).

```
-        if calendar_ok and ninety_ok:
-            return "edge_rules_indistinguishable"  # row 7, before 5 and 6
         if calendar_ok:
             return "edge_is_calendar_three_months"  # row 5
         if ninety_ok:
             return "edge_is_ninety_days"  # row 6
+        if calendar_ok and ninety_ok:
+            return "edge_rules_indistinguishable"  # row 7, before 5 and 6
         return "edge_matches_neither"  # row 8
```

RED, `-k precedence`:
```
FAILED tests/test_okxbegin_probe.py::test_floor_verdict_precedence[both-not-single]
1 failed, 4 passed, 100 deselected in 5.24s
```
RED, whole file:
```
FAILED tests/test_okxbegin_probe.py::test_floor_verdict_is_total_over_its_inputs[row7-both]
FAILED tests/test_okxbegin_probe.py::test_floor_verdict_precedence[both-not-single]
FAILED tests/test_okxbegin_probe.py::test_every_verdict_is_reproduced_against_a_modelled_venue[indistinguishable]
3 failed, 102 passed in 5.20s
```
`cmp exit 0`. GREEN: `105 passed in 5.65s` (the file at Task 2).

### P-N2: write-name pin on the probe's own text (Task 3)

Neuter edit: one comment line added above `_METHOD`: `# neuter P-N2: a harmless comment naming private_post_account_bills_history_archive`.

RED:
```
FAILED tests/test_okxbegin_probe.py::test_the_probe_source_names_no_write_method
1 failed, 118 passed in 5.51s
```
`cmp exit 0`. GREEN: `119 passed in 5.00s`.

### P-N3: redaction gate (Task 3)

Neuter edit, in `walk_shape` before the return: `if stamps:` then `print(stamps[0])` (a served row's raw `ts` with a plain `print` beside the record).

RED:
```
FAILED tests/test_okxbegin_probe.py::test_run_end_to_end_prints_one_key_line_per_key_and_a_summary_that_counts_them
FAILED tests/test_okxbegin_probe.py::test_run_a_quiet_key_exits_1_on_the_verdict_alone
FAILED tests/test_okxbegin_probe.py::test_a_planted_amount_never_reaches_stdout
FAILED tests/test_okxbegin_probe.py::test_stdout_carries_only_declared_records_and_no_raw_time
4 failed, 115 passed in 5.06s
```
Named first in pytest's output order: the end-to-end run arm (a bare digit line parses as JSON but is not a record); the two arms the plan names, `test_a_planted_amount_never_reaches_stdout` and the record-only stdout arm `test_stdout_carries_only_declared_records_and_no_raw_time`, are both RED. `cmp exit 0`. GREEN: `119 passed in 5.08s`.

### P-N4: exit rule ignores an undecided verdict (Task 3)

Neuter edit, in `run()`: the line `and summary["verdict"] != "undecided"` removed from the exit expression.

RED:
```
FAILED tests/test_okxbegin_probe.py::test_run_a_quiet_key_exits_1_on_the_verdict_alone
1 failed, 118 passed in 5.06s
```
`cmp exit 0`. GREEN: `119 passed in 5.09s`.

### P-X1 (extra, not in the plan): begin on every page

Neuter edit, in `_walk_inst_type`: `if begin_ms is not None:` changed to `if begin_ms is not None and not cursor:` (begin on the first page only).

RED:
```
FAILED tests/test_okxbegin_probe.py::test_the_walk_sends_begin_on_every_page_and_pages_on_the_last_bill_id
1 failed, 118 passed in 5.04s
```
`cmp exit 0`. GREEN: `119 passed in 4.97s`.

## Deviations from Plan

### Auto-fixed / judgement calls

**1. [Plan inconsistency, resolved] P-N1 as written cannot go RED on a literal table**
- **Found during:** Task 2
- **Issue:** rows 5, 6 and 7 of the objective's table are mutually exclusive as stated ("calendar consistent AND 90-day not", and so on), so swapping their order in a literal implementation changes nothing and the planned neuter could not turn the precedence arm RED.
- **Fix:** `floor_verdict` tests the both-consistent row first and the two single-rule rows after it, without repeating the negation. The function returns exactly the objective's tokens (the total table has a row for each), and the planned neuter (swap the three rows) now bites. The file records this in the `floor_verdict` docstring.
- **Files modified:** `analytics-service/scripts/okxbegin_probe.py`
- **Commit:** 55a1c5737

**2. [Rule 2 - correctness] Error class decided from the token, not isinstance**
- **Found during:** Task 1 (advisor review before writing)
- **Issue:** the plan says "a ccxt BadRequest or ExchangeError raised before the shape served any row IS the venue's answer". ccxt's AuthenticationError and PermissionDenied subclass ExchangeError, so an isinstance test would read a revoked or unscoped key as "OKX refuses an older begin".
- **Fix:** the answer is `error` only when `failure_token(exc)[1]` (which classifies most specific first and never reads the message) is BadRequest or ExchangeError; a test arm covers authentication, permission, rate-limit and network refusals (`test_a_refusal_that_is_not_about_begin_is_a_failed_walk`).
- **Commit:** 2e7b3bd1b

**3. [Rule 2 - correctness] Unfinished-walk signals added**
- **Fix:** a full page with a missing or repeated `billId`, a row without a digit `ts` or a `tradeId`, and a reply with no `data` list are never read as a natural end; they read `incomplete` or `failed` (arms: `test_a_full_page_whose_cursor_does_not_advance_is_incomplete`, `test_a_malformed_reply_is_a_failed_walk_never_an_empty_end`).
- **Commit:** 2e7b3bd1b

**4. Process notes (no code effect)**
- The stock pre-commit allow-list for agent-branch names would reject `wt/272-p04`; the dispatch pins that branch on purpose, so the assertion used was "HEAD is on `wt/272-p04`, not a protected branch" (checked before each commit). Base `a24d461a734dd4bf29033a2e54053c60d675bebb` confirmed before the first edit.
- The plan-head ledger file was written under the worktree's git directory before the first commit, giving `commits: 3` measured by `git rev-list --count a24d461a734dd4bf29033a2e54053c60d675bebb..HEAD` at SUMMARY write (the SUMMARY commit follows it).
- The plan's `<read_first>` asks to re-read the OKX fills-history page and record the read date in the module docstring. The page was not re-fetched in this run; the docstring cites RESEARCH's 2026-12-09 reading and says so.
- `tdd="true"` tasks were committed once per task (RED evidence is the P-N neuters on the finished gates), as the plan's single commit step per task prescribes.

## Known limits (recorded, not fixed)

- `informative` follows the objective: a quiet account (no fill or stored fill aged 88 whole days or more) reads `undecided` even when OKX refuses an older begin, because rows 2 and 3 sit behind row 1.
- A stored fill the venue never served (for example one written by the bills archive rather than `fills-history`) older than A's oldest served fill is read as venue-unserved; the verdict table's edge rows therefore assume the stored band's older rows are fills-history rows. Plan 06 should read `stored_band_served_*` beside the verdict.
- The ground truth is only as good as the stored band; a capped, failed or id-less read makes it `field-absent` and the edge rows `undecided` by design.

## Known Stubs

None. No placeholder values flow to any output.

## Threat surface

No new surface beyond the plan's threat model: GETs only through `ReadOnlyRecordingExchange`, select only through `ReadOnlySupabase`, every printed byte through `emit_record`. No `threat_flag` raised.

## CHANGELOG theme (for the orchestrator's ship entry)

`### Added`: a read-only, counts-only OKX begin-reach probe (`analytics-service/scripts/okxbegin_probe.py`) with a modelled-venue test file, for Phase 272 TODO-03. The executor did not edit `CHANGELOG.md`, `VERSION`, `package.json` or `TODOS.md`.

## Self-Check: PASSED

- `analytics-service/scripts/okxbegin_probe.py` and `analytics-service/tests/test_okxbegin_probe.py` exist and are tracked.
- Commits 2e7b3bd1b, 55a1c5737 and 59110a51e are ancestors of HEAD.
- All acceptance greps hold (`test_the_probe_source_names_no_write_method` 1, `test_the_write_name_pin_can_fail` 1, `ReadOnlyRecordingExchange` 6, `private_get_trade_fills_history` 1, `^def floor_verdict` 1, `edge_rules_indistinguishable` 3, `test_floor_verdict_is_total_over_its_inputs` 1, `test_floor_verdict_precedence` 1, `^def deploy_fingerprint` 1, and the three Task 3 test names 1 each).
