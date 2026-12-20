# Phase 297: DOLLARREAD - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-20
**Phase:** 297-dollarread
**Areas discussed:** Mechanism, Order, What signed-in pages show

The phase agent ran smart discuss under a brief that forbids AskUserQuestion and asks it to stop only for a founder question. No founder question arose: who may read is already ruled (194 D-22, D-12, the 2026-12-14 approval rulings), and the mechanism is the TODOS fix direction. The hard-to-reverse technical choices below are therefore the agent's recommendation, recorded for the main session to relay before PR-1 merges.

---

## Mechanism

| Option | Description | Selected |
|--------|-------------|----------|
| Column revoke + gated SECDEF batch read function | DB refuses the four columns to `authenticated`; owner and approved allocator read them through one function; a SQL gate proves both sides | ✓ |
| Column revoke + service-role server reads gated by `canViewAum` | No new function; the "owner and allocator still read" side exists only in the app, so a SQL gate cannot prove it (SC-2) | |
| Move the four columns to a side table with RLS | Larger schema change, every writer moves | |

**Choice:** first option — the only one whose both sides a SQL gate can prove, as SC-2 and the TODOS gate require.

## Order

| Option | Description | Selected |
|--------|-------------|----------|
| Three PRs: function migration, readers, revoke migration | Readers can call the function only after it exists on PROD; the revoke only after readers deploy | ✓ |
| Two PRs: readers, then function + revoke | Readers would call a function that does not exist yet | |

## What signed-in pages show

| Option | Description | Selected |
|--------|-------------|----------|
| AUM only to whom the rule admits (D-22 applied) | Discovery's AUM column hidden for a non-allocator, as `/browse` | ✓ |

## Decided autonomously

[auto] [Order] — Q: "Does PR-2 branch off PR-1?" → Selected: "Yes, stacked" (reversible technical — decided autonomously: one rebase)
[auto] [Guard] — Q: "How is a later ADD COLUMN kept readable for authenticated?" → Selected: "Extend the anon column-list guard to authenticated" (reversible technical — decided autonomously: a test)
[auto] [Census] — Q: "Close [285.1-CENSUS-ALIAS-BLOB] here?" → Selected: "Yes, in PR-2" (reversible technical — decided autonomously: test-only)
