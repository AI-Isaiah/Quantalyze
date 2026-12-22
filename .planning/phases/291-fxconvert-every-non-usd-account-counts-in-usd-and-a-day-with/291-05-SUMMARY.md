---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 05
subsystem: ui
tags: [fx, eur, degrade-registry, unpriced-accounts, literal-pin]
status: complete
requires:
  - phase: 291-01
    provides: native_price_sources.PRICE_INPUT_BY_UNIT, the closed set the TS tokens are pinned to
  - phase: 290-fxrates
    provides: fx_rates.FX_MAX_CARRY_DAYS
provides:
  - "src/lib/native-price-inputs.ts: FX_MAX_CARRY_DAYS, PRICE_INPUTS, PriceInput, readPriceInput"
  - "UnpricedNativeAccount.input on the dated and history arms"
  - "degrade registry: A-WAIT-FIXING and allocation.unpriced-history-eur"
  - "My allocation note: history sentences per price input (euro first); the no-BTC-close dated sentence takes BTC accounts only"
affects: [291-09, 291-10, PR-UI]
requirements-completed: [FX-06]
plan_head_before: e63032a6be4cbf2ac2b3d07c2ffcd226b869ca3c
plan_head_after: a93ba108d4552a9a0aa74d156a341c3545e670ea
actuals:
  tokens: 8850
  tasks: 3
  commits: 3
tech-stack:
  added: []
  patterns:
    - "closed-set reader: absent reads the pre-291 value, anything else outside the set is null and logged as a count"
key-files:
  created:
    - src/lib/native-price-inputs.ts
    - src/__tests__/native-price-inputs-literal-pin.test.ts
  modified:
    - src/lib/queries.ts
    - src/lib/queries.test.ts
    - src/lib/degrade-warnings.ts
    - src/lib/degrade-warnings.test.tsx
    - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
    - src/app/(dashboard)/allocations/AllocationDashboardV2.unpriced-account.test.tsx
    - src/__tests__/degrade-warning-scan.test.ts
key-decisions:
  - "The unknown-input count covers every entry naming an owned key, a whole-out one included, so a writer defect is logged whatever sentence the entry gets"
  - "The empty-note guard sits inside UnpricedAccountNote (return null when no sentence printed), so it follows the sentences and not a second copy of their filters"
coverage:
  - id: D1
    description: "The payload's per-key missing input reaches the page model by name; a pre-291 entry reads as BTC; an unknown token is null and logged with a count only"
    requirement: "FX-06"
    verification:
      - kind: unit
        ref: "src/lib/queries.test.ts#the missing price input reaches the page by name (291 FX-06)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The carry limit and the input tokens have one value in Python and TypeScript"
    requirement: "FX-06"
    verification:
      - kind: unit
        ref: "src/__tests__/native-price-inputs-literal-pin.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The EUR history sentence and its action, in the registry, with the BTC entry unchanged"
    requirement: "FX-06"
    verification:
      - kind: unit
        ref: "src/lib/degrade-warnings.test.tsx#allocation.unpriced-history-eur"
        status: pass
    human_judgment: false
  - id: D4
    description: "The My allocation note renders the history line per input, euro first, and never prints the no-BTC-close dated sentence for a euro account"
    requirement: "FX-06"
    verification:
      - kind: unit
        ref: "src/app/(dashboard)/allocations/AllocationDashboardV2.unpriced-account.test.tsx#per price input (291 FX-06, UI-SPEC History line)"
        status: pass
    human_judgment: false
duration: 20min
completed: 2026-12-21
---

# Phase 291 Plan 05: the reader half of FX-06 Summary

**The dashboard now reads which price an unpriced account is missing (`btc_close` or `eur_rate`), states euro history gaps in ECB-fixing words ahead of the unchanged BTC sentence, and never tells a euro account that a BTC close is missing.**

PR-A, not held. Nothing writes the `input` field yet (plan 291-10, PR-B), so every stored payload reads as `btc_close` and every shipped sentence reads as before.

## Performance

- **Duration:** about 20 min
- **Started:** 2026-12-21T20:29:46Z
- **Completed:** 2026-12-21T20:49:06Z
- **Tasks:** 3
- **Files modified:** 9 (2 new)

## Accomplishments

- `readPriceInput` reads each entry's `input` as a closed set; `UnpricedNativeAccount` carries it on the dated and history arms.
- `FX_MAX_CARRY_DAYS` and `PRICE_INPUTS` are pinned to the Python source by a raw-read test.
- `allocation.unpriced-history-eur` and `A-WAIT-FIXING` are in the registry; the BTC entry and `A-WAIT-CLOSE` are unchanged.
- `UnpricedAccountNote` renders the history skips per input, euro first, and keeps euro (and unknown-input) accounts out of the dated sentence.

