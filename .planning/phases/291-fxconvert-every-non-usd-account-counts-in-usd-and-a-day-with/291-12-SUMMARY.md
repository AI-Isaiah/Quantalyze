---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 12
subsystem: analytics-service account units, MT5 derive, unit-switch builder, price-read census
tags: [fx, eur, mt5, allocator, account-unit, price-registry, python]
status: complete

requires:
  - plan: 291-07
    provides: the derive's one price read per unit and the EUR key_inputs fields
  - plan: 291-08
    provides: the MT5 holdings poll valuing a EUR account at the ECB rate
  - plan: 291-10
    provides: EUR nav marks and an empty PENDING_PR_B
  - plan: 291-11
    provides: native terminal fields and the mixed-book oracle
provides:
  - "account_unit._NATIVE_FLOORS['EUR']: EUR is an MT5 account unit in key mode and in the holdings poll"
  - "job_worker: a strategy in a native unit other than BTC is refused before any write"
  - "unit_switch_series: a switch coin outside PRICED_SWITCH_COINS is refused before any close is read"
  - "census: floors table and price registry must name the same units"
affects: [291-13, 291-14, PR-UI]
requirements-completed: [FX-02, FX-06]

actuals:
  tokens: 9169           # chars/4 over the realized diff (36676 chars)
  tasks: 3
  commits: 5             # MEASURED: git rev-list --count ${PLAN_HEAD_BEFORE}..HEAD, before this SUMMARY's own commit
plan_head_before: 670980f526ac3e74cdae5848f7af9219b2f217d5
plan_head_after: e404f310901330349ff3d392888eea18d0a15e65
completed: 2026-12-22
duration: started 2026-12-22T14:07:28Z, tests finished 2026-12-22T14:37:29Z

key-files:
  created: []
  modified:
    - analytics-service/services/account_unit.py
    - analytics-service/services/job_worker.py
    - analytics-service/services/unit_switch_series.py
    - analytics-service/services/allocator_positions.py
    - analytics-service/tests/test_account_unit.py
    - analytics-service/tests/test_nav_marks_reads.py
    - analytics-service/tests/test_native_price_census.py
    - analytics-service/tests/test_unit_switch_series.py
    - analytics-service/tests/test_allocator_positions_non_ccxt.py
    - analytics-service/tests/test_derive_allocator_equity_job.py
    - analytics-service/tests/test_allocator_equity_terminals.py
    - analytics-service/tests/test_allocator_equity_native_unpriced.py
    - analytics-service/tests/test_fx02_mixed_book_oracle.py
    - analytics-service/tests/test_mt5_read.py
    - analytics-service/tests/test_mt5_soak.py
    - analytics-service/tests/test_mt5_sync_path.py

key-decisions:
  - "A-1 (founder to confirm): the EUR floors are the USD row's numbers read as euros (100.0, 100.0, 1.00)."
  - "A-2: the strategy gate sits right after classification, ahead of the early nav-mark write."
  - "The floors table and the price registry are pinned as equal sets, not as a subset."

coverage:
  - id: D1
    description: "A EUR MT5 key counts in USD in the book and is not left out; a GBP key is still left out by name"
    requirement: "FX-02"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_fx02_mixed_book_oracle.py#test_mixed_book_usd_btc_eur_sums_by_hand"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_derive_allocator_equity_job.py#test_key_mode_eur_anchor_is_priced_at_the_ecb_fixing"
        status: pass
    human_judgment: false
  - id: D2
    description: "A EUR strategy is refused by name before the nav mark, the api_keys update and the return series"
    requirement: "FX-02"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_mt5_derive_branch.py#test_unsupported_currency_fails_permanent_naming_the_code[EUR]"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_nav_marks_reads.py#test_mt5_eur_strategy_is_refused_before_any_write"
        status: pass
    human_judgment: false
  - id: D3
    description: "The switched-series builder cannot price a EUR coin"
    requirement: "FX-02"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_unit_switch_series.py#test_a_eur_switch_coin_refuses_before_any_close_is_read"
        status: pass
    human_judgment: false
  - id: D4
    description: "Every unit with floors has a price source and every priced unit has floors"
    requirement: "FX-06"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_native_price_census.py#test_every_native_unit_with_floors_has_a_price_source"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_native_price_census.py#test_census_pending_pr_b_is_empty"
        status: pass
    human_judgment: false
