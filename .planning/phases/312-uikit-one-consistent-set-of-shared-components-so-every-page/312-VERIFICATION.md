---
phase: 312-uikit-one-consistent-set-of-shared-components-so-every-page
verified: 2026-12-23T08:33:32Z
status: gaps_found
score: 3/8 must-haves verified
verified_at_sha: 99dd6e593013a86062162ee9fb883fdc68a02371
drift_subjects:
  - DESIGN.md
  - eslint.config.mjs
  - tools/eslint-plugin-quantalyze/rules/no-undefined-design-token.mjs
  - src/app/globals.css
  - src/app/fonts.ts
  - src/lib/utils.ts
  - src/lib/design-tokens/focus.ts
  - src/lib/design-tokens/tone.ts
  - src/components/ui/Button.tsx
  - src/components/ui/Badge.tsx
  - src/components/ui/DataPanel.tsx
  - src/components/ui/Eyebrow.tsx
  - src/components/ui/Table.tsx
  - src/components/ui/Drawer.tsx
  - src/components/ui/Modal.tsx
  - src/components/ui/useDialog.ts
  - src/components/ui/CloseButton.tsx
  - src/components/error/RouteError.tsx
  - src/components/error/StatusPage.tsx
  - src/components/layout/Sidebar.tsx
  - src/components/layout/MobileNav.tsx
  - src/components/layout/MobileSidebarDrawer.tsx
  - src/components/strategy/CompareEquityOverlay.tsx
  - src/components/strategy/StrategyGrid.tsx
  - src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx
  - src/app/(dashboard)/allocations/components/ScenarioCommitDrawer.tsx
  - src/app/factsheet/[id]/error.tsx
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "SC1: one component draws the full-page error, and DESIGN.md describes what the parts draw"
    status: partial
    reason: "All eight parts exist and are described. Two exceptions: the factsheet's error and not-found pages still draw their own page, button and link, and DESIGN.md says an error page states what is safe, which decision D-10 forbids."
    artifacts:
      - path: "src/app/factsheet/[id]/error.tsx"
        issue: "hand-made page, does not use RouteError"
      - path: "src/app/factsheet/[id]/not-found.tsx"
        issue: "hand-made page, does not use StatusPage"
      - path: "DESIGN.md"
        issue: "Full-page states: 'what happened and what is safe'; the prop comment in StatusPage.tsx repeats it"
    missing:
      - "Delete 'and what is safe' in DESIGN.md and in the StatusPage.tsx comment"
      - "Move both factsheet pages to the shared parts once PR #1608 has landed (same work as the SC5 gap)"
  - truth: "SC2: the only files exempt from the lint are those a held PR edits"
    status: partial
    reason: "The rule works. Three of the 14 exempt files are in no open PR: compute-jobs/page.tsx and TailRisk.tsx are changed only on Phase 315 branches without a PR, PercentileRankBadge.tsx on no Phase 313, 314 or 315 branch. The comment in eslint.config.mjs says each one is edited by an open PR."
    artifacts:
      - path: "eslint.config.mjs"
        issue: "three exemptions have no PR that ends them"
      - path: "src/components/strategy/PercentileRankBadge.tsx"
        issue: "stock emerald and amber classes, two lines"
    missing:
      - "Use TONE_CHIP in PercentileRankBadge.tsx and drop its exemption; do the same for the other two files, or accept them by override until their Phase 315 PRs"
  - truth: "SC3: every focus ring, chip and small text the phase owns meets WCAG AA, asserted by tests that read the shipped classes"
    status: partial
    reason: "The shared ring (6.37:1) and the tone chips on white (4.54:1 or more) pass. One ring at 2.29:1 and one chip at 4.27:1 remain, no gate sees either, and the held branch fixes neither."
    artifacts:
      - path: "src/app/(dashboard)/allocations/components/ScenarioCommitDrawer.tsx"
        issue: "line 891: focus:ring-negative/50, 2.29:1 on white. The phase changed the accent rings in this file and left this one"
      - path: "src/components/strategy/StrategyGrid.tsx"
        issue: "line 168: 'Example' chip, text-badge-other on bg-badge-other/10, 4.27:1 at micro size"
      - path: "tools/eslint-plugin-quantalyze/rules/no-undefined-design-token.mjs"
        issue: "WEAK_RING matches the accent only"
    missing:
      - "focus:ring-negative at full opacity in ScenarioCommitDrawer.tsx"
      - "text-text-secondary on the Example chip, and StrategyGrid.tsx in the SOURCES of tests/a11y/badge-contrast.test.ts"
      - "Widen WEAK_RING to any colour at reduced opacity (ScenarioComposer.tsx has a ring-warning/50 that the held PR then has to fix too)"
  - truth: "SC5: every error page names what failed, claims nothing about saved data, and reports to Sentry"
    status: partial
    reason: "Ten of eleven boundaries meet all three parts. The factsheet's names the failure and reports, but says 'The strategy still exists', a claim about stored data. PR #1608 and the Phase 313 branches keep the sentence, and no Phase 313 criterion covers it."
    artifacts:
      - path: "src/app/factsheet/[id]/error.tsx"
        issue: "'The strategy still exists; this is a rendering failure on our side.'"
    missing:
      - "Render RouteError in this file (area 'factsheet'), or remove the sentence in PR #1608"
  - truth: "SC8 (PROOF-01): every gate goes RED with its named arm first, is restored from a byte backup (cp, cmp) and goes GREEN"
    status: partial
    reason: "Not proven from the record. The SUMMARYs name 15 neuters and say they went red; they give no command, no red or green line, no arm order and no cmp result. The code supports the claim but cannot prove the procedure."
    artifacts:
      - path: ".planning/phases/312-uikit-one-consistent-set-of-shared-components-so-every-page"
        issue: "the plan 01 to 04 SUMMARYs lack the neuter record"
    missing:
      - "Per neuter, in the SUMMARY: the edit, the command, the first red line, the cmp result, the green line"
