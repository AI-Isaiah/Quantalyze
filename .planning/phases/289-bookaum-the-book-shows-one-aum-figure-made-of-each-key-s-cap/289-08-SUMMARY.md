---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 08
subsystem: allocations UI / S3 "Not in AUM" and the G7 move (UI PR, held under P-12)
tags: [aum, not-in-aum, degrade-registry, key_omissions, departed-history, g7, proof-01]
requires: [289-05, 289-06, 289-07, 289-11]
provides:
  - readKeyOmissions and readNoCapitalExitedKeys (version 2, not trust-gated, owner-held ids, closed reasons) and payload keyOmissions / noCapitalExitedKeys
  - departedHistoryKeysOf (the one key-row mapping marksIncludedKeys and S3 share)
  - NotInAumList, notInAumLines, S3_AWAITING_RULING, S3_REASON_TABLES
  - eleven allocation.not-in-aum.* registry entries and the action ids A-RECONNECT-TO-COUNT, A-INCLUDE-IF-DIFFERENT, A-INCLUDE-HISTORY
  - DUST_NAV_FLOOR_USD pinned to Python's USD_FLOORS.dust_nav
affects: [289-12, 289-13]
tech-stack:
  added: []
  patterns: [one shared defensive reader for two JSONB lists, exhaustive Record tables keyed by a closed union, raw-source enumeration with independent literals]
key-files:
  created:
    - src/app/(dashboard)/allocations/components/NotInAumList.tsx
    - src/app/(dashboard)/allocations/components/NotInAumList.test.tsx
  modified:
    - src/lib/queries.ts
    - src/lib/queries.test.ts
    - src/lib/aum-breakdown.ts
    - src/lib/departed-history.ts
    - src/lib/degrade-warnings.ts
    - src/lib/degrade-warnings.test.tsx
    - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
    - src/app/(dashboard)/allocations/AllocationDashboardV2.failing-key.test.tsx
    - src/app/(dashboard)/allocations/AllocationDashboardV2.unpriced-account.test.tsx
    - src/__tests__/aum-breakdown-literal-pin.test.ts
    - src/__tests__/degrade-warning-scan.test.ts
key-decisions:
  - "A key in AUM (a trust-gated terminal, or an S2 row for a key not priced on the latest day) never has an S3 line; the exclusion set is built from the S2 rows, which are themselves built from the trust-gated key_terminals"
  - "key_omissions and no_capital_exited_keys need version 2 but not is_trustworthy and not the ready gate: a refused book still names them"
  - "Departed keys are decided by departedHistoryInclusion over the shared departedHistoryKeysOf mapping (the same one the marks note uses), never over a copy"
status: complete
commits: 2
plan_head_before: 469b4b3eb60f6382b1ac02b1598e034186908636
plan_head_after: 8c79a35fb53addcfce69de4e9538d1af8aa63eb5
actuals:
  tokens: 28200   # chars/4 over the realized diff (112,797 chars), plan_head_before..plan_head_after
  tasks: 3
  commits: 2
duration: ~1h50m (approximate)
completed: 2026-12-21
---

# Phase 289 Plan 08: S3 "Not in AUM" and the G7 move Summary

Every key the allocation does not count is now named once, under S2, with 288's own sentence through the degrade registry, and the shipped whole-unpriced and failing-key lines live there and nowhere else. The UI PR is HELD under P-12: nothing here is pushed, opened or merged.

(`commits: 2` counts the two code commits `ec22ceaa5` and `8c79a35fb`; this SUMMARY is committed on top.)

## What changed

