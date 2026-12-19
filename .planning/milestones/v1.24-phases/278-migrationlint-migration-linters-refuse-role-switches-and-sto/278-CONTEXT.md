# Phase 278: MIGRATIONLINT — migration linters refuse role switches and stop leaning on TODOS.md - Context

**Gathered:** 2026-12-07
**Status:** Ready for planning (founder ruling recorded 2026-12-07)

<domain>
## Phase Boundary

Two independent deliverables, both in the migration-linter family that `sql-gate-lint` runs:

1. **DEBT-11.** A migration under `supabase/migrations/*.sql` with an executable `SET [LOCAL] ROLE` or `set_config('role', …)` followed by a possibly refused function call, or a `GRANT <role> TO CURRENT_USER`, is refused at author time. The refusal is a rule in the `sql-gate-lint` family, with a red and a green fixture and no opt-out marker. It closes `[249-MIGRATION-ROLE-SWITCH-GUARD]`.
2. **LEFT-01.** The "every entry names a migration that exists, a declared rule, and a booked destination" arm in `src/__tests__/lint-migration-data-dependence.test.ts` stops reading `TODOS.md`. It is replaced by a pin on the invariant itself: the ledger shrinks only, and every entry names an existing migration and a declared rule. Neither the ledger header nor `scripts/lint-migration-data-dependence-baseline.txt` needs the `TODOS.md` entry any more.

Out of scope (REQUIREMENTS.md Out of Scope): repairing any of the 83 data-dependent guards in applied migrations. Editing an applied migration is never allowed (V-3).

PROOF-01 (V-2) applies: every gate the two requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, all recorded verbatim in the plan SUMMARY.

</domain>

<decisions>
## Implementation Decisions

### Founder ruling — DECIDED 2026-12-07: "Delete it"
- `TODOS.md` `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` is DELETED in this phase's ship PR (founder, 2026-12-07, answering the plan-time ruling LEFT-01 names: "Delete it (Recommended)"). With it, in the same PR: a dated ⛔ CORRECTED note on the CLAUDE.md sentence that says the 83 guards "are carried by `[164.9-DATA-DEPENDENT-GUARD-CENSUS]`"; the ledger header of `scripts/lint-migration-data-dependence-baseline.txt` rewritten so it no longer points at TODOS.md, with the entry's trigger signature moved into it ("`apply-test` RED on a `RAISE` from a data-reading `DO` block while PROD's `plan` dry-run is CLEAN; red on both sides is an ordinary bad migration"); the 83 `# [164.9-DATA-DEPENDENT-GUARD-CENSUS]` tags kept, as a class label only; and the deletion named in the CHANGELOG entry. Repairing the guards stays out of scope. — **Reversibility:** costly — re-booking the entry later is possible but the CLAUDE.md, ledger and CHANGELOG records all move with it.

### Locked by REQUIREMENTS.md / ROADMAP (not open)
- The DEBT-11 rule lives in the `sql-gate-lint` family, scans `supabase/migrations/*.sql`, ships a red and a green fixture, and has no opt-out marker of any kind. It carries no ledger and no allowlist: the measured corpus has zero executable hits (below), so the rule starts at zero and stays there.
- LEFT-01 replaces the TODOS.md-reading arm with a pin on the invariant (shrink-only ledger; every entry names an existing migration and a declared rule). No test or script reads `TODOS.md` to keep an entry alive (V-4).
- V-4(b): this phase's ship PR deletes `TODOS.md` `[249-MIGRATION-ROLE-SWITCH-GUARD]`, names it in the CHANGELOG entry, and adds a dated ⛔ CORRECTED note to `CLAUDE.md` where it says the author-time migration refusal "is booked as `[249-MIGRATION-ROLE-SWITCH-GUARD]`" (the INTERIM OPERATING RULE paragraph, Phase 164.4.2 currency section).
- No red specimen is ever placed under `supabase/migrations/`, even temporarily: a merge there auto-applies to TEST then PROD with no human gate (V-3). Red specimens live in a fixtures directory or a temp corpus path.

### Decided autonomously
- [Rule placement] Q: 'New sibling script or a new rule inside an existing linter?' → Selected: 'A new sibling script beside scripts/lint-migration-data-dependence.mjs, borrowing maskSql from scripts/lint-sql-gates.mjs, with its own --self-test, red and green fixtures, a self-test-first CI step pair in sql-gate-lint and a stdout census assertion, plus a contract test in the shape of src/__tests__/lint-migration-data-dependence.test.ts' — internal tooling, folding it into another script later is a local move. Reason: the data-dependence linter looks only inside DO blocks (a role switch can be top level), and lint-sql-gates scans supabase/tests with a pinned 7-rule count. The planner may still choose a different placement if research shows a better fit.
- [Rule scope] Q: 'Which target roles count?' → Selected: 'Any target role, including a variable target in set_config' — a static scan cannot know which roles are refused EXECUTE, and the corpus has zero hits, so the stricter rule costs nothing today.
- [Rule scope] Q: 'Does a CREATE FUNCTION body count as executable?' → Selected: 'Yes, scan dollar-quote interiors as code, as the data-dependence linter does' — a stored body runs on PROD's image when called.
- [Rule scope] Q: 'Is CURRENT_ROLE treated like CURRENT_USER?' → Selected: 'Yes, they are synonyms; a privilege GRANT (one with an ON clause) is not a role grant and is not refused'.
- [Messages] Q: 'What may the linter print?' → Selected: 'File names, line numbers, rule ids and counts only, never statement text', matching the data-dependence linter's public-repo rule.

