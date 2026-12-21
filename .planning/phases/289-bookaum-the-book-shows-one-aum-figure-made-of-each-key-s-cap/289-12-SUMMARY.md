---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 12
subsystem: My allocation Overview / glossary (UI PR, HELD under P-12)
tags: [aum, glossary, term-context, dead-code, d1-shorten, d2-dash, d3-positions, proof-01]
requires: [289-05, 289-09, 289-10, 289-08]
provides:
  - "TermContext 'allocation' and the aum allocation context (the founder's text, verbatim)"
  - "the S1 eyebrow as Term k=aum context=allocation"
affects: [289-13]
tech-stack:
  added: []
  patterns: [context-scoped glossary definition, byte-backup neuter proof]
key-files:
  modified:
    - src/lib/glossary.ts
    - src/lib/glossary.test.ts
    - src/app/(dashboard)/allocations/components/GlancePanel.tsx
    - src/app/(dashboard)/allocations/components/GlancePanel.test.tsx
    - src/app/(dashboard)/allocations/lib/book-figures.ts
    - src/app/(dashboard)/allocations/lib/book-figures.test.ts
    - src/__tests__/aum-source-census.test.ts
key-decisions:
  - "d1-shorten with the founder's exact text; the 200-character / two-sentence rule is untouched and holds for it (165 characters, 2 sentences)"
  - "d2-dash and d3-positions are the shipped interims: no behaviour changed"
  - "bookEquityUsd deleted; the aum-source-census definer arm re-pointed at holdingEquityContribution, with bookEquityUsd kept as a forbidden name"
requirements-completed: [BAUM-01, EXPO-02, PROOF-01]
status: complete
commits: 2
plan_head_before: 1fac820a6fad15a83e490b8aa24e83a0707c9512
plan_head_after: a53c5c920b0a557254c25fe0654ef01e25a2ba7b
actuals:
  tokens: 3700   # chars/4 over the realized code diff (14,677 chars incl. headers), plan_head_before..plan_head_after
  tasks: 3
  commits: 2
completed: 2026-12-21
---

# Phase 289 Plan 12: the three Overview rulings applied and bookEquityUsd deleted Summary

The glance's AUM eyebrow is now a `Term` whose tooltip is the founder's allocation wording, the Strategies cell and the Positions caption keep their shipped behaviour as ruled, and the holdings-sum helper `bookEquityUsd` no longer exists. The UI PR is HELD under P-12: nothing here is pushed, opened or merged.

## Founder rulings (verbatim)

Answer recorded 2026-12-21 via AskUserQuestion, relayed by the coordinator; the founder's reply was "Yes, all as drafted (Recommended)". Task 1 is resolved by it (a `blocking-human` checkpoint, answered, not auto-selected):

- **d1-shorten**, with the exact text: "The capital in your allocation's accounts: each counts its balance plus open profit and loss once. A derivative's notional is exposure, not capital, and never counts."
- **d2-dash**
- **d3-positions**

## What changed

**Task 1 (decision):** resolved as above. No code.

**Task 2 (d1, d2):**
- `src/lib/glossary.ts`: `TermContext` gains `"allocation"`; `GLOSSARY.aum.contexts` gains `allocation: AUM_ALLOCATION` carrying the d1 text byte-for-byte (straight apostrophes). The discovery text and the generic fallback are untouched; no other key gained a context. The text is 165 characters and 2 sentences, so U-05 holds and no exemption was needed.
- `GlancePanel.tsx`: the S1 eyebrow `AUM` is `<Term k="aum" context="allocation" />` (same paragraph, same classes; the Term adds only its dotted underline and focus bubble).
- d2-dash: the Strategies cell keeps the colourless dash; the shipped arms (`a dash with no tone when ...`, the empty-terminals arm) stay and pass. No gate changed for d2.

**Task 3 (d3, dead code):**
- d3-positions: `HoldingsTabPanel.tsx` and the positions-header arm are untouched; the caption stays under the Positions header. No gate changed for d3.
- `book-figures.ts`: `bookEquityUsd` and the `holdingEquityContribution` import deleted; the module doc and the two caption/count docs corrected to name their real readers (the glance prints no holdings sum; the Positions header prints the caption). `holdingEquityContribution` (`src/lib/holding-equity.ts`) and every consumer untouched.
- `book-figures.test.ts`: the `bookEquityUsd (C5)` arms removed; a new `unreportedDerivativeCount` describe keeps the count arms (derivative rows with no reported P&L counted, spot never, a reported zero not counted).
- `src/__tests__/aum-source-census.test.ts`: see Deviations.

Consumer census at HEAD (`grep -rln bookEquityUsd src` before the delete): `book-figures.ts`, `book-figures.test.ts`, `src/__tests__/aum-source-census.test.ts`. No other file. After: the same three, the first two only in comments/doc, the census as a forbidden name.

## PROOF-01 records

Backups in `/private/tmp/claude-501/s/545128050954/scratchpad/289-12/` (`glossary.ts.bak`, `GlancePanel.tsx.bak`, `book-figures.ts.bak`, `aum-source-census.test.ts.bak`); each neuter restored with `cp` and verified with `cmp` (silent success, printed `CMP*-OK`).

First RED (tests written before the source change, source at HEAD `1fac820a6`): `npx vitest run src/lib/glossary.test.ts "src/app/(dashboard)/allocations/components/GlancePanel.test.tsx"` -> `Test Files  2 failed (2)` / `Tests  3 failed | 58 passed (61)`: the allocation-context arm, the only-aum-carries arm (`expected [] to deeply equal [ 'aum' ]` shown as `- "aum" / + []`), and the glance arm (`AssertionError: expected undefined to be 'AUM'`, the eyebrow was no Term).