human_verification:
  - test: "Any page, any role, keyboard, 1440 px and 390 px: Tab through filled, secondary and ghost buttons, inputs, sidebar links and a Mandate slider"
    expected: "One solid green ring everywhere, with a visible gap on filled buttons, never clipped"
    why_human: "Clipping and the gap depend on real layout"
  - test: "Discovery table, allocator, 1440 px and 390 px: open Filters, then Customize. Tab round, press Esc, click the backdrop, use Close"
    expected: "Focus stays inside and returns to the opener; the page behind does not scroll; full width at 390 px; the footer stays visible"
    why_human: "The browser supplies the trap, Esc and the scroll lock; the test DOM does not"
  - test: "Portfolio impact and Replacement panels, allocator, 1440 px and 390 px, including the request dialog inside the Replacement panel"
    expected: "Closing the inner dialog leaves the panel open and returns focus to it"
    why_human: "Nested top-layer behaviour"
  - test: "/admin/match/<allocator>, admin, 1440 px: Send intro and Preferences. While a request is in flight press Esc twice. With a panel open press a shortcut letter"
    expected: "The busy panel stays open and shows any failure; no decision is recorded behind it"
    why_human: "The second Esc is browser behaviour"
  - test: "/compare with four strategies, allocator, 1440 px and 390 px; My allocation, Allocation over time, 1440 px"
    expected: "Four lines told apart at once, legend and lines agree, no line reads as loss or warning, and the chart looks composed"
    why_human: "Legibility and beauty; the first line, the brand green, sits close to the gain green by design"
  - test: "Sidebar at 1440 px as allocator, manager, both and admin; bottom bar at 390 px as allocator on Overview, ?tab=scenario and ?tab=risk"
    expected: "One entry marked; Scenario on its tab, My allocation on the other two; the longer admin list scrolls and stays tidy"
    why_human: "The risk tab depends on a client-side address rewrite, and the longer list needs an eye"
  - test: "Error pages at 390 px and 1440 px: signed out (/login, /browse, root), manager (/strategies, wizard), allocator (/allocations, /compare), admin (/admin). Force one failure each, plus one in the root layout and one unknown address"
    expected: "Left aligned, brand fonts, right title, the escape link opens; one Sentry event per failure"
    why_human: "Fonts in global-error and delivery to Sentry need a real build"
  - test: "/strategies, manager, and Browse table and grid, signed out, at 390, 768 and 1440 px: badges, header labels, hover rows"
    expected: "Badges are 4px caps and sit on one line; header labels do not collide"
    why_human: "Visual fit of the caps badge in narrow cells"
  - test: "Any page with a tooltip, a drawer and a spinner, any role, 1440 px, with reduced motion on"
    expected: "Nothing slides or spins; loading states are still understandable"
    why_human: "Motion cannot be judged from the source"
---

# Phase 312: UIKIT verification report

**Goal:** the same object is drawn one way everywhere. This phase supplies the shared parts, the tokens and a lint check; Phases 313, 314 and 315 adopt them.
**Verified against:** branch `phase-312-pr2` (PR-1 and PR-2, plans 01 to 04). First verification.
**Status:** gaps_found. Three criteria are met. Five are only partly met, each by a small amount.

Plan 05 (branch `phase-312-held`) is held until other PRs land and is **not part of this verdict**. It was read only to see whether it closes a gap. It closes none of the five.

Nothing was run for this report. Reported by the coordinator, not repeated here: typecheck clean, 24 touched test files with 498 tests green, 15 neuters red and restored. The full CI of PR-2 has not run.

## Criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | One component each, described in DESIGN.md | PARTIAL | `Button`/`ButtonLink`, `DataPanel`, `TableHeaderCell`, `Eyebrow`, `Badge`, `Drawer`, `Modal` and `RouteError`/`StatusPage` are real, and Component Patterns describes each. The factsheet's error and not-found pages draw their own. DESIGN.md contradicts D-10 on "what is safe". |
| 2 | An undefined colour fails lint; exempt only for held PRs | PARTIAL | The rule is `error` over `src/` and compiles each class with Tailwind. Eleven of 14 exemptions match an open PR; three match none. |
| 3 | AA on rings, chips and small text, asserted | PARTIAL | `badge-contrast.test.ts` reads the shipped tone pairs, and the lint refuses a faint accent ring. One ring (2.29:1) and one chip (4.27:1) remain. |
| 4 | Overlays under `src/components` | VERIFIED | All are `Drawer` or `Modal` (`showModal()`, required title), except the mobile menu, which has its own tested trap and focus return, an Esc handler and a name. Focus return on unmount is in `useDialog` and tested. |
| 5 | Error pages | PARTIAL | `error-boundaries-retry.test.tsx` finds all 11 boundaries on disk and asserts one report each. The factsheet's still claims that the strategy exists. |
| 6 | Navigation marks one page | VERIFIED | `activeNavHref` returns one address. `nav-active.test.tsx` reads the admin pages from disk; `MobileNav.test.tsx` covers the Scenario tab. |
| 7 | Chart colours | VERIFIED | Compare and Allocation over time both take `STRATEGY_PALETTE` by position; no other chart draws several strategies. `strategy-palette.test.ts` checks distance from loss, warning and gain. |
| 8 | PROOF-01 | UNCERTAIN | 15 neuters reported, the procedure not recorded. |

**Score:** 3/8.

## Notes on the evidence

- **SC1, adoption.** On this branch `DataPanel` is used only by its own skeleton and `TableHeaderCell` by one admin table. `StrategyTable` keeps its own header constant with the same classes. The goal gives adoption to 313, 314 and 315, so this is not a gap. "Drawn one way everywhere" is not true yet.
- **SC2, reach of the rule.** It does not read gradient classes or `var()` inside CSS files. Checked by hand: no colour gradient class is in use and every variable used in `globals.css` is declared, so nothing is broken today.
- **SC3, ring tests.** The dialog sweep in `AllocateDialog.test.tsx` reads the shipped ring classes. The 3:1 figure itself is asserted in `palette-contrast.test.ts` on a hex value written into the test.
- **SC3, ground.** Tone chips are asserted on white only. On the page ground `positive` is 4.46:1, `warning` 4.47:1 and `negative` 4.33:1. The mounts checked sit on white; a table row that turns page grey on hover (CSV submissions) dips just below 4.5:1.
- **SC7.** The brand accent is 8.9 from the gain green, under the 10 the test asks of the other seven. The test says so and leaves it out on purpose.
- **SC8, what the code shows.** Read against the merge base, three gates must fail on the old code: seven of the ten old boundaries sent no report, the old palette contained the loss red itself, and seven admin pages had no entry. Each of the 15 named neuters has a matching assertion on the branch.

## Anti-patterns

No debt marker, stub or empty handler was added.

## Smallest way to close

1. `ScenarioCommitDrawer.tsx`: `ring-negative/50` to `ring-negative`; widen the lint's ring check.
2. `StrategyGrid.tsx`: the Example chip in `text-text-secondary`, and the file in the contrast test.
3. DESIGN.md and the `StatusPage` comment: remove "and what is safe".
4. `PercentileRankBadge.tsx`: two classes to `TONE_CHIP`, exemption removed. The other two files: the same, or an override.
5. Factsheet error and not-found pages: `RouteError` and `StatusPage` after #1608.
6. SUMMARYs: record the neuters.

Items 1 to 4 fit in PR-2 before its CI run.

## Addendum, 2026-12-23: gaps answered at 779bb342c6584fdc8724913f04cc757cc34367dd

| Gap | Answer |
|---|---|
| SC1, DESIGN.md asks for "what is safe" | removed there and in `StatusPage`; the text now forbids a claim about saved data |
| SC2, three exempt files in no open PR | `PercentileRankBadge` is cleaned and its exemption is gone. `compute-jobs/page` and `TailRisk` are changed on Phase 315's branches |
| SC3, commit-error ring 2.29:1 and "Example" chip 4.27:1 | solid ring, `text-secondary`; the chip is now in `badge-contrast.test.ts`, and the lint refuses every faint focus ring, not only the accent one |
| SC8, no neuter log | added to the four SUMMARYs |
| SC1 and SC5, the factsheet's own error and not-found pages | open. PR #1608 edits both files; Phase 313 adopts the shared pages after it |

Checked by the phase agent, not by a second verifier run. `status` stays `gaps_found` until the factsheet pages follow.