- [Rule scope, after research] Q: 'What counts as followed by a possibly refused function call?' → Selected: 'A role switch is refused unless every statement between it and the next RESET ROLE / SET ROLE NONE is a privilege GRANT or REVOKE (neither can invoke a function); an unclosed switch counts as followed' — this keeps the documented SET ROLE <grantor>; REVOKE …; RESET ROLE remedy (named in migration 20260911130000's message) legal, while refusing anything that can reach a function, including through a trigger, policy or default with no call token. Narrowing it further later is a founder ruling, never a marker.
- [Rule scope, after research] Q: 'Which files are scanned?' → Selected: 'supabase/migrations/*.sql at top level, the same corpus the data-dependence linter reads' — down/ files never auto-apply.
- [Rule scope, after research] Q: 'GRANT <role> TO <named role>, TO SESSION_USER, SET SESSION AUTHORIZATION?' → Selected: 'Out of scope: unmeasured by Phase 249 and not in DEBT-11; not refused and not put in green fixtures' — the rule header names them as unmeasured.

### Claude's Discretion
- The exact definition of "possibly refused function call" (for example: any call-shaped token after the switch and before `RESET ROLE` / `SET ROLE NONE` / end of scope, minus a stated set of always-PUBLIC pg_catalog built-ins, or simply every role switch followed by any call). Whatever is chosen is stated in the script header and covered by fixtures.

</decisions>

<code_context>
## Existing Code Insights

### Corpus reading (2026-12-07, origin/main 5633b72d, 359 files)
- `grep -a -i -E` for `SET [LOCAL|SESSION] ROLE`, `set_config('role'`, `TO CURRENT_USER|CURRENT_ROLE`, `RESET ROLE` over `supabase/migrations/*.sql`: 23 hits. 14 are `--` comment lines. The other 9 are not executable role switches: `20260716120000_backfill_staff_role_both.sql:73` (`UPDATE profiles` / `SET role = 'both'`, a column assignment), `20260713120000_cleanup_abandoned_wizard_drafts.sql:190` (`ON CONFLICT … DO UPDATE SET role = EXCLUDED.role`), and 7 `RAISE EXCEPTION` message strings (`20260827120000` ×2, `20260911130000`, `20261009150000`, `20261009130000`, `20261022120000`, `20261127220000`) that quote `SET ROLE` in prose. No `set_config(… 'role' …)`, no `SESSION AUTHORIZATION`, no role grant (`GRANT x TO y` without ON) exists. Executable hits: 0.

### Reusable Assets
- `maskSql` in `scripts/lint-sql-gates.mjs` (the repo's only comment/string/dollar-quote-aware lexer; blanks comments and string-literal interiors, scans dollar-quote interiors as code).
- `scripts/lint-migration-data-dependence.mjs` + `-fixtures/` + `src/__tests__/lint-migration-data-dependence.test.ts`: the template for a hermetic migration linter, its REFUSALS/floor table, SELF_TEST_LEGS, census line, CI steps and contract test.

### Established Patterns
- sql-gate-lint siblings run `--self-test` first, then the corpus scan, then an assert step that captures stdout and MEASURE_FAILs on a missing census line or an empty corpus (`.github/workflows/ci.yml`, around the "Data-dependence gate" steps; rationale in `docs/ci-yml-notes.md`).
- Floors are ratchets read by symbol, with the stale-low direction pinned in vitest.

### Integration Points
- `.github/workflows/ci.yml` job `sql-gate-lint`; `docs/ci-yml-notes.md` rationale anchors; `src/__tests__/lint-sql-gates.test.ts` job-coverage derivation (grep it for censuses a new step moves).
- `CLAUDE.md` pointers to both TODOS ids; `TODOS.md` entries at `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` and `[249-MIGRATION-ROLE-SWITCH-GUARD]`.

</code_context>

<specifics>
## Specific Ideas

Checks for the planner (claims to verify, not verdicts):
- **Shrink-only pin.** Today's ledger arms likely stay GREEN when a line is added and `ENTRY_COUNT` is bumped in the same edit, because both numbers come from the same file. If so, SC2 needs a pin outside the ledger (for example a ceiling constant in the test that equals today's count and only moves down), and that add-a-line edit is the PROOF-01 neuter.
- **False positives.** The rule must tell a statement-initial `SET ROLE` / `SET role = …` / `SET role TO …` (all valid PostgreSQL) from `UPDATE … SET role = …` and `DO UPDATE SET role = …`. The green fixture carries both corpus shapes and a `RAISE EXCEPTION` string that quotes `SET ROLE`.
- **Dynamic SQL.** `maskSql` blanks string interiors, so `EXECUTE 'SET LOCAL ROLE …'` (or a `format()` template) is invisible to a masked scan, while `RAISE` message strings quoting `SET ROLE` must stay allowed. Decide how EXECUTE literals are handled and cover it with fixtures.
- **Censuses a new sibling moves.** ci.yml steps, the census assert, `lint-sql-gates.test.ts` job-coverage, `docs/ci-yml-notes.md`, CLAUDE.md's sql-gate-lint paragraph. Grep them all.

</specifics>

<deferred>
## Deferred Ideas

- Repairing the 83 data-dependent guards (REQUIREMENTS.md Out of Scope).
- Extending the role-switch refusal to `supabase/tests` (DEBT-11 scopes migrations only; the CLAUDE.md interim rule already covers sessions).

</deferred>