## Task Commits

1. **Task 1 (tracer): the reader names each entry's missing price input** - `e36e41c33` (feat)
2. **Task 2: the euro history sentence and its ECB-fixing wait** - `7ea52b557` (feat)
3. **Task 3: the note states the history skips per price input** - `a93ba108d` (feat)

Each task's RED arms were run and seen failing before the implementation; they are committed together with it.

The tracer gate re-ran the Task 1 verify after the commit: 4 files, 418 tests passed, so expansion went ahead.

## Step 0 baseline (HEAD `e63032a6b`)

`npx vitest run src/lib/queries.test.ts src/lib/degrade-warnings.test.tsx "src/app/(dashboard)/allocations/AllocationDashboardV2.unpriced-account.test.tsx" src/__tests__/degrade-warning-scan.test.ts`

```
 Test Files  4 passed (4)
      Tests  261 passed (261)
```

`node scripts/verify-plan-anchors.mjs` on this plan: `claims: 16 checked`, `OK: 1 plan file(s), no stale claims.`

## PROOF-01 records

Each neuter: byte copy to a directory outside the repo, one edit, run, `cp` back, `cmp`, run again. The restore line each time was `cmp: restored byte-identical`.

### N5-A: an unknown token reads as `eur_rate`

Edit (`src/lib/native-price-inputs.ts`):
```
<   return PRICE_INPUTS.find((input) => input === raw) ?? null;
---
>   return PRICE_INPUTS.find((input) => input === raw) ?? "eur_rate";
```
Command: `npx vitest run src/lib/queries.test.ts`

RED:
```
       × an unknown token keeps the key's entry with input null 8ms
AssertionError: expected [ { apiKeyId: 'K1', …(4) } ] to deeply equal [ { apiKeyId: 'K1', …(4) } ]
      Tests  4 failed | 143 passed (147)
```
`cmp: restored byte-identical`, then GREEN:
```
      Tests  147 passed (147)
```

### N5-B: an absent input reads as `eur_rate`

Edit (`src/lib/native-price-inputs.ts`):
```
<   if (raw === undefined) return "btc_close";
---
>   if (raw === undefined) return "eur_rate";
```
Command: `npx vitest run src/lib/queries.test.ts`

RED:
```
     × names the owner's own key and the writer's day on a ready book 9ms
       × absent: an entry with no input reads btc_close (a payload written before 291) 1ms
AssertionError: expected [ { apiKeyId: 'K1', …(4) } ] to deeply equal [ { apiKeyId: 'K1', …(4) } ]
      Tests  10 failed | 137 passed (147)
```
`cmp: restored byte-identical`, then GREEN:
```
      Tests  147 passed (147)
```

### N5-C: the TS carry limit set to 5

Edit (`src/lib/native-price-inputs.ts`):
```
< export const FX_MAX_CARRY_DAYS = 4;
---
> export const FX_MAX_CARRY_DAYS = 5;
```
Command: `npx vitest run src/__tests__/native-price-inputs-literal-pin.test.ts`

RED:
```
     × the TS constant equals the integer in Python's FX_MAX_CARRY_DAYS line and the pinned literal 5ms
AssertionError: expected 5 to be 4 // Object.is equality
      Tests  1 failed | 2 passed (3)
```
`cmp: restored byte-identical`, then GREEN:
```
      Tests  3 passed (3)
```

### N5-D: the EUR entry ends on `A-WAIT-CLOSE`

Edit (`src/lib/degrade-warnings.ts`):
```
<         { action: "A-WAIT-FIXING" },
---
>         { action: "A-WAIT-CLOSE" },
```
Command: `npx vitest run src/lib/degrade-warnings.test.tsx`

RED:
```
     × one account, one day: names the key, the missing ECB fixing and the wait for it 3ms
Expected: "The equity history leaves out MT5 — EUR account on 1 day: no ECB fixing is stored for that day, so it could not be priced in USD. It is priced once an ECB fixing for that day is stored."
Received: "The equity history leaves out MT5 — EUR account on 1 day: no ECB fixing is stored for that day, so it could not be priced in USD. It is priced once that day's BTC close is stored."
      Tests  4 failed | 83 passed (87)
```
`cmp: restored byte-identical`, then GREEN:
```
      Tests  87 passed (87)
```

Guard mutation for the `A-WAIT-CLOSE` acceptance count: on a scratch copy with the sentence reworded, `grep -c 'It is priced once that day'` prints `0` (the file prints `1`).

### N5-E: the dated arm loses its input filter

