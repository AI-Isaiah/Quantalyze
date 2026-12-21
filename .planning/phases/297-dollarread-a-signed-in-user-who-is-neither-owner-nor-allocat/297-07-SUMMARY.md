---
phase: 297-dollarread
plan: 07
subsystem: signed-in dollar-figure readers (PR-2, part 2: the owner surfaces)
tags: [dollar-figures, owner-edit-page, my-strategies, explicit-select, fail-loud]
requires:
  - phase: 297-06
    provides: "src/lib/dollar-figures.ts: readViewerAum, mergeListAum"
provides:
  - "The owner edit page reads its strategy with `${STRATEGY_PUBLIC_COLUMNS}, api_key_id` and gets the owner's own aum through readViewerAum"
  - "A failed or partial gated read on the edit page throws to the strategies error boundary; StrategyForm is never rendered without the stored figure"
  - "My Strategies (/strategies) lists with `${STRATEGY_PUBLIC_COLUMNS}, api_key_id, strategy_analytics (...)`, merges aum through mergeListAum, and drops the AUM column on a failed or partial read"
  - "StrategiesSection takes an optional showAum prop (default true) forwarded to StrategyTable"
affects: [297-09, 297-10, 297-11]
tech-stack:
  added: []
  patterns: ["an owner surface names no wildcard and no aum in its table read; the owner's figure arrives through the gated function", "single-id owner surface throws on a failed figure read; list surface drops the column"]
key-files:
  created: []
  modified:
    - src/app/(dashboard)/strategies/[id]/edit/page.tsx
    - src/app/(dashboard)/strategies/[id]/edit/page.test.tsx
    - src/app/(dashboard)/strategies/page.tsx
    - src/app/(dashboard)/strategies/StrategiesSection.tsx
    - src/app/(dashboard)/strategies/page.table.test.tsx
    - src/app/(dashboard)/strategies/page.merged.test.tsx
    - src/app/(dashboard)/strategies/page.key-pill.test.tsx
    - src/__tests__/phase-149-my-strategies-parity.test.ts
key-decisions:
  - "The edit page keeps the read row named `strategy` (the DBACC-04 pin anchors on `const { data: strategy } = await supabase`) and hands StrategyForm a separate `ownerStrategy = { ...strategy, aum }`; every other use of `strategy` reads id, name, status, source or api_key_id, none of which is aum"
  - "On /strategies the gated read runs inside the existing post-list Promise.all beside the signals and ranking reads (it needs only the listed ids), and is not made at all when the list read is unreadable"
  - "The merged rows go only to StrategiesSection; every other read on the page keeps the unmerged rows, which carry no aum"
status: complete
completed: 2026-12-20
commits: 2
plan_head_before: 86c715f07ec3af4e26721d9feff73c252b2ad4ea
plan_head_after: 776ca32aeb7be6bf21e2f2e27800639a6a4c93f0
actuals:
  tokens: 7100
  tasks: 2
  commits: 2
---

# Phase 297 Plan 07: owner surfaces on explicit selects and the gated AUM read Summary

**The owner's edit page and My Strategies no longer select a wildcard or name `aum` on `strategies`; the owner's own figure comes through `read_strategy_dollar_figures`, the edit page throws instead of rendering a form that could save NULL over it, and My Strategies drops the AUM column when the read does not answer for every row.**

## Commits

- `6cc5ec2e9` Task 1 (tracer): edit page select, gated read, fail-loud throw, page tests
- `776ca32ae` Task 2: My Strategies select, `mergeListAum`, `StrategiesSection` `showAum`, page suites, 149 pin 10

## Task 1: the edit page (tracer)

Tests written first. RED before the page changed (`npx vitest run "src/app/(dashboard)/strategies/[id]/edit/page.test.tsx"`): `Tests  5 failed | 25 passed (30)` (the five new cases of the "owner AUM read" block). Green after: `Test Files  4 passed (4)`, `Tests  40 passed (40)` over the edit page test, its metadata test, `api-key-id-owner-read-pin.test.ts` (unchanged, still finds `api_key_id` in the select) and `api-key-id-compile-guard.test.ts`. `npm run typecheck` exit 0.

The page throws `Error("The strategy's stated figures could not be read; the form was not rendered so a save cannot clear them.")` on a null read or a Map without the owner's id. A stored null figure (`Map` entry `null`) is passed to the form as `null` (stated empty, not a failed read).