- `queries.ts`: `readKeyOmissions` and `readNoCapitalExitedKeys` over one shared `readStoredKeyList`: payload must be version 2 (and NOT trustworthy-gated), ids must be keys the owner holds, reasons from the closed sets, no-capital days real calendar days, one entry per key; a drop is counted and logged once with counts only. Both run outside the `ready` gate. `keyOmissions` and `noCapitalExitedKeys` are on the payload type and in `derivePhase07Fields`' `Pick` and return; the payload's `apiKeys` element type gained the four account-identity columns (`venue_account_id`, `venue_server`, `account_shared_with_api_key_id`, `account_share_kind`) the departed-history decision reads. `marksIncludedKeys` now builds its key rows through `departedHistoryKeysOf` (identical output).
- `departed-history.ts`: `departedHistoryKeysOf(apiKeys, perKeyReturns)`, the one mapping both the marks note and S3 use.
- `aum-breakdown.ts`: `KEY_OMISSION_REASONS`, `NO_CAPITAL_EXIT_REASONS`, the `KeyOmission` and `NoCapitalExitedKey` types, `NO_CAPITAL_EXITED_FIELD`, `DUST_NAV_FLOOR_USD = 100`.
- `degrade-warnings.ts`: eleven `allocation.not-in-aum.*` entries (disconnected, history-unknown, history-owner-excluded, history-same-account, revoked, sign-in-failed, dust, no-capital, unit, balance-failed, not-computable), each one label via `labelSegments([label])` and one action; the three new action ids, each with its origin comment. The dust entry prints its threshold with `formatUsd` from an argument, never from typed copy. The history entries take a `verb` (`disconnected | deleted`); 289 only ever passes `disconnected`.
- `NotInAumList.tsx`: `notInAumLines` (pure) and the component. Eyebrow `Not in AUM` (micro mono, uppercase, muted), 8px to the first line, `mt-6` under S2, one `max-w-prose text-sm text-text-secondary` `<p>` per key through `DegradeLine`, not `role="status"`, nothing rendered when empty. Mapping tables `DEPARTED_LINE` and `OMISSION_LINE` are `Record`s keyed by the full closed unions, so a new reason fails to compile until decided.
- `AllocationDashboardV2.tsx`: S3 mounted directly after the S2 block (so under `MissingDataMessage` when S2 is not rendered); `FailingKeyExitNote` and its mount are deleted; `UnpricedAccountNote` loses its whole kind and mounts only when a dated or history account exists (a whole-only list no longer renders an empty status paragraph). Moved lines stay ready-only and still honour `unnamedExits`, so an exit the missing-data message names is not named again.
- Tests: `NotInAumList.test.tsx` (37 arms), reader arms in `queries.test.ts` (16, `-t 289-08`), the dust and no-capital pins, registry samples and the action-vocabulary list, the scan-ledger rows (new `NotInAumList.tsx` row; the dashboard row loses the moved ids and one `role="status"` hit, 8 to 7), and the two G7 pinning tests rewritten to assert the lines in S3 and their absence elsewhere.

## PROOF-01 records

