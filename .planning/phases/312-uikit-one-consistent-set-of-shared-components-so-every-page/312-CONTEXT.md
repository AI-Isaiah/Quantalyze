# Phase 312: UIKIT - Context

**Gathered:** 2026-12-23
**Status:** In execution
**Source:** the three frontend audits of 2026-12-23 and the coordinator's split. Every claim was re-read in the code at `5c1409a2d` before it was accepted.

<domain>
## Phase Boundary

In: the shared parts under `src/components/ui`, `layout` and `error`, `globals.css`, the design tokens, the palettes in `src/lib`, every `error.tsx`, and the colour, focus and contrast sweep over files no held PR edits.
Out: page layouts (315), the factsheet (313), public pages (314), any figure's value.
</domain>

<decisions>
## Implementation Decisions

- **D-01 Table header.** StrategyTable's header wins. The app audit calls it sentence case; it is `text-micro font-mono uppercase tracking-[0.14em]`, which is also DESIGN.md's data-label voice.
- **D-02 Badge.** The DESIGN.md form wins: 4px, caps, 11px. Caps are CSS, so the text stays sentence case for a reader.
- **D-03 Drawer and Modal are native `<dialog>`.** `showModal()` gives the focus trap, the inert page, Esc and the focus return that eight hand-made overlays each rebuilt or missed. Drawer is for work, Modal for confirmations.
- **D-04 One focus ring:** solid accent, 2px, with a 2px gap so it shows around an accent fill; inset where an ancestor clips. A base-layer outline covers controls with no style of their own.
- **D-05 Lint oracle.** The rule compiles the class with Tailwind on `globals.css`, so it keeps no list that could drift. Only names that draw nothing fail. A stock Tailwind colour does draw; those are replaced in plan 02.
- **D-06 Error pages.** The (auth) boundary's test pinned "errors bubble to the root boundary". React boundaries stop the error, so seven boundaries reported nothing. The test is replaced, not extended.
- **D-07 Input radius is 6px.** DESIGN.md said 4 in one place and 6 in another; buttons beside the fields are 6.
- **D-08 Chart palette.** Eight colours found by search against the colour-blind and normal-vision floors, keeping clear of red, amber and green. The first four are distinct in every pair, because Compare shows up to four.
- **D-09 Held files.** Seven files carry an undefined class and are edited by PRs held until 155.2. They are exempt from the lint by name until the stacked follow-up.
</decisions>

<canonical_refs>
- `DESIGN.md`, `src/app/globals.css`, `tools/eslint-plugin-quantalyze/`
</canonical_refs>