GREEN after the change: `Test Files  2 passed (2)` / `Tests  61 passed (61)`.

Neuters, each RED with the named arm, then restored, `cmp` clean, GREEN:

1. Glance arm (drop the `context` prop: `<Term k="aum" />`):
   ```
   × the AUM eyebrow is a Term on the aum key whose tooltip is the allocation context, not the discovery text (289-12 d1-shorten)
   AssertionError: expected 'Assets under management as the manage…' to be 'The capital in your allocation\'s acc…'
   Tests  1 failed | 43 passed (44)
   CMP1-OK
   ```
2. Only-aum-carries arm (widen: `track` also gets an `allocation` context):
   ```
   FAIL src/lib/glossary.test.ts > glossary registry invariants > only aum carries the allocation context (a ruling on one key is not a registry-wide pattern)
   AssertionError: expected [ 'track', 'aum' ] to deeply equal [ 'aum' ]
   Tests  1 failed | 16 passed (17)
   CMP2-OK
   ```
3. Founder-text arm (remove the allocation context from `aum`):
   ```
   FAIL src/lib/glossary.test.ts > ... > aum has the allocation context for the My allocation glance, in the founder's words (289-12 d1-shorten)
   AssertionError: expected 'Assets under management as the manage…' to be 'The capital in your allocation\'s acc…'
   FAIL src/lib/glossary.test.ts > ... > only aum carries the allocation context ...
   AssertionError: expected [] to deeply equal [ 'aum' ]
   Tests  2 failed | 15 passed (17)
   CMP3-OK
   ```
4. Census non-vacuity arm (neuter `count()` to `return 0`):
   ```
   FAIL src/__tests__/aum-source-census.test.ts > 289 EXPO-02: no AUM source reads the holdings sum > is not vacuous: the matcher sees the definer, and sees a use that a comment does not hide
   AssertionError: expected 0 to be greater than 0
   Tests  1 failed | 4 passed (5)
   CMP1-OK
   ```
5. `unreportedDerivativeCount` arms (invert `!holdingEquityIsReported(h)`):
   ```
   FAIL src/app/(dashboard)/allocations/lib/book-figures.test.ts > unreportedDerivativeCount > counts the derivative rows with no reported P&L, never a spot row
   AssertionError: expected 1 to be 2 // Object.is equality
   FAIL ... > unreportedDerivativeCount > a reported zero is reported: it is not counted
   AssertionError: expected 1 to be +0 // Object.is equality
   Tests  2 failed | 10 passed (12)
   CMP2-OK
   ```
   GREEN after restore: `Test Files  2 passed (2)` / `Tests  17 passed (17)` (this file with the census).

d2-dash and d3-positions: no gate changed, so no PROOF-01 record for them. The deletion of `bookEquityUsd` is proven by `npm run typecheck` (exit 0, no importer left) and `grep -a -c 'export function bookEquityUsd'` = 0.

## Verification

- `npx vitest run src/lib/glossary.test.ts 'src/app/(dashboard)/allocations/components' scripts/copy-census/scan.test.ts src/__tests__/copy-census.test.ts` -> `Test Files  70 passed (70)` / `Tests  1867 passed (1867)`.
- `npx vitest run 'src/app/(dashboard)/allocations' src/__tests__/aum-source-census.test.ts src/__tests__/copy-census.test.ts src/lib/glossary.test.ts src/__tests__/display-sign-single-source.test.ts scripts/copy-census/scan.test.ts --testTimeout=90000` -> `Test Files  200 passed (200)` / `Tests  3742 passed (3742)`.
- `npm run typecheck` exit 0; `npm run lint` exit 0.
- Tasks 2 and 3 were each committed separately (2 commits); the UI PR is not pushed or merged.

## Deviations from Plan

**1. [Rule 3 - Blocking] aum-source-census definer arm re-pointed**
- **Found during:** Task 3.
- **Issue:** `src/__tests__/aum-source-census.test.ts` (289-05) read `book-figures.ts` as its "definer" and required the anchor `export function bookEquityUsd` plus a positive count of the name in the comment-stripped source. Deleting the helper, as the plan requires, makes that arm fail by construction. The plan describes the census as only "spelling the name it counts", but its non-vacuity arm also depended on the definition.
- **Fix:** `DEFINER` now points at `src/lib/holding-equity.ts` with anchor `export function holdingEquityContribution`; the positive count is on that name. `bookEquityUsd` stays in `FORBIDDEN` (so a re-added copy in an AUM source fails) and its two synthetic comment/alias arms are unchanged. This file is outside `files_modified`; no change to what the census forbids.
- **Files modified:** `src/__tests__/aum-source-census.test.ts`. **Commit:** a53c5c920.

**2. [Premise drift, not blocking] Consumer census listed three files, not four.** `HoldingsTabPanel.positions-header.test.tsx` no longer names the helper (289-10 already rewrote that comment). The plan's stop condition is a file OTHER than the four; none appeared, so the deletion proceeded. Nothing to rewrite in that test.

**3. d1 needed no rule exemption** (the founder's text is 165 characters and two sentences), so the `aum (allocation)` exemption arm of d1-exempt was not built.

Scope not touched: STATE.md and ROADMAP.md (phase agent), `HoldingsTabPanel.tsx`.

## Known Stubs

None added. No new empty values, placeholders or unwired data.

## Threat Flags

None. Copy and dead-code removal on server-rendered components; no new endpoint, auth path or schema.

## Self-Check: PASSED

- FOUND: `src/lib/glossary.ts` (`"allocation"` count >= 1), `book-figures.ts` (0 `export function bookEquityUsd`).
- FOUND commits: 0132b55b8 (Task 2), a53c5c920 (Task 3), both ancestors of HEAD.
