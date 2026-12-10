---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
plan: 07
subsystem: analytics-service
tags: [ccxt, contract-test, ast-scan, binance, mocks]
requires:
  - phase: 274-02
    provides: fapipublic_get_premiumindex and public_get_v5_market_tickers renames in fetch_mark_prices
  - phase: 274-03
    provides: fapiprivate_get_income on the realized income walker, test mocks renamed
  - phase: 274-04
    provides: fapiprivate_get_income on the funding walker
provides:
  - analytics-service/tests/test_ccxt_implicit_contract.py (repo-wide implicit-name contract, 11 arms)
affects: [274-06]
key-files:
  created:
    - analytics-service/tests/test_ccxt_implicit_contract.py
decisions:
  - "The N3 neuter was run two ways (verb group deleted from the shape; verb list emptied) because the plan's wording 'delete the verb group' and its expected RED list (every planted-name self-test plus the floor) describe different failures."
status: complete
commits: 2
plan_head_before: ff74fa645
plan_head_after: 8bf9097faa014113b278d4cdaa0794f9f2e2be3f
requirements: [VDATA-01]
actuals:
  tokens: 14000
  tasks: 2
  commits: 2
---

# Phase 274 Plan 07: ccxt implicit-name contract test Summary

**A repo-wide AST contract test fails, naming file, line, name and node kind, on any ccxt implicit method name (production or mock) that the pinned ccxt 4.5.89 does not generate; it went RED on the pre-phase tree and is GREEN on the phase tree with a 12-key, 14-occurrence count-pinned allowlist.**

## What was built

`analytics-service/tests/test_ccxt_implicit_contract.py` (one new file, no other file touched):

- Roots come from `describe()["api"]` of the four `EXCHANGE_CLASSES` plus `public` and `private` (21 roots at 4.5.89), sorted longest first. Shape is `root _? verb (_|[A-Z0-9])`, case-insensitive on root and verb only through scoped `(?i:...)` groups.
- `scan_source` reads `ast.Attribute.attr`, `def` / `async def` names, `ast.keyword.arg` and whole-identifier string constants. `scan_tree` walks `services routers scripts models tests` plus `main*.py` and `sentry_init.py`, skips `.venv`, `node_modules`, `__pycache__`, and excludes this file (asserted: exactly one excluded).
- Binding: `fapi|dapi|sapi|eapi|papi` (any case) must exist on `ccxt.async_support.binance`; any other name on at least one `EXCHANGE_CLASSES` class; `hasattr` on the class only.
- Count-pinned `ALLOWLIST` (keyed on path and name, never a line) with dated `ALLOWLIST_REASONS`, compared with `==`; unexplained findings and stale entries are both listed in the failure message.
- 11 arms: the main contract, the version pin, planted wrong names in all four node kinds, real names clean, planted file under a tmp `tests/` path, shape case rule, binding on stub classes, allowlist-diff arm (unlisted, over-count, stale), non-vacuity floor with known real names, exactly-one-excluded, allowlist/reasons key parity.

## Allowlist as pinned (12 keys, 14 occurrences) and the planned roster

Measured with the module's own `unresolved(scan_tree(ROOT))` at this worktree's HEAD before pinning. It equals the planned roster exactly; no difference to report.

- Prefix filters: `scripts/derivegaps_probe.py` (`private_get_`, `public_get_`, `fapiprivate_get_`, `fapipublic_get_`); `scripts/navbreach_anchor_probe.py` (`private_get_get_`, `public_get_`); `services/okx_bills_chain.py` (`private_get_`); `tests/test_okx_bills_chain.py` (`private_get_`); `tests/test_walletoffset_probe.py` (`private_get_v5`).
- Deliberate negatives: `tests/test_derivegaps_probe.py` `private_post_account_bills` x2 (a `def` and a string); `tests/test_navbreach_anchor_probe.py` `private_post_buy` x2 and `private_get_get_no_such_endpoint` x1.

Scan totals at HEAD: 693 shaped findings over 708 scanned files, 21 roots. The non-vacuity floor is 620.

## PROOF-01 transcripts (verbatim)

Interpreter: the pinned venv's `python` (ccxt 4.5.89), run from `analytics-service`. Byte backups in a scratch dir outside the repo; every restore was `cp` back then `cmp` (no output, exit 0, printed `cmp OK`).

### N0 - pre-phase tree, RED

Pre-fix proof: `git show 662deaf3ec03c832af0d6bb77cd92c4c34ec95f8:analytics-service/services/exchange.py | grep -c "fapiPrivate_get_income"` printed `1`. 662deaf3e is `git merge-base HEAD origin/main`. Exported with `git archive 662deaf3ec03c832af0d6bb77cd92c4c34ec95f8 analytics-service | tar -x` into a scratch dir outside the repo, the new test file copied into its `tests/`, run from that tree's `analytics-service` with the worktree's venv python:

```
python -m pytest tests/test_ccxt_implicit_contract.py -q --no-cov -p no:cacheprovider
E       AssertionError: ccxt implicit-name contract broken.
E         Names the pinned ccxt does not generate (path:line name (kind)):
E           scripts/derivegaps_probe.py:181 fapiPrivate_get_ (str)
E           scripts/derivegaps_probe.py:182 fapiPublic_get_ (str)
E           services/exchange.py:4522 fapiPublic_get_premiumindex (attr)
E           services/exchange.py:2414 fapiPrivate_get_income (attr)
E           services/exchange.py:4552 private_get_v5_market_tickers (attr)
E           services/funding_fetch.py:404 fapiPrivate_get_income (attr)
E           tests/test_derivegaps_probe.py:163 fapiPrivate_get_income (def)
E           tests/test_derivegaps_probe.py:436 fapiPrivate_get_income (def)
E           tests/test_derivegaps_probe.py:466 fapiPrivate_get_income (attr)
E           tests/test_exchange.py:3894 fapiPublic_get_premiumindex (attr)
E           tests/test_exchange.py:3935 private_get_v5_market_tickers (attr)
E           tests/test_exchange.py:3987 fapiPrivate_get_income (attr)
E           tests/test_exchange.py:4076 fapiPrivate_get_income (attr)
E           tests/test_exchange.py:4134 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:118 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:347 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:370 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:386 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:415 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:433 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:450 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:954 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:1121 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:1134 fapiPrivate_get_income (attr)
E           tests/test_exchange_harness.py:404 fapiPrivate_get_income (attr)
E           tests/test_funding_fetch.py:76 fapiPrivate_get_income (attr)
E           ... (15 sites in tests/test_funding_fetch.py in all, lines 76 to 2203)
E           tests/test_job_worker_sync_funding.py:619 fapiPrivate_get_income (attr)
E         Stale ALLOWLIST entries (key, expected, actual):
E           ('scripts/derivegaps_probe.py', 'fapiprivate_get_') expected 1 actual 0
E           ('scripts/derivegaps_probe.py', 'fapipublic_get_') expected 1 actual 0
FAILED tests/test_ccxt_implicit_contract.py::test_every_implicit_name_exists_on_the_pinned_ccxt
1 failed in 7.54s
```

Per-file count of the RED lines: `scripts/derivegaps_probe.py` 2, `services/exchange.py` 3, `services/funding_fetch.py` 1, `tests/test_derivegaps_probe.py` 3, `tests/test_exchange_harness.py` 11, `tests/test_exchange.py` 5, `tests/test_funding_fetch.py` 15, `tests/test_job_worker_sync_funding.py` 1. Total 41 unexplained findings: the four production names (income x2 sites, premiumIndex, Bybit tickers), 35 wrong-named mock sites, 2 old-spelling prefix filters. The scratch export was deleted afterwards. (The listing above is abridged only where marked; the funding_fetch lines were all present in the run.)

### N1 - production name put back (services/exchange.py)