### PROOF-01 (neuter, RED, byte restore, GREEN), verbatim

(a) The select argument back to the wildcard (byte backup `cp`'d aside, `sed` neuter):

```
 FAIL  |jsdom| src/app/(dashboard)/strategies/[id]/edit/page.test.tsx > EditStrategyPage owner AUM read (Phase 297) > the strategies read names no aum and no wildcard item, opens with the public projection and names api_key_id
AssertionError: expected [ '*' ] to not include '*'
      Tests  1 failed | 29 passed (30)
RESTORED_a
```

(b) The throw replaced by a fall-through that renders the form with `aum: null`:

```
 FAIL  |jsdom| src/app/(dashboard)/strategies/[id]/edit/page.test.tsx > EditStrategyPage owner AUM read (Phase 297) > a failed gated read (null) throws and never renders <StrategyForm>
AssertionError: promise resolved "{ container: <div>…(3)</div>, …(53) }" instead of rejecting
 FAIL  |jsdom| src/app/(dashboard)/strategies/[id]/edit/page.test.tsx > EditStrategyPage owner AUM read (Phase 297) > an answer without the owner's id throws and never renders <StrategyForm>
AssertionError: promise resolved "{ container: <div>…(3)</div>, …(53) }" instead of rejecting
RESTORED_b
```

Both restores were `cp` from the byte backup then `cmp` (silent, then the `RESTORED_*` echo). Green tail after restore: `Test Files  4 passed (4)`, `Tests  40 passed (40)`.

Acceptance: `grep -avE '^[[:space:]]*(//|\*|/\*)' 'src/app/(dashboard)/strategies/[id]/edit/page.tsx' | grep -acF 'select("*")'` prints `0`; `grep -aF 'readViewerAum(supabase, ['` prints `  const aumById = await readViewerAum(supabase, [strategy.id]);`.

## Task 2: My Strategies

149 pin 10 run RED first on the new page with the old regex (before the pin was updated):

```
 FAIL  |jsdom| src/__tests__/phase-149-my-strategies-parity.test.ts > NAV-01 — repo-wide: one widening consumer, one ranking implementation, one scoring core > pin 10 — exactly ONE production file widens the shared table to owner-all-statuses: StrategiesSection, the one client host both owner pages mount
AssertionError: expected 'import { createClient } from "@/lib/s…' to match /\.select\(`\*, strategy_analytics \(\…/
      Tests  1 failed | 14 passed (15)
```

Pin 10's regex now names the new select literal, still followed by `.eq("user_id", user.id)` on the same chain; a dated 297 line was added to its comment. Nothing else in that file changed.

The run of the six strategies page suites after the page change was RED in three of them (the new gated read hit their client doubles, whose `rpc` returns a plain promise: `TypeError: supabase.rpc(...).select is not a function`): `page.key-pill.test.tsx` (21 failed), `page.merged.test.tsx` (2 failed), `page.table.test.tsx` (2 failed, its two source/runtime pins on the old select).

**Strategies page test files edited:** `page.table.test.tsx` (pins moved to the new select, reader mocked, four new behaviour cases), `page.merged.test.tsx` and `page.key-pill.test.tsx` (each only gained a `@/lib/dollar-figures` mock answering the listed ids, with the real `mergeListAum` kept). `page.share-affordance.test.tsx`, `page.wizard-draft-banner.test.tsx` and `page.wizard-submitted.test.tsx` stayed green and are untouched.

New behaviour cases in `page.table.test.tsx`: every id answered shows the AUM column and the cell carries the gated figure (not the table row's own `aum`); a failed read (null) drops the column; an answer missing a listed id drops it too; an unreadable list makes no gated read.

### PROOF-01 (neuter, RED, byte restore, GREEN), verbatim

(a) `ownerList` back to the wildcard (`.select(\`*, strategy_analytics (...`):

```
 FAIL  |jsdom| src/__tests__/phase-149-my-strategies-parity.test.ts > NAV-01 — repo-wide: one widening consumer, one ranking implementation, one scoring core > pin 10 — exactly ONE production file widens the shared table to owner-all-statuses: StrategiesSection, the one client host both owner pages mount
 FAIL  |jsdom| src/app/(dashboard)/strategies/page.table.test.tsx > StrategiesPage — the owner list read (source pins, T-170.7-05 and T-170.7-06) > reads the owner's own rows through the explicit ranking allowlist, shaped by the one shaper
 FAIL  |jsdom| src/app/(dashboard)/strategies/page.table.test.tsx > StrategiesPage — the owner list read (source pins, T-170.7-05 and T-170.7-06) > issues the list read with the allowlist, not a wildcard embed, at runtime
      Tests  3 failed | 28 passed (31)
RESTORED_a
```

(b) `showAum={showAum}` hard-coded to `showAum={true}` at the mount:

```
 FAIL  |jsdom| src/app/(dashboard)/strategies/page.table.test.tsx > StrategiesPage — the owner's AUM through the gated read (Phase 297, DOLLAR-01) > a failed gated read (null) drops the AUM column: never a column of dashes
 FAIL  |jsdom| src/app/(dashboard)/strategies/page.table.test.tsx > StrategiesPage — the owner's AUM through the gated read (Phase 297, DOLLAR-01) > an answer that misses a listed id drops the column too (all or nothing)
      Tests  2 failed | 14 passed (16)
RESTORED_b
```

Restores: `cp` from the byte backup, `cmp` clean, both `RESTORED_*` echoes printed.

### Green tail (the plan's verify set plus the other readers of these pages)

`npx vitest run "src/app/(dashboard)/strategies/" src/components/strategy/StrategyTable.default-mounts.test.tsx src/__tests__/api-key-id-owner-read-pin.test.ts src/__tests__/phase-149-my-strategies-parity.test.ts src/components/strategy/StrategyTable.test.tsx`:

```
 Test Files  59 passed (59)
      Tests  1295 passed (1295)
```

`npm run typecheck` exit 0, `npm run lint` exit 0. Nine other suites that read these two pages or the select text (`options-cash-wallet-withhold.census`, `api-key-id-compile-guard`, `check-route-contract`, `strategies-guard-coverage`, `page-titles`, `wizard-draft-query-single-source`, `my-strategies-retired`, `recompute-verdict-census`, `computed-at-reader-census`): `Test Files  9 passed (9)`, `Tests  121 passed (121)`.

Acceptance: `grep -avE '^[[:space:]]*(//|\*|/\*)' 'src/app/(dashboard)/strategies/page.tsx' | grep -acF '.select(\`*, strategy_analytics'` prints `0`; `git diff --quiet -- src/components/strategy/__fixtures__/` exits 0 (the `strategiesOwner` fixture entry is byte-equal; `showAum` defaults to true and `aum` arrives as a row value).

## Deviations from Plan

None that changed behaviour. Two notes on reading the plan literally:

- **Edit page, "use that value everywhere".** The DBACC-04 pin anchors on `const { data: strategy } = await supabase` and the plan says the pin stays unchanged, so the read row keeps the name `strategy` and the merged value is `ownerStrategy`, used for `StrategyForm` (the only consumer of `aum`). Every other use of `strategy` on the page reads id, name, status, source or api_key_id.
- **`.single<Strategy & {...}>()` generic kept.** It still types the row as carrying `aum` although the select no longer names it (the type is a cast, not a check, as the DBACC-04 pin's header says); changing it would move that pin's `CAST_CENSUS`. `ownerStrategy.aum` is always set from the gated read before use.

## Known Stubs

None.

## Threat Flags

None. No endpoint or table was added; the new read goes through the existing SECURITY DEFINER function as the owner's own cookie client. T-297-26 (wildcard on both owner surfaces), T-297-27 (silent NULL write after a failed read) and T-297-28 (column of dashes) are mitigated as the plan states, each with a RED neuter above.

## Notes

- AGENTS.md asks for the Next.js guide before a Next.js change: this plan changed data reads and one prop inside existing async server pages and a client host (a thrown error reaching the existing `error.tsx` boundary); no new Next API was used.
- The `getMyStrategies` pointer was dropped from the page's list-select comment, as the plan directs; plan 09 owns `getMyStrategies` and its pointers.
- No Docker or local stack was used (all gates are vitest); `docker ps` shows 0 quantalyze containers. No PROD or TEST read or write, no push, no change under `supabase/`, `.github/` or `scripts/`, STATE.md and ROADMAP.md untouched.
- No `.planning/WINDOWS.md` entry: no stub, skipped test or unrun verify was left behind.

## Self-Check: PASSED

- FOUND: the eight modified files listed above
- FOUND commits `6cc5ec2e9` and `776ca32ae` as ancestors of HEAD
