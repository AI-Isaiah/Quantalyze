---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
plan: 09
subsystem: allocations-ui
tags: [s2-table, contribution-ytd, one-series, departed-keys, proof-01]
requires: ["293-03", "293-04", "293-05", "293-06"]
provides:
  - "The S2 `Contribution YTD` column, its Total (the sum of every stored contribution) and the departed-keys caption"
affects: [296, 298, 299]
tech-stack:
  added: []
  patterns:
    - "one gate: a dash on the glance's YTD TWR empties the contribution list before anything reads it"
key-files:
  created:
    - "src/app/(dashboard)/allocations/components/AumByStrategyTable.contribution.test.tsx"
  modified:
    - "src/app/(dashboard)/allocations/components/AumByStrategyTable.tsx"
    - "src/app/(dashboard)/allocations/AllocationDashboardV2.tsx"
decisions:
  - "keyContributions is an optional prop defaulting to null, so 289's table test compiles and passes unedited."
  - "The Total contribution is the sum of the stored entries, not the glance figure; their equality is the test's oracle (UI-SPEC over PATTERNS section 17)."
requirements-completed: [PERF-01]
status: complete
commits: 5
plan_head_before: 13a4cc5748170cd8cb09c883ef7f963e58ff9db0
plan_head_after: 4196dea95119b210ec6ce4632544892184b183ae
actuals:
  tokens: 6119
  tasks: 2
  commits: 5
duration: 25min
completed: 2026-12-23
---

# Phase 293 Plan 09: each strategy's contribution to the YTD return, adding up to the glance's YTD TWR

The S2 table prints each key's stored contribution in points between `Return YTD` and `Priced through`. The Total is the whole stored sum, keys without a row included, and a muted caption names what those keys hold.

HELD under P-12 until 155.2 passes.

## Tasks

| Task | What | Commits |
|---|---|---|
| 0 (gate) | `git merge-base --is-ancestor origin/ship/289-bookaum-ui HEAD` exit 0; `git ls-tree HEAD` prints a blob line for `AumByStrategyTable.tsx` | none |
| 1 (tracer) | the column, the Total, the dashboard wiring | `3a2580af9`, `3920c9088` (test), `3c6063860` (feat) |
| 2 | every dash state, the one gate, the departed caption | `d5f0a4abc` (test), `4196dea95` (feat) |

`node scripts/verify-plan-anchors.mjs <plan>`: exit 0, 3 claims, before the first edit and after the last. The table's shape matched the plan's description of 289; no drift.

## Verification