Edit (`AllocationDashboardV2.tsx`):
```
<   const dated = sorted.filter((a) => a.kind === "dated" && a.input === "btc_close");
---
>   const dated = sorted.filter((a) => a.kind === "dated");
```
Command: `npx vitest run "src/app/(dashboard)/allocations/AllocationDashboardV2.unpriced-account.test.tsx"`

RED:
```
       × a euro dated entry renders no dated sentence, so nothing says 'no BTC close' about it 14ms
AssertionError: expected <p role="status" …(2)>…(1)</p> to be null
      Tests  4 failed | 19 passed (23)
```
`cmp: restored byte-identical`, then GREEN:
```
      Tests  23 passed (23)
```

### N5-F: BTC history rendered before EUR

Edit (`AllocationDashboardV2.tsx`): the `const btcHistory = historyItems("btc_close");` block moved above the `const eurHistory = historyItems("eur_rate");` block.

Command: as N5-E.

RED:
```
       × a euro and a bitcoin history render two sentences in one note, the euro one first 20ms
AssertionError: expected 'The equity history leaves out Alpha B…' to be 'The equity history leaves out Zed EUR…' // Object.is equality
      Tests  1 failed | 22 passed (23)
```
`cmp: restored byte-identical`, then GREEN:
```
      Tests  23 passed (23)
```

## Verification

- `npx vitest run src/lib "src/app/(dashboard)/allocations" src/__tests__`: exit 1, `Test Files  10 failed | 730 passed | 18 skipped (758)`, `Tests  14 failed | 18332 passed | 325 skipped (18671)`. The load average was about 25 at the time: 12 failures were test timeouts and 1 was a 55 s spawn kill.
- The 10 failing files re-run with `--no-file-parallelism`: `Test Files  1 failed | 9 passed (10)`, `Tests  1 failed | 949 passed (950)`. The one failure is the `toFixed` census on `src/lib/dollar-validation.ts`, red at the plan's base (see Issues Encountered).
- After the last commit, the 7 files this plan touches or names: `Test Files  7 passed (7)`, `Tests  551 passed (551)`.
- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0 (0 errors, 4 `no-unused-vars` warnings, all in files this plan does not touch).

Acceptance counts: `readPriceInput` in `queries.ts` 4; `"allocation.unpriced-history-eur"` in `degrade-warnings.ts` 1; `It is priced once that day` there 1; `allocation.unpriced-history-eur` in `AllocationDashboardV2.tsx` 2 and in the scan test 1.

## Decisions Made

See `key-decisions`. UI-SPEC OI-6 (unknown token: no sentence, logged) and OI-11 (the shipped plural rule, singular action sentence) are implemented as written and stay founder questions.

## Deviations from Plan

No auto-fixed issues. Four departures from the letter of the plan:

1. `npm ci` was not run: the worktree already had `node_modules` installed, as the dispatch said.
2. Task 1 also edited the account fixtures in `AllocationDashboardV2.unpriced-account.test.tsx` (a Task 3 file): the new field is required by the type. The shipped expected sentences are unchanged. The shipped expected objects in `queries.test.ts` gained `input: "btc_close"`.
3. The scan ledger's `tripHits` for the dashboard measured unchanged at 8, so only the id list and the reason sentence moved.
4. The worktree branch `phase-291-p05` is outside the executor's generic `agent-*` commit allow-list. Commits were made on it because the dispatch named it; the protected-branch check returned `false`.

## Issues Encountered

- **Pre-existing, out of scope:** `src/__tests__/display-sign-single-source.test.ts` arm R6 is red at `e63032a6b` (`src/lib/dollar-validation.ts  R6: 3 found, pinned 1`), from plan 291-03's formatters. Neither file is touched here. Recorded in `deferred-items.md`; CI will be red until the pin moves.

## Known Stubs

None. `allocation.unpriced-history-eur` renders only once PR-B writes `input: "eur_rate"`, which is the plan's stated order.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- PR-UI's S1 line can read `FX_MAX_CARRY_DAYS` for `{N}`, `account.input` to pick its sentence, and end euro sentences on `A-WAIT-FIXING`.
- Plan 291-10 writes the `input` field; plan 291-09 pins that a euro dated entry never reaches `allocation.unpriced-dated`. R-8's order (PR-A, PR-UI, PR-B) stands: if PR-B merged before PR-UI, a euro account missing the latest day's rate would have no sentence on this page.

## Self-Check: PASSED

`src/lib/native-price-inputs.ts` and `src/__tests__/native-price-inputs-literal-pin.test.ts` exist; `e36e41c33`, `7ea52b557` and `a93ba108d` are ancestors of HEAD.
