---
phase: 297-dollarread
plan: 08
subsystem: signed-in dollar-figure readers (PR-2, part 3: the owner's wizard draft)
tags: [dollar-figures, wizard, draft, live-probe, fail-loud]
requires:
  - phase: 297-06
    provides: "src/lib/dollar-figures.ts readViewerAum, and the live probe's seed and arms (a) to (d)"
provides:
  - "WIZARD_DRAFT_COLUMNS without aum; readLatestWizardDraft merges the owner's figure through readViewerAum inside the one single-sourced read"
  - "a failed or partial gated read inside readLatestWizardDraft throws (the page degrades to no draft, the wizard-draft route answers 500)"
  - "the draft GET route (/api/strategies/draft/[id]) selects without aum, merges the gated figure, answers 500 draft_lookup_failed when the gated read fails"
  - "live probe arm (e): the owner's latest wizard draft comes back with its seeded aum through the real PostgREST rpc under a PR-3-shaped grant"
affects: [297-09, 297-11, 297-13]
tech-stack:
  added: []
  patterns: ["a draft is never offered with an AUM field the read did not fill", "a missing entry for the owner's own id is a failure, never a refusal"]
key-files:
  created: []
  modified:
    - src/lib/wizard/draft-query.ts
    - src/lib/wizard/draft-query.test.ts
    - src/lib/authenticated-dollar-live-probe.test.ts
    - src/app/api/strategies/draft/[id]/route.ts
    - src/app/api/strategies/draft/[id]/route.test.ts
    - src/app/api/strategies/wizard-draft/route.test.ts
    - src/app/(dashboard)/strategies/new/wizard/page.test.tsx
key-decisions:
  - "A failed or partial gated read throws inside readLatestWizardDraft rather than returning a draft with aum null: finalize would write NULL over the stored figure"
  - "The wizard-draft route test keeps the REAL readLatestWizardDraft and real readViewerAum; its client double gained an rpc that models the gated function, with a different figure planted on the row so the test fails if the row's figure wins"
status: complete
completed: 2026-12-20
commits: 2
plan_head_before: b94e6e302f2cd24a09441d7bf10186c5aae90e78
plan_head_after: eb5ead5172859971f39326529a1314a9c9db4c7d
actuals:
  tokens: 7500
  tasks: 2
  commits: 2
---

# Phase 297 Plan 08: the owner's wizard draft keeps its AUM through the gated read Summary

**Both owner draft readers (the single-sourced wizard draft read and the draft GET route) no longer name `aum`; each serves the owner's figure through `read_strategy_dollar_figures` and fails loud when that read does not answer, so a PR-3 grant narrowing cannot cost the owner their draft or turn a failed read into a NULL AUM.**

## Commits

- `26bed8062` Task 1 (tracer): `draft-query.ts`, its unit pins, live probe arm (e), and the wizard-draft route test's client double
- `eb5ead517` Task 2: the draft GET route and its tests, plus the wizard page's thrown-read pin

## Task 1: the tracer on the local stack

Lane boot printed `replayed 20261220120000_read_strategy_dollar_figures.sql (ledger row written)` and `replay complete: 1 migration(s) applied on top of the dump`.

The scratch PR-3-shaped grant (a scratch SQL file in the session scratchpad, never in the repo: for `authenticated` on `public.strategies` and `public.strategy_analytics`, capture the columns it can SELECT, REVOKE table-level SELECT, GRANT SELECT back on those columns minus `aum`, `trade_metrics`, `volume_metrics`, `exposure_metrics`). Bite reading, before any code change:

```
 bite_strategies | bite_analytics
 t|t
```

(`has_table_privilege('authenticated','public.strategies','SELECT') = false AND has_column_privilege(... 'name') AND NOT has_column_privilege(... 'aum')` and the analytics equivalent on `trade_metrics` / `cagr`.)

Arm (e) RED on today's code under that grant (`WIZARD_DRAFT_COLUMNS` still named `aum`); arms (a) to (d) stayed green:

```
 ✓ (a) ... (b) ... (c) ... (d) ...
 × (e) the owner's latest wizard draft comes back from readLatestWizardDraft with its seeded aum and a non-null kind 11ms
AssertionError: the draft read must not be refused: expected { code: '42501', details: null, …(2) } to be null
  "hint": "Grant the required privileges to the current role with: GRANT SELECT ON public.strategies TO authenticated;",
  "message": "permission denied for table strategies",
 Test Files  1 failed (1)
      Tests  1 failed | 5 passed (6)
```

GREEN after the change, same grant still in force (the verify command re-checked it first), every arm by name:

```
 ✓ (a) an approved allocator's readViewerAum holds the published id with its aum and neither the draft nor an unknown id
 ✓ (b) a plain verified manager who is neither owner nor allocator gets an empty Map, not null
 ✓ (c) the Discovery read path as the allocator shows AUM with the seeded figure
 ✓ (d) the same path as the plain manager shows no AUM column and no row carries an own aum key
 ✓ (e) the owner's latest wizard draft comes back from readLatestWizardDraft with its seeded aum and a non-null kind
 ✓ advertises the live-DB skip reason
 Test Files  1 passed (1)
      Tests  6 passed (6)
```

The seed adds an owner wizard draft (`source` wizard, `status` draft, `aum` 3_141_592) with an `api_key_id` from the audited `insert_api_key` writer (`createTestApiKey`), so its branch is decidable without a membership probe; the key and the draft are removed in `afterAll`.

Unit verify: `src/lib/wizard/draft-query.test.ts` + `src/__tests__/wizard-draft-query-single-source.test.ts`: `Test Files  2 passed (2)`, `Tests  31 passed (31)` (the single-source pin still holds: no second copy of the draft query).

Non-vacuity of the throw (byte backup `cp`, restored `cmp`): with the guard turned into `if (false)`, `Tests  2 failed | 23 passed (25)` (`a FAILED gated read (null) throws and offers no draft` and `a PARTIAL gated read (no entry for the draft) throws the same way`); `RESTORED`, 25 passed.

Teardown: `down` printed `Stopped supabase local development setup.` / `down complete`; `--assert-teardown` printed `surviving quantalyze containers -> 0`.

Acceptance: `grep -a 'const WIZARD_DRAFT_COLUMNS' -A1 src/lib/wizard/draft-query.ts | grep -ac 'aum'` prints `0` (was 1).

## Task 2: the GET route, and the two callers' postures

Tests written first and seen RED against the old route (4 failures: the select case, the null-figure case, the failed-read 500, the partial-read 500), then green. Final set: draft route, wizard-draft route, wizard page, draft-query: `Test Files  4 passed (4)`, `Tests  61 passed (61)`; `npm run typecheck` exit 0; `npm run lint` exit 0.

Neuters, each from a byte backup restored with `cp` and `cmp`:

(a) `aum` put back in the GET select:
```
 × GET selects no aum column and serves the owner's figure through the gated read
AssertionError: expected [ 'id', 'user_id', 'source', …(13) ] to not include 'aum'
 Tests  1 failed | 16 passed (17)
```
`RESTORED_a`.

(b) the handler answering 200 with `aum: null` on a failed gated read:
```
 × a null (failed) gated read answers 500 draft_lookup_failed with no-store and no draft body
AssertionError: expected 200 to be 500 // Object.is equality
 × an answer without the draft's id answers 500 draft_lookup_failed too (the owner arm answers every status)
```
`RESTORED_b`.

(c) beyond the plan, the wizard page rethrowing instead of degrading:
```
 × DEGRADES to start-fresh when the read THROWS (the 297 gated aum read is unknowable) ...
Error: wizard draft figures are unknowable: the gated dollar-figure read did not answer for the draft
 Tests  1 failed | 6 passed (7)
```
`RESTORED_c`.

Throw cases cited rather than duplicated: `src/app/api/strategies/wizard-draft/route.test.ts` already held `an unexpected throw → 500 { code: UNKNOWN } with the correlation id logged` and `an UNKNOWABLE membership count fails CLOSED → 500`; the new gated-read throw is the same class and takes that path. I still added a route case driving the REAL helper with a failing gated rpc (500 `UNKNOWN`, no draft id, no raw message in the body), because the existing ones mock the draft read, not the gated one. The wizard page test covered a RETURNED select error but no THROWN read, so one case was added there (the page degrades to no draft).

Acceptance: `grep -a '\.select(' -A2 'src/app/api/strategies/draft/[id]/route.ts' | grep -acE '[ ,"]aum[,"]'` prints `0` (was 1).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The wizard-draft route test moved into the Task 1 commit**
- **Found during:** Task 1 (a wider vitest run after the `draft-query.ts` change)
- **Issue:** that suite drives the REAL `readLatestWizardDraft` against a client double with no `rpc`, so three happy-path and cache cases failed (`supabase.rpc is not a function`, caught by `readViewerAum`, then the new throw, then 500). The plan lists the file under Task 2, but committing Task 1 with a red suite would have left a broken commit.
- **Fix:** the double now models the gated function; the planted row figure is `999_999` and the gated answer is `1000`, so the field-by-field test fails if the row's figure ever wins. Added the gated-figure case and the failed-gated-read 500 case.
- **Files modified:** src/app/api/strategies/wizard-draft/route.test.ts
- **Commit:** 26bed8062

### Out of scope, not fixed

`src/__tests__/baseline-content-drift-allowlist.test.ts` (`[WR-C] ... COMPARED_FLOOR equals what the REAL corpus compares`) fails on this branch: `the real corpus now compares 155 function(s) but COMPARED_FLOOR is pinned at 154`. This plan touched nothing under `supabase/`, `scripts/` or `.github/`; the extra function is PR-1's `read_strategy_dollar_figures`. Recorded in `deferred-items.md` in the phase directory for the owner of PR-1's baseline bookkeeping. Every other file in `src/__tests__` passed (`1 failed | 210 passed | 18 skipped` files).

## Known Stubs

None. No placeholder or empty-value data path was introduced; the only fallback is `?? null` on a Map entry that `has()` has already confirmed.

## Threat Flags

None. No endpoint, table or schema was added. T-297-29 (both selects drop `aum`, live arm green under a PR-3-shaped grant), T-297-30 (failed or partial gated read throws in the helper and answers 500 on the GET), T-297-31 (the merge lives inside the single-sourced read, single-source pin green) are mitigated as the plan states.

## Notes for later plans

- `InitialDraft` is unchanged (`aum: number | null`); `WizardClient`, `ContributionWizardOverlay` and `finalize-wizard` needed no edit. `finalize-wizard` and `create-with-key` were not touched by this plan.
- AGENTS.md asks for the Next.js guide before a Next.js code change: this plan changed one data read inside an existing route handler, no new Next API, so no guide applied.
- No `.planning/WINDOWS.md` entry: no stub, skipped test or unrun verify was left behind.
- No PROD or TEST read or write, no push, no change under `supabase/` or `.github/` or `scripts/`, STATE.md and ROADMAP.md untouched; the scratch grant file lived in the session scratchpad and the lane (and the grant) is gone.

## Self-Check: PASSED

- FOUND commits `26bed8062` and `eb5ead517` as ancestors of HEAD
- FOUND the seven modified files above on disk; `.planning/.../297-PR1-REVIEW.md` untouched
- Docker lane torn down (`--assert-teardown`: 0 surviving containers)