Byte backups in the session scratchpad; restore by `cp`, verified by `cmp`; no git checkout, restore or stash. (Order note: the implementation and the arms were written in one pass, so the plan's "RED at HEAD" for the tracer is shown as a neuter of the mount, not as a run at HEAD; see Deviation 1.)

| Id | Neuter | First RED | Restore | GREEN |
|---|---|---|---|---|
| Tracer | `AllocationDashboardV2.tsx`: the `NotInAumList` import replaced by `const NotInAumList = (_p: unknown) => null;` | `NotInAumList.test.tsx`: `x tracer: the line sits directly under S2, and the key is named in S3 only`; `x a refused book still names its omissions ...`; `Tests  2 failed \| 35 passed (37)` | `cmp ok` | `Tests  37 passed (37)` |
| N8-A reason silently blank | `NotInAumList.tsx`: `account_unknown: "awaiting"` (no line) | `x test_every_reachable_reason_is_mapped_or_awaiting: the awaiting set is exactly the three the spec names` (`AssertionError: expected [ 'account_unknown', ... ] to deeply equal [ 'no_returns', ... ]`); also `x account_unknown: no identity and no owner choice` (`expected [] to deeply equal [ Array(1) ]`); `Tests  3 failed \| 34 passed (37)` | `cmp ok` | `Tests  37 passed (37)` |
| N8-B threshold typed into copy | `aum-breakdown.ts`: `DUST_NAV_FLOOR_USD = 50` | `x 289-08: the S3 dust threshold is the writer's USD_FLOORS.dust_nav, in both languages` (`AssertionError: expected 100 to be 50`); also `x dust prints its threshold from the constant ...` (`expected 50 to be 100`); `Tests  2 failed \| 43 passed (45)` | `cmp ok` | pin file `Tests  8 passed (8)`; `NotInAumList.test.tsx` `37 passed (37)` |
| N8-C terminal key listed twice | `NotInAumList.tsx`: the `if (inAumKeyIds.has(id)) continue;` line removed | `x a key holding a terminal has no line, even when it is departed, revoked and in every list` (the departed key whose end day, 2026-03-15, equals the last returns day: `expected [ { apiKeyId: 'k', ...(3) } ] to deeply equal []`); also the two WR-01 mount arms; `Tests  3 failed \| 34 passed (37)` | `cmp ok` | `Tests  37 passed (37)` |
| N8-D one fact twice | `AllocationDashboardV2.tsx`: an old-testid `dashboard-failing-key-note` mount re-added beside S3 | `x once: no element carries the old note's test id, and the failing-key ids appear only inside S3` (`AssertionError: expected <p role="status" ...>...</p> to be null`); `Tests  1 failed \| 13 passed (14)` | `cmp ok` | `Tests  14 passed (14)` |
| N8-E (not in the plan) reader owner filter | `queries.ts`: `!owned.has(id)` dropped from `readStoredKeyList` | `x drops a key the owner does not hold, and logs received vs kept with no id or reason` (`expected [ 'K1', 'not-mine' ] to deeply equal [ 'K1' ]`); `Tests  1 failed \| 15 passed \| 138 skipped (154)` | `cmp ok` | `-t 289-08`: all 16 pass |
| N8-F (not in the plan) the wiring of the amendment | `AllocationDashboardV2.tsx`: `inAumKeyIds={new Set<string>()}` | `x a key in key_terminals and also in an exit list renders in S2 and not in S3 (review WR-01)` and `x a key with a S2 row because it is not priced on the latest day has no S3 line ...`; `Tests  2 failed \| 35 passed (37)` | `cmp ok` | `Tests  37 passed (37)` |

The "once" arm for the unpriced whole kind (`once: the whole id renders only inside S3, never in the note`, in `AllocationDashboardV2.unpriced-account.test.tsx`) was not given its own neuter; it is the same shape as N8-D and runs green with the rest (`Tests  19 passed (19)`).

## Verification

- Narrowed (the founder's laptop load; see Deviation 4) vitest run over 32 files: the allocation dashboard tests (`AllocationDashboardV2*`), `GlancePanel*`, `AumByStrategyTable`, `MissingDataMessage`, `NotInAumList`, `departed-history`, the whole of `queries.test.ts`, `degrade-warnings`, `aum-breakdown`, and the censuses `degrade-warning-scan`, `copy-census`, `recompute-verdict-census`, `aum-source-census`, `aum-breakdown-literal-pin`, `public-truth-census`, `accounttruth-census`, `holdings-history-reader-census`, `unbounded-select-census`, `computed-at-reader-census`: `Test Files  1 failed | 31 passed (32)`, `Tests  1 failed | 839 passed (840)`. The one failure is `accounttruth-census.test.ts > (6) ... (e) the untrustworthy reason`, a 5000 ms timeout while it runs a throwaway local PostgreSQL cluster under load; it passes with `--testTimeout=60000` (`Tests  54 passed (54)`). It touches nothing this plan changed.
- `npm run typecheck`: exit 0. `npm run lint`: exit 0 (every repo check script printed OK).
- `recompute-verdict-census.test.ts` passes (the S2 component's rename to `AumByStrategyTable` holds; `StrategyBreakdownTable` is not named in non-test source).
- No seeded or e2e run belongs to this plan, so none is PENDING from here. (Plan 289-07's seeded verify and its N7-B record remain PENDING as its SUMMARY says.)

## Deviations from Plan

**1. [Process] Implementation and arms were written in one pass, so "RED at HEAD" is shown by neuter.** Source and tests were authored together and the three tasks landed as two commits (readers, pin and helpers; then the registry, component, mount, G7 removal and tests), not three, because the mount, the removal and the mount arms cannot be split in one file without interactive staging. The tracer and every gate above were each shown RED on a byte-backed neutered copy and GREEN after restore; none of them was run at the base commit.

**2. [Rule 2 - correctness] The departed-key decision needs identity columns the payload type did not carry.** `departedHistoryInclusion` reads `venue_account_id`, `venue_server` and the two share-marker fields; without them every departed key reads `account_unknown`, and hand-built fixtures would still pass. The payload's `apiKeys` element type gained those four fields as optional (they are already projected by `getUserApiKeys` through `API_KEY_USER_COLUMNS`), and `departedHistoryKeysOf` is the one mapping, shared with `marksIncludedKeys` (which now calls it; its output is unchanged). `NotInAumList.test.tsx` drives every `DepartedHistoryReason` through the real decision with real-shaped rows.

**3. [Rule 2 - correctness] The exclusion set is wider than the terminal list.** The orchestrator amendment says to skip any key in `key_terminals`. S2 also gives a dated-unpriced key with no terminal a row ("not priced for {day}"), and such a key can earn an S3 line (for example sign-in failed). `inAumKeyIds` is built from the S2 rows (`strategyRows`), which are built from the trust-gated `keyTerminals` plus those dated keys, so a key is never in S2 and S3. Both arms are in the test file and bite under N8-C and N8-F.

**4. [Process] Narrowed verify, as the machine load required.** The plan's verify runs `src/app/(dashboard)/allocations` whole; the brief said not to. The 32 files above are the ones that import the dashboard, the registry, `queries.ts`, `departed-history.ts` or the censuses, found by grepping `src` and `e2e` for `dashboard-failing-key-note`, `FailingKeyExitNote`, `unnamedExits`, `allocation.unpriced-whole`, `dashboard-unpriced-account-note` and `allocation.failing-key`.

**5. [Disclosure] Reader tests live in `queries.test.ts`, not `queries.my-allocation.test.ts`.** That is where the sibling `failingKeyExits` reader arms are. The tracer verify command in the plan names the latter; it was not edited.

**6. [Rule 3 - blocking] The scan ledger and registry samples had to move in the same change.** `degrade-warning-scan.test.ts` (new `NotInAumList.tsx` row with its 15 ids and 0 hits; the dashboard row loses `allocation.failing-key-*` and `allocation.unpriced-whole` and drops from 8 to 7 trip hits because `FailingKeyExitNote`'s `role="status"` is gone) and `degrade-warnings.test.tsx` (a `SAMPLES` row for each new entry, the closed action vocabulary list with its three new ids) went red the moment the entries existed.

## Flagged interim readings (for plan 289-13's checkpoint; none ruled here)

- **The key label.** S3 prints `apiKeyLabelById` (the form S2 and S9 print, "Bybit — Desk"), falling back to the exit entry's own label only for a key the list does not hold. The shipped notes printed the bare label ("Main"). The sentences are 288's, verbatim; the label is data.
- **One line per key and the precedence.** terminal / S2 row, then departed (by decision), then revoked, then sign-in failed, then failing exit, no-capital exit, whole-unpriced, then `key_omissions`. 288 does not say which wins. A key that is departed and also revoked gets its departed line.
- **The awaiting-ruling set renders NO line:** departed `no_returns`, departed `same_account_as_connected_key_pending`, and a `nonpositive` omission with no no-capital exit (the template needs a day the omission lacks). `S3_AWAITING_RULING` names them and a test enumerates them. The departed key then has no line at all, even if it also sits in `key_omissions`.
- **A `native_unit` omission whose key has no `account_currency`** reads the not-computable line (it needs no unit) rather than printing a blank unit.
- **A no-capital exit with reason `dust`** prints 288's "the account's equity is zero or below" (the one `.no-capital` template covers both reasons).
- **Which line families render while the book is rebuilding.** Departed, revoked, sign-in-failed, omission and no-capital lines render in every state (a refused book is exactly when they explain it); the moved failing-key and whole-unpriced lines stay ready-only, as their old mounts were.
- **A manager-only revoked or sign-in-failed key** (in no allocation, OI-7) would also get an S3 line, because the dashboard's key list is the owner's whole list and nothing in the payload says which keys are allocator keys.
- **`perKeyReturnsByApiKeyId` covers departed keys** only as far as the `csv_daily_returns` read does (the same fidelity `marksIncludedKeys` has); a departed key with no stored returns decides `no_returns` and renders no line (the awaiting set).
- **`allocation.unpriced-whole` for the shipped `whole` list prints `also: false`** (one line per key never follows a dated sentence in S3).

## Known Stubs

None.

## Threat Flags

None beyond the plan's register. T-289-18 (the two readers) is mitigated and proven by N8-E; T-289-19 (a key missing from both lists) by the enumeration test and N8-A.

## Self-Check: PASSED

- Files exist: `NotInAumList.tsx`, `NotInAumList.test.tsx`; acceptance greps: `export function readKeyOmissions` in `queries.ts` = 1, `allocation.not-in-aum.balance-failed` in `degrade-warnings.ts` >= 1, `<NotInAumList` in `AllocationDashboardV2.tsx` >= 1, `A-RECONNECT-TO-COUNT` in `degrade-warnings.ts` >= 2, `DUST_NAV_FLOOR_USD` in `aum-breakdown.ts` >= 1, `S3_AWAITING_RULING` in `NotInAumList.tsx` >= 1, `<FailingKeyExitNote` in `AllocationDashboardV2.tsx` = 0.
- Commits `ec22ceaa5` and `8c79a35fb` are ancestors of HEAD on `worktree-agent-289-p08`; `git rev-list --count` from the base is 2.
- The UI PR is not pushed, opened or merged (P-12). `.planning/STATE.md` and `.planning/ROADMAP.md` were not touched.
