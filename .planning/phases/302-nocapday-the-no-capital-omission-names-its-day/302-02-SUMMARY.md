---
phase: 302-nocapday
plan: 02
status: complete
requirements-completed: [PROOF-01]
---

# Phase 302 Plan 02: the UI half (PR-B, #1591, HELD)

A `nonpositive` omission prints 288's no-capital line in Not in AUM, through the existing `allocation.not-in-aum.no-capital` entry, with the stored day. `S3_AWAITING_RULING.omission` is empty. Code commit `6acae871d`, on top of `ship/289-bookaum-ui` at `19320fed3`.

## What changed
- `src/lib/aum-breakdown.ts`: `KeyOmission.day`, for `nonpositive` only.
- `src/lib/queries.ts` `readKeyOmissions`: a null, absent or damaged day reads `null` and the key stays named.
- `NotInAumList.tsx`: the mapping and its case. A `null` day prints the date formatter's "—".

## Open for the founder
What the line says when no day is known. "—" is built, with no new copy. By 302-CONTEXT D-04 limit 1 it is the usual case.

## PROOF-01
Command: `npx vitest run src/lib/queries.test.ts 'src/app/(dashboard)/allocations/components/NotInAumList.test.tsx' src/lib/degrade-warnings.test.tsx src/__tests__/degrade-warning-scan.test.ts src/__tests__/aum-breakdown-literal-pin.test.ts`. Restored with `cp`, `cmp` silent each time.

Red first on the base: `Tests 8 failed | 335 passed (343)`.

| Neuter (edit) | RED line |
|---|---|
| B1 `nonpositive` back to `"awaiting"` | `a nonpositive key_omissions entry prints the same line with its own day (302)`, 3 failed, 340 passed |
| B2 the reader no longer copies `day` | `reads a nonpositive omission's day: an ISO day`, 5 failed, 338 passed |
| B3 `isCalendarDay(e.day) ? e.day : null` to `e.day ?? null` | `reads a nonpositive omission's day: a day not on the calendar`, 2 failed, 341 passed |
| B4 the reader drops an entry with no usable day | `reads a nonpositive omission's day: null: the compose could not prove a day`, 4 failed, 339 passed |
| B5 `omission.day ?? ""` to a stand-in day | `a nonpositive entry whose day is not known prints the line with a dash, never a day`, 1 failed, 342 passed |
| B6 `day` read onto every reason | `reads both lists, sorted by key id, on a ready book`, 2 failed, 341 passed |

GREEN after the last restore: `Tests 343 passed (343)`. `tsc --noEmit` and eslint on the five files are clean.
