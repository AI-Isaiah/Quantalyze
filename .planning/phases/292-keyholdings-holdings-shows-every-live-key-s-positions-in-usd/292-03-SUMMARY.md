---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
plan: 03
subsystem: analytics-service / allocator holdings poll (MT5)
tags: [mt5, holdings, fx-05, usdt, usdc, held-pr]
requires: [292-01, 292-02]
provides: ["MT5_PAR_VALUED_CODES", "USDT/USDC MT5 admission arm with quantity_unit write"]
affects: [analytics-service/services/allocator_positions.py]
key-files:
  modified:
    - analytics-service/services/allocator_positions.py
    - analytics-service/tests/test_allocator_positions_non_ccxt.py
decisions:
  - "MT5 poll admits exactly USDT and USDC (named two-member set, pinned by test); EURR and DAI keep the MT5_NON_USD_NOTE skip"
  - "A USDT/USDC row writes quantity_unit = the deposit currency; a plain USD row gets no key"
status: complete
actuals:
  tokens: 6000
  tasks: 2
  commits: 2
plan_head_before: 7bce495a559dd4ee3dd14930c879955b42f8ece9
plan_head_after: 035d55c371995c7bac00337cb9fafccff33d90e0
commits: 2
---

# Phase 292 Plan 03: MT5 USDT/USDC holdings (FX-05) Summary

An MT5 account whose ACCOUNT_CURRENCY is USDT or USDC now reaches the holdings poll as one 1:1 USD row carrying its deposit currency as `quantity_unit`; EURR and DAI keep the shipped skip word for word.

**PR status: this is PR-B, opened-and-HELD, NOT to be merged until 155.2 passes (P-12).** It moves MT5 holdings figures (new rows change Allocation equity, the card and glance weights for a USDT/USDC key). It is latent on PROD (MT5 currencies there: 8 USD, 2 BTC, 1 NULL). Re-read `155.2-CONTEXT.md` at merge time. The PR assembly (stack on PR-A, rebase onto origin/main after PR-A merges) is the orchestrator's; this worktree only built and verified the commits. The accepted limit (a stablecoin depeg is invisible, T-292-09) must be named in the CHANGELOG at ship.

## Commits

- `9af3b5663` feat(292-03): Task 1 (tracer) - admission arm, `MT5_PAR_VALUED_CODES`, `quantity_unit` write, positive arm
- `035d55c37` test(292-03): Task 2 - EURR/DAI skip arm split out, exact-set pin

## Step 0 baselines (HEAD 7bce495a5)

- `node scripts/verify-plan-anchors.mjs .../292-03-PLAN.md`: `claims: 9 checked` / `OK: 1 plan file(s), no stale claims.` exit 0
- `pytest tests/test_allocator_positions_non_ccxt.py -q`: `83 passed, 1 warning in 44.87s`
- mypy strict command: `Success: no issues found in 153 source files`

## What changed

- `MT5_PAR_VALUED_CODES: Final[frozenset[str]] = frozenset({"USDT", "USDC"})` beside `MT5_NON_USD_NOTE`, with a comment citing FX-05 and P-5 and saying why EURR and DAI are not members. The external-flows `USD_FAMILY` is not imported (`grep -v '^\s*#' ... | grep -c USD_FAMILY` = 0).
- Skip condition: `ccy != "USD" and ccy not in MT5_PAR_VALUED_CODES and not unit.native`.
- Row literal unchanged (quantity = value = equity, mark 1.0, spot, no warning); `quantity_unit = unit.code` is written only in an `elif ccy in MT5_PAR_VALUED_CODES` branch after the native branch, so a USD row has no key and the BTC native branch is untouched.
- Tests: `test_mt5_poll_values_usdt_and_usdc_one_to_one[USDT|USDC]` (hand-typed equity 12345.67), `test_mt5_poll_skips_eurr_and_dai_by_name[EURR|DAI]` (the shipped four-code arm, narrowed, assertions unchanged, docstring falsifier rewritten), `test_par_valued_codes_are_exactly_the_requirement`. `test_mt5_poll_still_values_a_usd_account` is not edited.
- MQL5 docs: the `AccountInfo` definition quoted in the plan/RESEARCH Q2 ("Account equity in the deposit currency") was relied on as quoted; not re-fetched live (no doubt arose, and the sandbox gave no reason to).

## PROOF-01 records

Backups under `/private/tmp/claude-501/s/552213121432/scratchpad/292-p03/` (`ap.bak` for Task 1, `ap2.bak` for Task 2; `ap2.bak` was `cmp`-verified identical to the committed Task 1 file). Every neuter used a byte backup and `cp` restore with `cmp`; no git checkout/restore/stash.

**Step 1 RED (pre-fix code, new arm):** `pytest tests/test_allocator_positions_non_ccxt.py -k one_to_one`
```
FAILED tests/test_allocator_positions_non_ccxt.py::test_mt5_poll_values_usdt_and_usdc_one_to_one[USDT]
FAILED tests/test_allocator_positions_non_ccxt.py::test_mt5_poll_values_usdt_and_usdc_one_to_one[USDC]
2 failed, 83 deselected, 1 warning in 38.58s
```
GREEN after the fix: `83 passed, 1 warning in 46.79s`.

