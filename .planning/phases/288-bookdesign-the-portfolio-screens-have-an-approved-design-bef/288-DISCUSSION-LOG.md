# Phase 288: BOOKDESIGN - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-20
**Phase:** 288-bookdesign
**Areas discussed:** Screen map, Strategy rows, Currency toggle and EUR view, Dated states, Key removal

Smart discuss ran in a phase agent that may not ask the founder directly. Every product, UX or hard-to-reverse question below was therefore NOT answered here: each carries the provisional answer the UI-SPEC draws and is put to the founder at the approval gate (CONTEXT.md, FQ-1..FQ-9). Nothing below is a founder choice.

---

## Screen map

| Option | Description | Selected |
|--------|-------------|----------|
| AUM + breakdown at the top of Overview | Replaces the glance's "Allocation equity"; the book at a glance carries the capital figure | provisional (FQ-1) |
| AUM + breakdown as a section on Holdings | Keeps Overview for performance; puts capital beside exposure | |
| Key-row balance on Profile → Exchanges in this spec | 289 SC-4 builds it "to the 288 UI-SPEC" | provisional (FQ-8) |

**User's choice:** pending, founder at the approval gate.

---

## Strategy rows

| Option | Description | Selected |
|--------|-------------|----------|
| One-strategy book: no breakdown table | Headline names the one strategy; nothing to sum | provisional (FQ-2) |
| One-strategy book: one-row table | Same layout at every book size | |
| Contribution: own return + contribution (pts) | Contributions sum to the book return | provisional (FQ-3) |
| Contribution: own return only | Simpler; does not reconcile to the book | |
| Contribution: contribution only | Reconciles; hides the strategy's own result | |
| No-capital CSV strategy: beside the book, not blended | Honest: no capital, no weight | provisional (FQ-5) |
| No-capital CSV strategy: blended at an entered weight | Counts it, at a weight the allocator states | |
| No-capital CSV strategy: out of performance, named | Simplest; contradicts CSV-01's "counts in performance" | |

**User's choice:** pending (FQ-2, FQ-3, FQ-4, FQ-5).

---

## Currency toggle and EUR view

| Option | Description | Selected |
|--------|-------------|----------|
| Toggle in the My allocation header row, Overview + Holdings | One control for every portfolio figure (P-15) | provisional |
| Scenario follows the toggle | Whole page in one currency | open (FQ-6) |
| Persist: per-user setting / URL parameter / this visit only | URL parameter is a public link contract (costly to undo) | open (FQ-7) |
| Euro format `€1,234,567` vs `1.234.567 €` | Extends DESIGN.md's dollar-only Numbers Contract | provisional first option (FQ-9) |

**User's choice:** pending.

---

## Dated states

| Option | Description | Selected |
|--------|-------------|----------|
| Incomplete latest day in amber | Recoverable once the price or rate arrives (colour gates) | provisional (FQ-1) |
| Incomplete latest day muted | Quieter; reads as steady state | |
| Basis-change: dated hairline on the chart + dated list | Visible where the curve changes, listed for print | provisional |

**User's choice:** pending.

---

## Key removal

Settled by P-10 and KEY-01..03; no open option. The dialog states credentials removed and history kept, the unknown-identity default with the include switch, the refused delete of a strategy-linked key naming the strategy with Disconnect still offered, and a dated pending-recompute note.

---

## Decided autonomously

[auto] [Spec scope] — Q: "Run the ai-integration-phase plan:pre hook?" → Selected: "No; no AI system in this phase" (reversible technical — decided autonomously: the hook can run later, nothing depends on its absence)
[auto] [Spec scope] — Q: "Reuse existing primitives or design new ones?" → Selected: "Reuse; new components only where none fits, named as new" (reversible technical — decided autonomously: spec choice, no code yet)
[auto] [Spec scope] — Q: "Name a stored field that does not exist yet?" → Selected: "Name it as added by Phase N with the requirement id" (reversible technical — decided autonomously: wording only)
[auto] [Spec scope] — Q: "Which numbers in mockups?" → Selected: "Invented figures, generic labels" (reversible technical — decided autonomously: mockups are throwaway)
[auto] [Spec scope] — Q: "Mockup tool?" → Selected: "Private HTML artifact with a state switcher, after the checker passes" (reversible technical — decided autonomously: private, disposable)
[auto] [Strategy rows] — Q: "Row label for a strategy-linked key?" → Selected: "Key label, then venue and unit, then the linked strategy name" (reversible technical — decided autonomously: copy and layout detail)
[auto] [Strategy rows] — Q: "Where does the 'Not in AUM' list sit?" → Selected: "Directly under the breakdown, expanded" (reversible technical — decided autonomously: layout only)

## Claude's Discretion

Panel order inside Overview and Holdings, spacing on the 4px scale, and per-state copy wording, within DESIGN.md and subject to the founder's approval of the whole spec.

## Deferred Ideas

Venue concentration, reconciliation residual per key, membership timeline, net exposure per underlying, book MWR, Deribit/Binance holdings and EURR (P-13).