Neuter: in `analytics-service/services/exchange.py` line 2446, `exchange.fapiprivate_get_income,` became `exchange.fapiPrivate_get_income,` (backup `cp`'d first).

```
python -m pytest tests/test_ccxt_implicit_contract.py -q --no-cov -p no:cacheprovider
E           services/exchange.py:2446 fapiPrivate_get_income (attr)
FAILED tests/test_ccxt_implicit_contract.py::test_every_implicit_name_exists_on_the_pinned_ccxt
1 failed, 10 passed in 9.79s
cp backup back; cmp -> cmp OK
11 passed in 9.84s
```

### N2 - mock name put back (tests/test_exchange_harness.py)

Neuter: line 138, `exchange.fapiprivate_get_income = BinanceIncomeVenue([])` became `exchange.fapiPrivate_get_income = BinanceIncomeVenue([])`.

```
E           tests/test_exchange_harness.py:138 fapiPrivate_get_income (attr)
FAILED tests/test_ccxt_implicit_contract.py::test_every_implicit_name_exists_on_the_pinned_ccxt
1 failed, 10 passed in 9.85s
cp backup back; cmp -> cmp OK
11 passed in 9.96s
```

### N3 - shape neutered (this test file)

N3a, the literal reading: `(?i:{verbs})` deleted from the shape, so the line became `return re.compile(rf"(?i:{alternation})_?(?:_|[A-Z0-9])")`. The shape over-matches, so the main contract and the shape self-test go RED:

```
FAILED tests/test_ccxt_implicit_contract.py::test_every_implicit_name_exists_on_the_pinned_ccxt
FAILED tests/test_ccxt_implicit_contract.py::test_the_shape_is_case_insensitive_on_root_and_verb_only
2 failed, 9 passed in 10.35s
cp backup back; cmp -> cmp OK
```

N3b, the dead-scan reading the plan's expected RED list describes: `VERBS = ("get", "post", "put", "delete", "patch")` became `VERBS = ("zzznoverb",)`, so the scan finds nothing:

```
FAILED tests/test_ccxt_implicit_contract.py::test_every_implicit_name_exists_on_the_pinned_ccxt
FAILED tests/test_ccxt_implicit_contract.py::test_a_planted_wrong_name_is_found_in_every_node_kind
FAILED tests/test_ccxt_implicit_contract.py::test_the_real_names_in_every_node_kind_produce_no_finding
FAILED tests/test_ccxt_implicit_contract.py::test_a_planted_file_under_a_tests_path_is_scanned_by_scan_tree
FAILED tests/test_ccxt_implicit_contract.py::test_the_shape_is_case_insensitive_on_root_and_verb_only
FAILED tests/test_ccxt_implicit_contract.py::test_the_scan_is_not_vacuous - A...
6 failed, 5 passed in 9.75s
cp backup back; cmp -> cmp OK
11 passed in 11.88s   (GREEN after restore)
```

The main contract goes RED under N3b because the allowlisted names are no longer found (stale entries), not because a wrong name appeared.

### N13 - version pin neutered (requirements.txt)

Neuter: `ccxt==4.5.89` became `ccxt==4.5.88` (line 33).

```
E       AssertionError: installed ccxt 4.5.89 != requirements.txt pin 4.5.88: a name check against a different ccxt proves nothing
FAILED tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin
1 failed, 10 passed in 11.76s
cp backup back; cmp -> cmp OK
11 passed in 10.13s
```

Every neuter was one edit alone, restored by `cp` from a byte backup and verified with `cmp` before the next. No `git checkout`, `restore` or `stash` was used.

## Verification

- Task 2 verify command, run from `analytics-service` with the pinned venv: `pytest tests/test_ccxt_implicit_contract.py tests/test_binance_income_walk.py tests/test_exchange_harness.py tests/test_exchange.py tests/test_funding_fetch.py tests/test_fetch_mark_prices.py tests/test_walletoffset_probe.py tests/test_derivegaps_probe.py tests/test_okx_reach_guard.py tests/test_job_worker_sync_funding.py tests/test_daily_pnl_read_verdict.py tests/test_derive_broker_dailies_dualmode.py tests/test_nav_twr.py tests/test_cron_router.py -q --no-cov -p no:cacheprovider -n 4` printed `2210 passed, 76 warnings in 43.59s`.
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 152 source files`. The new test file alone under the same flags: `Success: no issues found in 1 source file`.
- Not edited, per the plan: `tests/test_walletoffset_probe.py`'s CR-01 docstring, `supabase/migrations/20260416081039_funding_fees.sql`, `CHANGELOG.md`, `TODOS.md`.

## The 187 record (ROADMAP criterion 3)

Census, re-measured on ccxt 4.5.89: four production names ccxt lacks, not the three the 187 spec listed: the realized and funding income calls (`fapiPrivate_get_income`), the Binance premiumIndex call (`fapiPublic_get_premiumindex`), and the Bybit private tickers call (`private_get_v5_market_tickers`, real name `public_get_v5_market_tickers`). All four are renamed in plans 274-02, 274-03 and 274-04, with their test mocks. N0 above shows all four on the pre-phase tree and 35 wrong-named mock sites.

| 187 criterion | Evidence |
|---|---|
| SC-1, PROD count before any code change | CONTEXT's reading: 0 Binance keys. |
| SC-2, every method exists, pinned by a test that fails on a wrong name | this plan's contract test; N0 RED on the pre-phase tree, N1 and N2 RED on neutered copies |
| SC-3, realized P&L and funding reach the derive, RED on current code | plan 274-03 (N16) and plan 274-04 (N18) |
| SC-4, the mocks use the real names | this plan's scan over `tests/` (N0, N2) |
| SC-5, post-deploy PROD reading | the orchestrator records it at deploy; no PROD number moved because there are 0 Binance keys |
| SC-6, never invent data | plan 274-05 (N10), plan 274-03 (N29, the non-USD refusal), plan 274-06 (N21, N22) |

## Ship handoff (for the orchestrator)

This phase closes `TODOS.md` entries `[187-BINANCEINCOME-NEXT-MILESTONE]` and `[167.1.2.2.2-BINANCE-INCOME-PAGINATION]`. The ship deletes both in the same PR and names both in the CHANGELOG entry. This plan did not edit `TODOS.md`.

CHANGELOG theme for the ship: a repo-wide test fails on any ccxt implicit method name the pinned ccxt lacks (`### Tests`).

## Deviations from Plan

None in behaviour. Two notes:

1. **N3 ran two ways** (see above); both are recorded, both restored with `cmp`.
2. **Parallel plan 274-06.** It edits `routers/cron.py` and `tests/test_cron_router.py`. This test scans `tests/test_cron_router.py` and `routers/` as well. At this worktree's HEAD the scan finds no unresolved name in either, and the allowlist holds no entry for them, so 274-06 should not move it, unless it adds a wrong-shaped name or a deliberate negative there. The orchestrator must re-run `tests/test_ccxt_implicit_contract.py` on the integrated tree after both merge.

## Known Stubs

None.

## Threat Flags

None. The plan adds a test only.

## Self-Check: PASSED

- `analytics-service/tests/test_ccxt_implicit_contract.py` exists; commits `5d6c93795` (scanner, allowlist, N0) and `8bf9097fa` (version pin, self-tests, floor) are on `worktree-agent-274-07`.