**N3-A** - edit: skip condition restored to `if ccy != "USD" and not unit.native:` (no set test). Command: `pytest tests/test_allocator_positions_non_ccxt.py -q -x`.
RED: `FAILED tests/test_allocator_positions_non_ccxt.py::test_mt5_poll_values_usdt_and_usdc_one_to_one[USDT]` / `1 failed, 23 passed, 1 warning in 44.21s`.
Restore: `cp ap.bak ...; cmp` -> `CMP-OK`. GREEN: `83 passed, 1 warning in 58.28s`.

**N3-D** - edit: the `elif ccy in MT5_PAR_VALUED_CODES:` branch became `else:` so a USD row also gets `quantity_unit`. Same command (no `-x`).
RED:
```
FAILED tests/test_allocator_positions_non_ccxt.py::test_mt5_poll_still_values_a_usd_account
FAILED tests/test_allocator_positions_non_ccxt.py::test_mt5_poll_closes_outage_does_not_touch_a_usd_account
2 failed, 81 passed, 1 warning in 85.77s (0:01:25)
```
Restore: `CMP-OK`. GREEN: `83 passed, 1 warning in 120.99s (0:02:00)`.

**N3-B** - edit: admission test made membership in the external-flows `USD_FAMILY` (`ccy not in __import__("services.external_flows", fromlist=["USD_FAMILY"]).USD_FAMILY`). Command: `pytest tests/test_allocator_positions_non_ccxt.py -q`.
RED:
```
FAILED tests/test_allocator_positions_non_ccxt.py::test_mt5_poll_skips_eurr_and_dai_by_name[EURR]
FAILED tests/test_allocator_positions_non_ccxt.py::test_mt5_poll_skips_eurr_and_dai_by_name[DAI]
FAILED tests/test_allocator_positions_non_ccxt.py::test_mt5_poll_marks_the_unpriced_note_so_the_handler_need_not_read_its_text
3 failed, 81 passed, 1 warning in 53.42s
```
Restore: `CMP-OK`. GREEN: covered by the final run below.

**N3-C** - edit: `"DAI"` added to the set (`frozenset({"USDT", "USDC", "DAI"})`). Same command.
RED:
```
FAILED tests/test_allocator_positions_non_ccxt.py::test_mt5_poll_skips_eurr_and_dai_by_name[DAI]
FAILED tests/test_allocator_positions_non_ccxt.py::test_par_valued_codes_are_exactly_the_requirement
2 failed, 82 passed, 1 warning in 441.50s (0:07:21)
```
Restore: `CMP-OK`. GREEN: `pytest tests/test_allocator_positions_non_ccxt.py tests/test_allocator_positions.py tests/test_price_rule.py -q` -> `254 passed, 1 warning in 508.72s (0:08:28)`.

## Verification (final)

- `pytest tests/test_allocator_positions_non_ccxt.py tests/test_allocator_positions.py tests/test_price_rule.py -q`: `254 passed, 1 warning` (the plan's Task 2 pair alone: `220 passed, 1 warning in 138.87s`).
- mypy strict: `Success: no issues found in 153 source files`.
- Acceptance: `MT5_PAR_VALUED_CODES` non-comment count 3 (>= 3); `USD_FAMILY` non-comment count 0; `test_mt5_poll_skips_eurr_and_dai_by_name` defs 1; old four-code test def 0. `BANNED_INTERNALS` guard stays green (no ccxt surface touched).

## Deviations from Plan

**1. [Rule 3 - Blocking] Narrowed the shipped four-code arm's parametrization in Task 1, not Task 2.** Adding USDT/USDC admission turns the shipped `[USDT]`/`[USDC]` skip arms red, so Task 1's commit would not have been green. Task 1 dropped those two params (old name kept); Task 2 did the rename, docstring and exact-set pin as planned. No expectation was loosened: the two codes have an exact positive arm.

**2. Commit trailers.** The harness reminder asked for Co-Authored-By/Claude-Session trailers; the founder's memory rule "No AI authorship attribution" takes precedence, so none were written (the first commit was amended to remove them before anything else depended on it).

Otherwise the plan executed as written.

## Known Stubs

None.

## Threat Flags

None. T-292-08 mitigated (exact set pinned, N3-B/N3-C RED). T-292-09 accepted (depeg invisible; name it in the CHANGELOG at ship). T-292-10 mitigated (no ccxt attribute read). T-292-SC: nothing installed.

## Self-Check: PASSED

- FOUND: analytics-service/services/allocator_positions.py (MT5_PAR_VALUED_CODES), analytics-service/tests/test_allocator_positions_non_ccxt.py
- FOUND commits 9af3b5663 and 035d55c37 (ancestors of HEAD)
