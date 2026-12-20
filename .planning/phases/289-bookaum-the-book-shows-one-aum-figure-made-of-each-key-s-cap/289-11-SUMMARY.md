---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 11
subsystem: Profile -> Exchanges key row / S9 (UI PR, HELD under P-12)
tags: [aum, key_terminals, key-row-balance, basis-line, S9, proof-01]
requires: [289-05]
provides:
  - readOwnKeyTerminals (module-level bounded owner read of the equity_curve row, three JSON paths)
  - balanceSegment(key, terminal): a USD-family key holding a terminal prints the terminal's level and reading day
  - aumBasisLine(terminal): the key-aum-basis line (muted account equity, amber wallet only, nothing when not recorded)
affects: [289-07, 289-13]
tech-stack:
  added: []
  patterns: [JSON-path select with aliases matching the reader's field names, reader-owned trust gate]
key-files:
  created:
    - src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx
  modified:
    - src/components/exchanges/AllocatorExchangeManager.tsx
key-decisions:
  - "The three select aliases (version, is_trustworthy, key_terminals) equal the payload field names, so the row goes to readKeyTerminals as-is and the reader's version 2 plus is_trustworthy gate is the only trust gate (orchestrator amendment, WR-01)"
  - "A BTC key whose terminal basis is null prints NO basis line (amendment SF-02 supersedes the objective's flagged T1 interim muted line)"
requirements-completed: [BAUM-04, BAUM-05, EXPO-02, PROOF-01]
status: complete
commits: 1
plan_head_before: fba6cf1d5fa38562ae2c882c93fe0ac57ff9b812
plan_head_after: a71d81888c0bce892537b78ad6d7b53efce06622
actuals:
  tokens: 31200   # chars/4 over the realized diff (124,879 chars incl. diff headers), plan_head_before..plan_head_after
  tasks: 2
  commits: 1
completed: 2026-12-20
---

# Phase 289 Plan 11: S9 key row balance and basis line Summary

On Profile -> Exchanges a contributing USD-family key's balance now reads from the same per-key terminal S2 prints as its Capital, with the reading day (` · Balance $500,000 · as of Mar 15, 2027`), and the row names its AUM basis under the venue line. The UI PR is HELD under P-12: nothing here is pushed, opened or merged.

(`commits: 1` is the one code commit; this SUMMARY is committed on top. Tasks 1 and 2 landed in that single commit because the component edit and the full arm set were written together, RED first for both; see Deviations.)

## What changed

- `readOwnKeyTerminals(client)`: module-level, `from("allocator_equity_derived").select("version:payload->version, is_trustworthy:payload->is_trustworthy, key_terminals:payload->key_terminals").eq("kind","equity_curve").maybeSingle()`, throws on error. Module-level, so the unbounded-select census keys of the in-component `key_inputs` read did not move (`ledger-ts.txt` unchanged, census green).
- The component reads it once on mount for an allocator or both (a manager has no curve), parses with `readKeyTerminals(row, keysAtMount)`, and holds a map by key id. On a throw it logs a static message with the error `code` only, calls `captureToSentry` with tag `op: readOwnKeyTerminals`, and keeps the map empty so every row takes the shipped segment.
- `balanceSegment(key, terminal?)`: a USD-family key (the shipped test: no well-formed `account_currency`, or no native balance) with a terminal prints `formatUsd(levelUsd)` plus ` · as of {formatDay(readingDay)}` when the day is recorded. Every other case is the shipped expression.
- `aumBasisLine(terminal)`: `<p data-testid="key-aum-basis">` rendered after the venue line on a row that shows a balance and holds a terminal. `account_equity`: `text-xs text-text-secondary`. `wallet_only` with a day: `text-xs text-warning`, naming the day. Anything else prints nothing.
- The terminal lookup is `isLiveKey(key) ? terminalById.get(key.id) : undefined`, so a departed key's terminal is never read, beside the shipped rule that a departed key is never a balance bearer.

## RED / GREEN records

Tracer, at HEAD `fba6cf1d5` (no source change yet), `npx vitest run src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx`:

```
     × tracer: a USD key's row reads its balance and day from its terminal, not api_keys 1407ms
 Test Files  1 failed (1)
      Tests  19 failed | 2 passed (21)
```
(The two passing arms are the shipped-behaviour arms that need no read: the manager arm and the T1 BTC null-basis arm. The arms that wait on the read are RED at HEAD because the read does not exist.)

GREEN after the component change: `Tests 21 passed (21)` for the new file; `npx vitest run src/components/exchanges` then `Test Files 9 passed (9) Tests 306 passed (306)`. The six existing `AllocatorExchangeManager*.test.tsx` files needed no mock change: their mocks lack the `.eq(...).maybeSingle()` chain, the read throws a TypeError, the catch takes the read-failure branch and the render is the shipped segment.

## PROOF-01 records

Byte backup `AEM.orig.tsx` in the session scratch directory taken from the committed source; every neuter was an edit of the committed `AllocatorExchangeManager.tsx`; restore by `cp`, verified by `cmp` (`CMP_OK` each time); no git checkout, restore or stash; `git status --short` empty after each restore; then GREEN.

| Id | Neuter | First RED | Whole-file result | Restore | GREEN |
|---|---|---|---|---|---|
| N11-A | `balanceSegment` ignores the terminal (`if (false as boolean && terminal !== undefined)`) | `× tracer: a USD key's row reads its balance and day from its terminal, not api_keys` | `Tests  9 failed \| 12 passed (21)` (tracer, no-reading-day, wallet-only, basis-null, basis-without-day, non-bearer, order, exit-list, adjacency) | `cp` + `cmp` CMP_OK | `Tests 21 passed (21)` |
| N11-B | `wallet_only` takes the account-equity branch of `aumBasisLine` | `× wallet only: the amber sentence names its day, and never the account-equity line`, `Expected: "Counted in AUM as wallet balance only: open profit and loss could not be read on Mar 15, 2027."`, `Received: "Counted in AUM as account equity: balance plus open profit and loss."` | `Tests  1 failed \| 20 passed (21)` | `cp` + `cmp` CMP_OK | `Tests 21 passed (21)` |
| N11-C | the live-key skip is removed from `balanceBearers` and from the terminal lookup (a departed key holding a terminal becomes a bearer and reads it) | `× a departed key holding a terminal shows no balance and no basis line`, `Expected: "Bybit · Read-only"`, `Received: "Bybit · Read-only · Balance $500,000 · as of Mar 15, 2027"` | `Tests  1 failed \| 20 passed (21)` | `cp` + `cmp` CMP_OK | `Tests 21 passed (21)` |
| N11-D (added) | the trust gate is bypassed: the row is handed to `readKeyTerminals` with `version: 2, is_trustworthy: true` forced | `× an untrustworthy row: the shipped api_keys segment and no basis line`, `× a version 1 row: ...`, `× a row whose trust flag is missing: ...` | `Tests  3 failed \| 18 passed (21)` | `cp` + `cmp` CMP_OK | `Tests 21 passed (21)` |

N11-D proves the amendment's trust gate holds at this seam (the gate itself lives in `readKeyTerminals`, proven in 289-05).

## Verification

- `npm run typecheck`: exit 0. `npm run lint`: exit 0 (4 pre-existing warnings in other files, 0 errors).
- `npx vitest run` over `src/components/exchanges`, `ProfileTabs.test.tsx`, `unbounded-select-census`, `copy-census`, `aum-source-census`, `aum-breakdown-literal-pin`, `degrade-warning-scan`, `holdings-history-reader-census`, `no-email-in-copy`, `aum-breakdown.test.ts`: `Test Files 18 passed (18)  Tests 483 passed (483)`. `ledger-ts.txt` unchanged.
- Acceptance greps: `async function readOwnKeyTerminals` 1, `payload->key_terminals` 1, `Counted in AUM as account equity: balance plus open profit and loss.` 1, `Counted in AUM as wallet balance only: open profit and loss could not be read on` 1.
- `departed-history.test.tsx` once timed out (5.6 s) in a parallel directory run under machine load and passed alone and on the immediate re-run; not caused by this plan.

## Deviations from Plan

1. **[Amendment over objective] A BTC key with `basis: null` prints no basis line.** The objective's flagged interim printed the muted line for a native key composed under T1 (basis null). The orchestrator amendment (SF-02) is binding and says a null basis reads as "not recorded", never as account equity, so that interim is not built; an arm pins the no-line behaviour. A priced BTC key (stored token `account_equity`) still prints the muted line from its token.
2. **[Amendment, S3 half not testable here] "A key in both `key_terminals` and an exit list renders in S2 and not in S3."** S3 is not in this worktree's base (`grep failing_key_exits src` reaches only `queries.ts`). This plan carries the S9 half: an arm where the payload also lists the key in `failing_key_exits` and `no_capital_exited_keys` still prints its terminal balance and basis line (S9 reads `key_terminals` only). The S3 half belongs to the plan that builds S3.
3. **[Process] One code commit for both tasks.** The tracer and the Task 2 arms and source were written together (all arms RED first), so the code is one commit rather than one per task.
4. **[Scope] The read is skipped for a manager role.** The plan says "once on mount"; a manager has no allocator curve, so the request is not made (arm pins it).
5. The T1-BTC arm and a few shipped-behaviour arms pass at HEAD by design; the RED records above name which.

## Flagged interim readings (decided in plan 289-13's checkpoint)

- **OI-7:** a key with no terminal (manager-only, a pre-289 payload, an untrustworthy row, dust, `nonpositive`, `balance_error`, a BTC key with no close, a failed terminal read) shows the shipped `api_keys` segment unchanged and no basis line. The failed-read case also reports to Sentry (`op: readOwnKeyTerminals`).
- A BTC key's `≈ $` figure stays the `api_keys` value (PROD re-measure: equal to the book for both BTC keys); only its basis line comes from the terminal.
- The terminals are read once on mount; a `router.refresh()` does not re-read, so a compose written during the session shows on the next page load.
- Two keys on one exchange account: the balance is shown on the shipped bearer; if the bearer holds no terminal (the compose carries the other key), the bearer shows the shipped segment. Not measured on PROD data.

## Known Stubs

None.

## Threat Flags

None. `readOwnKeyTerminals` is the planned T-289-22 read (user client, owner RLS, `maybeSingle`, three JSON paths); the failure log carries a static message and an error code only (T-289-23).

## Self-Check: PASSED

- `src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx` and the modified `AllocatorExchangeManager.tsx` exist; commit `a71d81888` is an ancestor of HEAD; `git status --short` empty before this file.
