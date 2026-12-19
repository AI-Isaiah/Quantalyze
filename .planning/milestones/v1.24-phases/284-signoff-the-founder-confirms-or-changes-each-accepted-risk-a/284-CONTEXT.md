# Phase 284: SIGNOFF — the founder confirms or changes each accepted risk and default decision booked at the 200 verification - Context

**Gathered:** 2026-12-14
**Status:** Ready for planning

<domain>
## Phase Boundary

The founder confirms or changes each of Phase 200's accepted risks (T-200-06, T-200-09, T-200-10, T-200-13) and orchestrator-default decisions (D-01..D-15, D-R1), D-06 first (TODO-01). The questions were put in the main session on 2026-12-14 through AskUserQuestion, and every answer is recorded verbatim below with that date.

The phase closes `TODOS.md` `[200-FOUNDER-SIGNOFF-ACCEPTED-RISKS-AND-DEFAULTS]`. The entry is deleted from `TODOS.md` in the ship PR and named in the CHANGELOG entry (CLAUDE.md, "TODOS.md holds open work only", rule (b)).

Sources of what was signed off: `.planning/milestones/v1.21-phases/200-managerkeys-keys-names-and-adding-a-strategy-each-have-one-p/200-CONTEXT.md` (D-01..D-15, and D-R1 under "Review-time decision") and `200-SECURITY.md` (threat register rows and Accepted Risks Log AR-200-01..04).

</domain>

<decisions>
## Implementation Decisions

### Founder answers, 2026-12-14 (via AskUserQuestion in the main session; recorded verbatim, in the order asked)

| # | Item(s) | Founder answer (verbatim) | Effect |
|---|---------|---------------------------|--------|
| 1 | D-06 (asked first): one Profile "API keys" tab for every key-holding role (manager, allocator, both) | "Confirm D-06 (Recommended)" | Confirmed. No change. |
| 2 | D-01, D-02, D-03 | "Confirm all three" | Confirmed. No change. |
| 3 | D-04, D-05, D-07 | "Confirm all three" | Confirmed. No change. |
| 4 | D-08, D-09, D-10 | "Confirm all three" | Confirmed. No change. |
| 5 | D-11, D-12, D-13 | "Confirm all three" | Confirmed. D-13 confirmed as narrowed by the Phase 282 ruling (see below). No change made or booked by this phase. |
| 6 | D-14, D-15, D-R1 | "Confirm all three" | Confirmed. No change. |
| 7 | T-200-06, T-200-09, T-200-10 (AR-200-01, -02, -03) | "Confirm all three" (keep accepting) | Accepted risks stay accepted. No change. |
| 8 | T-200-13 (AR-200-04) | "Keep accepting (Recommended)" | Accepted risk stays accepted. No change. |

- **D-13 cross-reference (narrowed, not changed here).** D-13 was put to the founder with this note: the founder's Phase 282 ruling of the same day (UPKP-01 option A, recorded in Phase 282's `282-CONTEXT.md`, "UPKP-01 — the allocator's nav 'Add a strategy' entry (FOUNDER RULING 2026-12-14)") points the allocator sidebar and mobile-nav entry at the add-allocation flow (`/allocations?add=`) and renames it "Add allocation". D-13 is therefore confirmed as narrowed by that ruling: allocators keep `ContributionWizardOverlay`, reachable from the Browse drawer ("Add your own track record"), and the nav entry is no longer an add-a-strategy control. Phase 282 makes that change; this phase makes and books nothing for it.
- **SC-2 (every changing answer booked or made):** no answer changes a risk or a decision, so nothing is booked and nothing is made. The only cross-reference is D-13 → Phase 282 above.
- **SC-3 (PROOF-01):** no change is made in this phase, so no gate is added and no RED/GREEN proof applies. A founder answer is recorded verbatim with its date and is not itself a gate (SC-3's own words).

### Ship scope
- The ship PR changes `TODOS.md` (delete the `[200-FOUNDER-SIGNOFF-ACCEPTED-RISKS-AND-DEFAULTS]` section), `CHANGELOG.md` (one entry naming the closed id), `VERSION` and `package.json` (byte-equal 4-digit version). Nothing under `.planning/` rides the ship branch (ship planning guard); the phase records go to `main` in a separate records PR.
- Before deleting the entry, grep the repo (tests, scripts, runbooks, CLAUDE.md) for the id; any reader that needs the entry is fixed in the same PR.

### Claude's Discretion
- Whether the answers are also echoed beside the Phase 200 sources (a dated note in `200-CONTEXT.md` / `200-SECURITY.md`) is the planner's call; the record of truth is this file.

</decisions>

<code_context>
## Existing Code Insights

No source code changes. `TODOS.md` line ~244 holds the entry under the FOUNDER OPS heading; it is in scope for this phase (V-1, `REQUIREMENTS.md` TODO-01 row).

</code_context>

<specifics>
## Specific Ideas

None beyond the recorded answers.

</specifics>

<deferred>
## Deferred Ideas

None.

</deferred>

---

*Phase: 284-signoff*
*Context gathered: 2026-12-14*