---

# Phase 291 Plan 12: EUR becomes an MT5 account unit Summary

The EUR floors row is in, so a EUR MT5 key counts in USD in the allocator book. A EUR strategy is
still refused by name, now by its own gate, and the switched-series builder refuses a coin it has
no closes for.

**This plan is PR-B and is HELD until 155.2 passes (P-12).** Nothing was pushed and no PR was
opened. When PR-B is opened its body must state the hold and the merge order PR-A, PR-UI, PR-B.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 RED | 27fcc92bb | test(291-12): add failing arms for EUR as a native unit and pin that a EUR strategy writes nothing |
| 3 RED | 463abcbb8 | test(291-12): require the floors table and the price registry to name the same units |
| 1 GREEN | 5f9b26296 | feat(291-12): admit EUR as an MT5 account unit and keep a EUR strategy refused by name |
| 2 RED | e410c66ed | test(291-12): EUR converts in the refusal tests, GBP stays refused, and a EUR switch coin must read no close |
| 2 GREEN | e404f3109 | feat(291-12): the switched-series builder refuses a coin with no stored closes |

Task 3's commit was placed before the floors row on purpose: after it, the equality arm could not
have gone RED on real code. Its GREEN is 5f9b26296.

**Base:** `670980f526ac3e74cdae5848f7af9219b2f217d5`.

**292 rebase check:** no-op. PR #1560 is still open (not merged), so nothing was rebased.

## Results

All Python runs: the shared venv, from `analytics-service/`, `-p no:cacheprovider`, under the
shared heavy lock.

- `node scripts/verify-plan-anchors.mjs` on 291-12: `claims: 19 checked`,
  `OK: 1 plan file(s), no stale claims.` Also OK after the edits, and OK on 291-13 and 291-14.
- Step 0 baseline, the plan's four files: `418 passed, 22 warnings`
- Step 1, C-3 measured (the floors row added with no gate, then restored by copy,
  `cmp` identical), `-k unsupported_currency`: `1 failed, 1 passed`, the failure being
  `[EUR]`: `'Insufficient broker history. At least 2 days of activity required.' !=
  'Returns in EUR are not supported yet, so no metric is computed.'`
- Task 1 RED (`test_account_unit.py`, `test_nav_marks_reads.py`): `2 failed, 72 passed`;
  `tdd-red-evidence` verdict `RED_EVIDENCE_OK` / `target_test_failed`
- Task 3 RED (census): `1 failed, 5 passed`, `floors: ['BTC'], price sources: ['BTC', 'EUR']`
- Task 1 GREEN (the two files above, the census and `test_mt5_derive_branch.py`): `168 passed`
- Tracer gate (auto mode), the plan's verify re-run after the commit: `121 passed`
- Task 2 RED, 23 files with the floors row in place: `8 failed, 1174 passed`
- Task 2 RED, the new switch arm (13 files): `1 failed, 841 passed`,
  `AssertionError: a close was read for a EUR switch coin`
- Task 2 GREEN, 12 files: `586 passed`
- 230 related files (those naming a changed module, or walking or reading `services/`), `-n 2`:
  `10892 passed, 55 skipped, 7 xfailed`
- mypy strict, the plan's command (cache outside the tree):
  `Success: no issues found in 155 source files`
- Vitest, the 60 files that name the changed Python modules or `analytics-service/services`,
  `--maxWorkers=2`: `60 passed (60)`, `2853 passed | 5 skipped`