- **Folder run, once:** the whole `allocations` folder with `copy-census`, `degrade-warning-scan`, `aum-source-census` and `display-sign-single-source`: 202 files, 3732 passed, **1 failed**. The failure comes from plan 05, not from this plan (next section). `display-sign-single-source` is not in the plan's verify list; the plan's own command is green within this run.
- `AumByStrategyTable.contribution.test.tsx`: 16 tests. `AumByStrategyTable.test.tsx` (289's): 38 passed, not edited.
- `npx tsc --noEmit -p .`: exit 0 on the final code. `npx eslint` on the changed files: exit 0. The full `npm run lint` was not run (changed files only, per the executor rules).
- Acceptance greps: `Contribution YTD` 3, `No contribution to show for this year yet.` 1, `from keys no longer in your allocation.` 1, `keyContributions=` in the dashboard 1.
- Tracer gate: the Task 1 verify was green (42 tests, 2 files) before Task 2 started.

## Open: one RED test that plan 05 caused

`src/__tests__/display-sign-single-source.test.ts`, `R5: every constant negative tone is pinned with a reason (D-04)`:

`src/app/(dashboard)/allocations/components/GlancePanel.tsx  R5: 1 found, NO pin (add an entry with a reason, or convert the site to display-sign)`

`cdd89aa56` (plan 05) added `const TONE_CLASS = { positive: "text-positive", negative: "text-negative" }` to `GlancePanel.tsx`. The tone it maps already comes from display-sign, so an allowlist entry is the likely fix. Not edited here: it is outside this plan's files and not a consequence of its change. **CI is red until it is fixed.**

## Open: the seeded reflow fixture does not reach the new column

`seedAumBreakdownBook` in `e2e/helpers/seed-test-project.ts` writes no `key_contributions`, so the seeded reflow sweep renders the five-column table. The truth "the six-column table scrolls inside `ResponsiveTable` at 320px" is therefore **not verified by CI**. Adding `key_contributions` for the seeded keys is not enough on its own: the fixture's 30-day curve usually starts after the year's first session, so the glance's YTD TWR is a dash, and the cells print dashes under OI-17. The six columns would still render. The file is outside this plan's list and was not edited.

## TDD Gate Compliance

`check tdd-red-evidence` answered `RED_EVIDENCE_OK` (`target_test_failed`) for both tasks, and the `test(...)` commits precede each `feat(...)`.

- Task 1 target, the tracer: the header row had five columns where six were expected. Reading: the prop was not read yet. Two earlier records were refused or discarded. The first was refused for a multi-line diff in the TAP output. The second was invalid because the implementation was written while that run still waited for the shared lock. The accepted record was taken with both source files put back to their committed versions, then restored from byte copies (`cmp` 0). `3a2580af9` was committed before that and carried a wrong row-order expectation, which `3920c9088` corrects.
- Task 2 target, the empty list: `expected '—' to be '—No contribution to show for this yea…'`. Seven arms failed; the other nine already held after Task 1.

## PROOF-01 records

Byte backup in the session scratchpad, neuter, run, `cp` back, `cmp` exit 0, run again GREEN. No neuter is in a commit.

### N23 - the Total sums only the keys that have a row

- Neuter: `.filter((c) => rows.some((r) => r.apiKeyId === c.apiKeyId))` before the Total's `reduce`.
- First RED: `× a key with no row stays in the Total: the Total contribution is the YTD TWR, not the sum of the rows shown` / `AssertionError: expected '+14.3 pts' to be '+15.5 pts' // Object.is equality` / `Tests  1 failed | 3 passed (4)`
- Restored, cmp 0. GREEN: `Tests  4 passed (4)`.

### N23b - the dashboard does not pass the contributions

- Neuter: the `keyContributions={props.keyContributions ?? null}` line removed from `AllocationDashboardV2.tsx`.
- First RED: `× the dashboard hands the stored contributions to the table, and their sum is the glance's own YTD TWR` / `AssertionError: expected 'Strategy | Capital | Share of AUM | R…' to be 'Strategy | Capital | Share of AUM | R…' // Object.is equality` / `Tests  1 failed | 3 passed (4)`
- Restored, cmp 0. GREEN: `Tests  4 passed (4)`.

### N24 - an absent list rendered as an empty column

- Neuter: `const hasContributionColumn = true;`.
- First RED: `× a payload without the field keeps the five-column table on the dashboard`, then `× no stored list: the shipped five columns, no contribution cell and no caption (OI-9)` / `AssertionError: expected 'Strategy | Capital | Share of AUM | R…' to be 'Strategy | Capital | Share of AUM | R…' // Object.is equality` / `Tests  2 failed | 14 passed (16)`
- Restored, cmp 0. GREEN: `Tests  16 passed (16)`.

### N25 - the one gate removed

- Neuter: `totalYtdTwr === null ? [] : (keyContributions ?? [])` becomes `keyContributions ?? []`.
- First RED: `× one gate: while the glance's YTD TWR is a dash no contribution prints, though values are stored (OI-17)` / `AssertionError: expected '+10.3 pts' to be '—No contribution to show for this yea…' // Object.is equality` / `Tests  1 failed | 15 passed (16)`
- Restored, cmp 0. GREEN: `Tests  16 passed (16)`.

### N25b (extra) - an absent entry read as zero

- Neuter: `contributionById.get(r.apiKeyId) ?? null` becomes `?? 0`. It covers the plan's prohibition.
- First RED: `× a stored but empty list: every contribution is a dash with its reason, the Total included, never 0.0 pts` / `AssertionError: expected '0.0 pts' to be '—No contribution to show for this yea…' // Object.is equality` / `Tests  4 failed | 12 passed (16)`
- Restored, cmp 0. GREEN: `Tests  16 passed (16)`.

## PROOF-01 records for the review fixes (run 2026-12-23 at `232a5b486`)

Each neuter: byte backup, edit, run, `cp` back, `cmp`, run again.

### N26 - the S2 Total prints last year's figure under a new year (`9848988ed`)

- Neuter in `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx`: `glanceFigures.seriesEndDay?.slice(0, 4) === aum.asOfDay.slice(0, 4)` becomes `true`.
- Command: `npx vitest run --maxWorkers=2 'src/app/(dashboard)/allocations/components/AumByStrategyTable.contribution.test.tsx'`
- First RED: `× a curve that enters a new year before its first return prints no year in the Total: last year's figure would sit under this year's day` / `AssertionError: expected '+15.5%' to be '—No return to show for this year yet.' // Object.is equality` / `Tests 1 failed | 16 passed (17)`
- Restored, cmp 0. GREEN: `Tests 17 passed (17)`.

## Tests whose expectation changed

None in an existing file.

## Deviations from Plan

1. `keyContributions` is optional (`= null`), where the plan wrote it as required. A required prop would not type-check in 289's table test, which the plan says must pass unedited. N23b covers the case the optional prop would hide.
2. `npm ci` was not run (Task 0 amendment). Commits are on `phase-293-bookperf` directly (isolation `none`). `STATE.md`, `ROADMAP.md` and `WINDOWS.md` are untouched.

## Founder-facing copy

- `Contribution YTD` (column header, from the approved 288 spec) and figures such as `+10.3 pts`.
- `No contribution to show for this year yet.` (screen readers only): new, founder to confirm (OI-8).
- `Includes +0.4 pts from keys no longer in your allocation.`: new, founder to confirm. The alternative is `Includes +0.4 pts from keys not in AUM.`

The copy census passes.

## Known Stubs

None.

## Threat Flags

None. T-293-21 is covered by N23, N24, N25 and N25b.

## Flagged assumptions

- OI-9: a payload stored before the 293 compose keeps the five-column table until its next compose.
- OI-10: no rounding caption for points, so printed rows can miss the printed Total by up to 0.05 pts each.
- OI-12: the one-strategy equality with the key's own Return YTD is checked on a fixture only.
- OI-17: a new allocation sees no contributions until its first full calendar year.
- No browser check was made. The caption's wrap at 320px stays a manual item.

## Self-Check: PASSED

- The three code files are present; `3a2580af9`, `3920c9088`, `3c6063860`, `d5f0a4abc`, `4196dea95` are ancestors of HEAD.