- Full pytest suite (the plan's Task 3 verify): not run locally; left to CI on the PR.

Acceptance counts: `"EUR": UnitFloors` 1; the unedited A-2 parametrize line 1;
`git diff --stat <base>..HEAD -- analytics-service/tests/test_mt5_derive_branch.py` is empty;
`setitem` lines naming `_NATIVE_FLOORS` 0; `_admit_eur` anywhere in tests 0; non-comment
`PRICED_SWITCH_COINS` lines in `unit_switch_series.py` 2;
`def test_census_pending_pr_b_is_empty` 1.

Green on arrival, by construction: `test_census_pending_pr_b_is_empty` (291-10 emptied the set)
and `test_mt5_eur_strategy_is_refused_before_any_write` (the old unsupported-code arm still
refused EUR). N12-A, N12-B and N12-B2 are that arm's RED.

## The `native_unit` / `native_unpriced` check

A throwaway real-derive probe outside the repo, key mode, a fixing stored for the mark day:

| | EUR nav mark | EUR `nav_mark_refusal` | EUR anchor reason | GBP `nav_mark_refusal` |
| --- | --- | --- | --- | --- |
| without the EUR row | not stored | `native_unpriced` | `native_unit` | `native_unit` |
| with the EUR row | stored | none | none | `native_unit` |

The interim gap was real and the row closes it. No arm was added for it, because two existing
ones pin the result with no monkeypatch:

- (a) `test_mt5_eur_key_derive_marks_at_the_ecb_fixing` (RED under N12-D);
- (b) `test_mt5_key_with_a_native_unit_nobody_can_price_is_refused_native_unit` (GBP).

## Rewritten tests

| Test | Old | New |
| ---- | --- | --- |
| `test_mt5_non_usd_currency_skips_honestly` | EUR skipped | GBP skipped |
| `test_mt5_poll_still_skips_an_unsupported_code_with_a_native_price_source` | EUR, ETH | GBP, ETH |
| `_mt5_class_probe` / `CLASS_PROBES` | EUR | GBP |
| `test_key_mode_a_non_btc_native_code_is_never_priced_with_btc_closes` | EUR: NULL USD balance, no BTC read | GBP: the same assertions; then EUR: 13333.3236 dated 2026-12-18, no BTC read |
| `test_key_mode_unsupported_currency_is_skipped_like_a_native_one` | EUR | GBP |
| `test_compose_omits_a_native_unit_key_without_degrading` | docstring says EUR | docstring says GBP (seeds by reason) |
| `test_an_unsupported_unit_key_keeps_the_native_unit_path_unchanged` | docstring says EUR | docstring says GBP |
| `test_well_formed_unknown_code_is_unsupported_with_its_code` | EUR, ETH, gbp, XAU | ETH, gbp, XAU; EUR has its own native arm |
| `test_an_unclassifiable_currency_skips_the_wait_like_an_absent_equity` | `"", "b!tc", "EUR"` | `"", "b!tc", "GBP"` |
| `test_an_unresolved_account_currency_is_inconclusive` | EUR case | GBP case |
| `test_an_unresolved_account_currency_exits_nonzero` | EUR | GBP |
| `test_fetch_mt5_account_balance_is_none_for_a_non_usd_or_unreadable_currency` | includes EUR | EUR kept, GBP added so the unsupported branch stays covered |
| `test_every_native_unit_with_floors_has_a_price_source` | subset | equality |
| `test_mixed_book_usd_btc_eur_sums_by_hand` | no `key_omissions` | a GBP key added; `key_omissions` names it alone, sum still 214000 |

The other EUR arms lost their `_admit_eur` call and keep their expectations.
`tests/test_mt5_derive_branch.py` is not edited.

## PROOF-01 records

Each record: a byte copy outside the repo, one edit, a check that the file differs from the copy,
the run, restore by copy, `filecmp.cmp(shallow=False)`, the run again. `git status --short` was
empty after each. Command:
`lockf -k /tmp/quantalyze-heavy.lock <venv python> -m pytest <targets> -q -p no:cacheprovider --tb=short`.

`E` = `tests/test_mt5_derive_branch.py::test_unsupported_currency_fails_permanent_naming_the_code[EUR]`,
`S` = `tests/test_nav_marks_reads.py::test_mt5_eur_strategy_is_refused_before_any_write`.

**N12-A** (the strategy gate deleted), `E` and `S`

```
RED   E   AssertionError: assert ['Insufficien...ty required.'] == ['Returns in ...is computed.']
      E   AssertionError: assert (<DispatchOut...'done'>, None) == (<DispatchOut..., 'permanent')
      FAILED tests/test_mt5_derive_branch.py::test_unsupported_currency_fails_permanent_naming_the_code[EUR]
      FAILED tests/test_nav_marks_reads.py::test_mt5_eur_strategy_is_refused_before_any_write
      2 failed, 1 warning in 10.17s
restored byte-identical (cmp): True
GREEN 2 passed, 1 warning in 10.67s
```

**N12-B** (the gate moved after the strategy path's `_persist_account_unit` call), `E` and `S`

```
RED   E   AssertionError: assert [('api_keys',...date': None})] == []
      E     Left contains one more item: ('api_keys', {'account_currency': 'EUR', 'account_balance_native': 0.1105, 'account_balance_usdt': None, 'account_balance_usdt_close_date': None})
      E   AssertionError: assert {('key-mt5', ...+00:00', ...}} == {}
      (exit 1)
restored byte-identical (cmp): True
GREEN 2 passed, 1 warning in 10.01s
```

**N12-B2** (the gate moved just below the early nav-mark write), `E` and `S`

```
RED   E   AssertionError: assert {('key-mt5', ...+00:00', ...}} == {}
      E     {('key-mt5', '2026-10-08'): {'allocator_id': 'u1',
      FAILED tests/test_nav_marks_reads.py::test_mt5_eur_strategy_is_refused_before_any_write
      1 failed, 1 passed, 1 warning in 10.63s
restored byte-identical (cmp): True
GREEN 2 passed, 1 warning in 10.35s
```

`E` stays green here, so the shipped arm alone does not pin "no nav mark"; `S` does.

**N12-C** (the `PRICED_SWITCH_COINS` guard deleted),
`tests/test_unit_switch_series.py::test_a_eur_switch_coin_refuses_before_any_close_is_read`

```
RED   E   AssertionError: a close was read for a EUR switch coin
      1 failed, 1 warning in 9.92s
restored byte-identical (cmp): True
GREEN 1 passed, 1 warning in 10.00s
```

**N12-D** (the EUR row removed from `account_unit.py`). Nine targets: `76 passed` GREEN after
restore. A second run over the seven whole files gives the lines below (one per test or helper
site, trimmed to the assertion):

```
RED   test_derive_allocator_equity_job.py: assert None == 13333.3236 ± 1.0e-09
      AssertionError: Expected mock to have been awaited once. Awaited 0 times.
      AssertionError: assert [] == [{'utc_day_is....0 ± 1.0e-09}]
      KeyError: 'unpriced_days'   (two arms)
      AssertionError: assert 'native_unit' == 'native_unpriced'
      AssertionError: assert ('DONE' == 'FAILED'
      test_allocator_positions_non_ccxt.py: assert "MT5 account currency is EUR — USD conversion isn't supported yet, so this account was skipped." is None
      AssertionError: assert 'MT5 account ... was skipped.' == 'No ECB fixin... of holdings.'
      Failed: DID NOT RAISE AllocatorHoldingsSyncTransientError
      test_fx02_mixed_book_oracle.py: assert 160000.0 == 214000.0 ± 1.0e-06
      test_nav_marks_reads.py: KeyError: ('key-mt5', '2026-10-08')
      test_native_price_census.py: AssertionError: floors: ['BTC'], price sources: ['BTC', 'EUR']
      test_account_unit.py: AccountCurrencyUnsupported: account currency is not supported   (two cases)
      test_allocator_equity_terminals.py: two EUR arms failed inside the roundtrip compose helper
      17 failed, 429 passed
restored byte-identical (cmp): True
```

**N12-E** (EUR dropped from `PRICE_INPUT_BY_UNIT`),
`test_every_native_unit_with_floors_has_a_price_source`

```
RED   E   AssertionError: floors: ['BTC', 'EUR'], price sources: ['BTC']
      1 failed, 1 warning in 10.00s
restored byte-identical (cmp): True
GREEN 1 passed, 1 warning in 9.73s
```

N12-E would also have reddened the old subset arm. What equality adds, a priced unit with no
floors, is shown by the N12-D census line.

## Skipped and expected-failure tests

None was added or changed by this plan.

- pytest, 55 skips: `test_compute_jobs_fencing` 28 (test Supabase project not configured, and the
  booked `P1 TODO` ReadTimeout skips), `test_sync_trades_enqueue_failure_bridge_live` 10,
  `test_persist_csv_daily_returns_live` 6, `test_compute_job_metadata_merge_live` 5,
  `test_refresh_snapshot_restore_live` 2, `test_sync_trades_preserves_fills` 2,
  `test_job_worker` 1 (all no local database or lane), `test_mt5_validate` 1 (empty parameter set).
- pytest, 7 xfails: `test_seedhold_bound`, the booked seed-hold triple-fault residual.
- vitest, 5 skips, all live-database blocks: `request-allocator-holdings-sync-queued.test.ts` 4,
  `claim-dedupe-done-pending-children-guard.test.ts` 1.

## Deviations from Plan

**1. [Rule 2] A no-write arm for the strategy gate**, `test_mt5_eur_strategy_is_refused_before_any_write`
in `test_nav_marks_reads.py`, with neuter N12-B2. The shipped `[EUR]` arm cannot see a nav mark.

**2. [Rule 3] Suites outside the plan's list went red on the real row** and were rewritten:
`test_mt5_read.py` and `test_mt5_soak.py`. `test_nav_marks_reads.py` lost its `_admit_eur` use.
`test_mt5_sync_path.py` was still green; GBP was added so its unsupported branch keeps a case.
Commit e410c66ed.

**3. The switch arm is in `test_unit_switch_series.py`**, beside the ETH refusal, not in
`test_okx_unit_switch_edges.py`.

**4. A GBP member in the mixed-book oracle** pins SC-1's second half through a real derive and
compose; no existing arm did.

**5. Comments made false by the row were updated**, including one line in `allocator_positions.py`
(not in the plan's list).

**6. N12-B2 and the Task 3 commit order** are additions to the plan's steps.

## Plan claims that did not hold

- The file list omitted `test_mt5_read.py`, `test_mt5_soak.py` and `test_nav_marks_reads.py`.
- `test_okx_unit_switch_edges.py` has no `coin_without_price_source` arm; the arms are in
  `test_unit_switch_series.py`.
- N12-B, "after `_persist_account_unit`'s first call": the first call is inside the key-mode skip.
  The strategy path's call is the second, and that is the one the gate was moved past.
- Task 3, "the static census lists `build_switched_series`'s guard site and the strategy gate":
  neither adds a reference to a watched name. Both functions were already listed; `CENSUS` is
  unchanged.
- Task 3, "record RED if any pending site is left": none was left after 291-10.

## Behaviour changes to know

- `mt5_read._settle_deal_history` returned at once for EUR (an unclassifiable code). It now
  classifies EUR and waits for the history to settle. So a EUR **strategy** spends that wait
  before the gate refuses it, and a history that never settles ends that attempt on the transient
  unsettled path, not on the "Returns in EUR" stamp. By reading the code; no arm drives it.
- The operator scripts that call `classify_account_currency` (`mt5_soak`, `flowtiming_dry_run`,
  `mt5offset_dry_run`) now judge a EUR account on the EUR floors.

## TDD Gate Compliance

Tasks 1 and 2 each have a `test` commit followed by a `feat` commit. Task 3's `test` commit
(463abcbb8) is turned green by Task 1's `feat` commit. Between 5f9b26296 and e410c66ed the old
EUR-refusal tests are red, which is the plan's own order.

## Known limits

- A-1 is the founder's to confirm.
- A EUR account counts in the book while a strategy on the same account shows "Returns in EUR are
  not supported yet" (A-2, recorded in the plan).
- PROD holds no EUR account, so nothing here was observed against a live one.

## Known Stubs

None.

## Self-Check: PASSED

The modified files and this summary exist; commits 27fcc92bb, 463abcbb8, 5f9b26296, e410c66ed
and e404f3109 are ancestors of HEAD. No commit message carries an attribution line or a CI skip
token.
