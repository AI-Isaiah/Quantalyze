---
phase: "297"
slug: "dollarread-a-signed-in-user-who-is-neither-owner-nor-allocat"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-20"
---

# Phase 297 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Seeded from `297-RESEARCH.md` § Validation Architecture; the planner fills the per-task map.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (unit, census, live-DB lane) plus PL/pgSQL gates on the pg-lane (`sql-mutation`) and the local stack (`sql-tests`) |
| **Config file** | `vitest.config.ts`, `vitest.livedb.config.ts`, `scripts/mutation-floors.mjs` |
| **Quick run command** | `npx vitest run` over the phase's census, helper and parity test files (named by the plans) plus `npm run typecheck` |
| **Full suite command** | `npm test`, `npm run typecheck`, `npm run lint`, `node scripts/mutation-runner/run.mjs` (FULL, exit 0), the `sql-tests` lane |
| **Estimated runtime** | quick ~60 s; full mutation run several minutes |

---

## Sampling Rate

- **After every task commit:** quick run plus `npm run typecheck`.
- **After every plan wave:** full vitest suite, `npm run lint`, `node scripts/lint-sql-gates.mjs`, the migration lints, `npm run schema:functions:check`; one FULL mutation run per migration PR.
- **Before `/gsd-verify-work`:** full suite green.
- **Max feedback latency:** 120 seconds for the quick run.

---

## Per-Task Verification Map

One row per task across the 17 plans (PR-1: plans 01-05, PR-2: 06-12, PR-3: 13-17). Every task's full `<automated>` commands and `<fails_when>` lines are in its PLAN.md; this column names the key one. "File Exists" ❌ W0 means the phase creates the test file; n/a means the check reads PROD, GitHub or Sentry rather than a repo test.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 297-01-01 | 01 | 1 | DOLLAR-01 | T-297-01..03 | function replayed on the local stack admits owner (any status) and approved allocator (published) only; same empty answer otherwise | lane probe (SQL) | `psql "$DB"` persona probe from `scripts/local-stack/.stack-env` (plan 01 Task 1) | ❌ W0 | ⬜ pending |
| 297-01-02 | 01 | 1 | DOLLAR-01 | T-297-04..06 | snapshot, types entry, migration lints and pg-lane apply list agree; no anon EXECUTE | drift / lint | `npm run schema:functions:check`; `node scripts/lint-migration-data-dependence.mjs`; `node scripts/lint-migration-role-switch.mjs` | ❌ W0 | ⬜ pending |
| 297-02-01 | 02 | 2 | DOLLAR-01 | T-297-07..09 | catalogue and ACL arms: SECDEF, STABLE, pinned path, locked shape, anon/PUBLIC refused EXECUTE by catalogue | SQL gate (mutation) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_read_strategy_dollar_figures.sql` | ❌ W0 | ⬜ pending |
| 297-02-02 | 02 | 2 | DOLLAR-01 | T-297-10..11 | both sides of the rule: owner, approved allocator, both, admin admitted; manager, unapproved, half-approved, no viewer get the same empty answer | SQL gate (mutation) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_read_strategy_dollar_figures.sql` | ❌ W0 | ⬜ pending |
| 297-02-03 | 02 | 2 | DOLLAR-01 | T-297-12 | rollback drops the function; gate RED at FN-ONE after rollback | lane (SQL) | `psql "$DB" -f supabase/migrations/down/<stamp>-rollback.sql` then the gate (plan 02 Task 3) | ❌ W0 | ⬜ pending |
| 297-03-01 | 03 | 3 | DOLLAR-01 | T-297-13 | 54 persona combinations answer exactly as the literal parity table | SQL gate (lane) | `psql "$DB" -f supabase/tests/test_read_strategy_dollar_figures.sql` + table format check | ❌ W0 | ⬜ pending |
| 297-03-02 | 03 | 3 | DOLLAR-01 | T-297-14 | PARITY twin bites PARITY first; whole gate bites arm by arm | SQL gate (mutation) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_read_strategy_dollar_figures.sql` | ❌ W0 | ⬜ pending |
| 297-04-01 | 04 | 4 | DOLLAR-01 | T-297-15 | mutation censuses moved by measurement, each RED first; WAIVED_CEILING 0 | census vitest + FULL mutation | `npx vitest run src/__tests__/mutation-runner-floors.test.ts ...`; `node scripts/mutation-runner/run.mjs` | ✅ | ⬜ pending |
| 297-04-02 | 04 | 4 | DOLLAR-01 | T-297-16 | sql-tests sentinel floors count the PR-1 gate | contract vitest | `npx vitest run src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts src/__tests__/drift-check-scripts.test.ts` | ✅ | ⬜ pending |
| 297-04-03 | 04 | 4 | DOLLAR-01 | T-297-17 | PR-1 diff carries only PR-1 files; stamp newest | pre-open | wider vitest set; lint battery; PR-1-only diff + stamp check (plan 04 Task 3) | ✅ | ⬜ pending |
| 297-05-01 | 05 | 5 | DOLLAR-01 | T-297-18..20 | PROD posture equals the locked contract after apply | PROD read (MCP) + gh | `PROD-READING-PR1:` exact-line grep; supabase-migrate success on merge SHA | n/a | ⬜ pending |
| 297-05-02 | 05 | 5 | DOLLAR-01 | T-297-18 | main green on the merge SHA (bound, counted) | gh | `gh api .../actions/runs?head_sha=<sha>` | n/a | ⬜ pending |
| 297-06-01 | 06 | 5 | DOLLAR-01 | T-297-21..23 | approved allocator Discovery list carries AUM via the gated read; non-allocator gets no AUM | live-DB vitest | `npx vitest run --config vitest.livedb.config.ts src/lib/authenticated-dollar-live-probe.test.ts` | ❌ W0 | ⬜ pending |
| 297-06-02 | 06 | 5 | DOLLAR-01 | T-297-24..25, T-297-67 | helper chunking, all-or-nothing merge, lane removal pinned; CORPUS_FLOOR raised for the new live probe | unit + contract vitest | `npx vitest run src/lib/dollar-figures.test.ts src/lib/queries.trade-venues.test.ts "src/app/(dashboard)/discovery/[slug]/page.test.tsx" src/__tests__/live-db-execution-ledger.contract.test.ts` | ❌ W0 | ⬜ pending |
| 297-07-01 | 07 | 6 | DOLLAR-01 | T-297-26 | edit page reads without aum, owner figure through the gate, throws on failed read (no silent NULL save) | unit vitest | `npx vitest run "src/app/(dashboard)/strategies/[id]/edit/page.test.tsx"` | ✅ | ⬜ pending |
| 297-07-02 | 07 | 6 | DOLLAR-01 | T-297-27..28 | My Strategies shows owner AUM through the gate or no AUM column; 149 pin 10 anchors the new select | unit vitest | `npx vitest run "src/app/(dashboard)/strategies/" src/__tests__/phase-149-my-strategies-parity.test.ts` | ✅ | ⬜ pending |
| 297-08-01 | 08 | 6 | DOLLAR-01 | T-297-29..30 | wizard draft keeps its AUM through the gate under PR-3-shaped grants | live-DB vitest | `npx vitest run --config vitest.livedb.config.ts src/lib/authenticated-dollar-live-probe.test.ts` (arm e) | ❌ W0 | ⬜ pending |
| 297-08-02 | 08 | 6 | DOLLAR-01 | T-297-31 | draft GET serves the owner figure; 500 on failed read | unit vitest | `npx vitest run "src/app/api/strategies/draft/[id]/route.test.ts" src/app/api/strategies/wizard-draft/route.test.ts` | ✅ | ⬜ pending |
| 297-09-01 | 09 | 6 | DOLLAR-01 | T-297-32 | Compare reads an explicit list, every column still rendered | unit vitest | `npx vitest run "src/app/(dashboard)/compare/" src/__tests__/api-key-id-owner-read-pin.test.ts` | ✅ | ⬜ pending |
| 297-09-02 | 09 | 6 | DOLLAR-01 | T-297-33..34 | dead readers lose wildcard and aum; computed-at census follows | census vitest | `npx vitest run src/__tests__/computed-at-reader-census.test.ts src/lib/queries.test.ts` | ✅ | ⬜ pending |
| 297-10-01 | 10 | 7 | DOLLAR-01 | T-297-35..36 | anon census sees aliased, cast and embedded dollar reads ([285.1-CENSUS-ALIAS-BLOB]); RED on the old census first | census vitest | `npx vitest run src/lib/anon-strategies-projection.test.ts` | ✅ | ⬜ pending |
| 297-10-02 | 10 | 7 | DOLLAR-01 | T-297-37..38 | standing signed-in census: no non-test src read names a dollar column outside the gated read; service-role exemptions decidable for direct, admin-typed-parameter and callers-checked-parameter receivers | census vitest | `npx vitest run src/lib/signed-in-dollar-census.test.ts` | ❌ W0 | ⬜ pending |
| 297-10-03 | 10 | 7 | DOLLAR-01 | T-297-39 | canViewAum agrees with the SQL parity table row for row | parity vitest | `npx vitest run src/lib/factsheet/viewer-aum.parity.test.ts` | ❌ W0 | ⬜ pending |
| 297-11-01 | 11 | 8 | DOLLAR-01 | T-297-40 | owner sees, edits and re-reads draft AUM through the gate | live-DB vitest | `npx vitest run --config vitest.livedb.config.ts src/lib/authenticated-dollar-live-probe.test.ts` (arms f-h) | ❌ W0 | ⬜ pending |
| 297-11-02 | 11 | 8 | DOLLAR-01 | T-297-41..42 | [BLOCKING] every signed-in reader survives PR-3-shaped grants on the local stack; corpus diff is exactly the three known arms | lane (simulated revoke) | bite line `f\|f\|t\|t`; db-side readers `0\|0\|0` (policies, views, invoker functions); live-DB lanes; `node scripts/local-stack/sql-corpus-report.mjs`; `run.sh down` + `--assert-teardown` | ✅ | ⬜ pending |
| 297-11-03 | 11 | 8 | DOLLAR-01 | T-297-43 | PR-1 live on PROD; PR-2 diff is readers-only | pre-open | `PROD-READING-PR1` grep; readers-only diff check (plan 11 Task 3) | n/a | ⬜ pending |
| 297-12-01 | 12 | 9 | DOLLAR-01 | T-297-44 | PR-2 merged, migration-free, READY on its merge SHA; its ship deleted `[285.1-CENSUS-ALIAS-BLOB]` and named it | gh / Vercel + git | READY reading; merge-commit TODOS / CHANGELOG check (plan 12 Task 1) | n/a | ⬜ pending |
| 297-12-02 | 12 | 9 | DOLLAR-01 | T-297-45 | no signed-in dollar-read failure in Sentry since deploy | Sentry + human-check | `Sentry since deploy: none` grep | n/a | ⬜ pending |
| 297-13-01 | 13 | 10 | DOLLAR-01 | T-297-46..48 | migration replayed on the local stack: authenticated refused the four, keeps every other column and its writes | lane catalogue + live-DB | catalogue line `f\|f\|t\|t\|t\|f\|t\|t`; live probe arms (i), (j) | ❌ W0 | ⬜ pending |
| 297-13-02 | 13 | 10 | DOLLAR-01 | T-297-49..50 | migration applies on the pg-lane with a measured list and on the narrow lane | pg-lane | `scripts/pg-lane/run.sh --workdir ... --apply ... --gate ...` | ✅ | ⬜ pending |
| 297-14-01 | 14 | 11 | DOLLAR-01 | T-297-51..52 | catalogue and behavioural refusal arms for the four columns | SQL gate (mutation) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_authenticated_dollar_columns_revoke.sql` | ❌ W0 | ⬜ pending |
| 297-14-02 | 14 | 11 | DOLLAR-01 | T-297-53..54 | sweep (ADD COLUMN guard), exemptions, keep-write, service_role, owner and allocator paths | SQL gate (mutation) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_authenticated_dollar_columns_revoke.sql` | ❌ W0 | ⬜ pending |
| 297-14-03 | 14 | 11 | DOLLAR-01 | T-297-55 | rollback restores the table grant; gate RED at CA-AUM after rollback | lane (SQL) | `psql "$DB" -f supabase/migrations/down/<stamp>-rollback.sql` then the gate (plan 14 Task 3) | ❌ W0 | ⬜ pending |
| 297-15-01 | 15 | 12 | DOLLAR-01 | T-297-56 | analytics KEEP 1 rewritten; new twin bites only on a lane with PR-3 | SQL gate (mutation) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_strategy_analytics_anon_grants.sql` | ✅ | ⬜ pending |
| 297-15-02 | 15 | 12 | DOLLAR-01 | T-297-57..58 | K1 and strategies KEEP 1 rewritten; corpus with PR-3 replayed has no new FAIL | SQL gate + corpus | `run.mjs --file` per gate; `node scripts/local-stack/sql-corpus-report.mjs` | ✅ | ⬜ pending |
| 297-16-01 | 16 | 13 | DOLLAR-01 | T-297-59 | PR-3 mutation censuses moved by measurement; WAIVED_CEILING 0 | census vitest + FULL mutation | `npx vitest run src/__tests__/mutation-runner-floors.test.ts ...`; `node scripts/mutation-runner/run.mjs` | ✅ | ⬜ pending |
| 297-16-02 | 16 | 13 | DOLLAR-01 | T-297-59 | sql-tests sentinel floors count the PR-3 gate | contract vitest | `npx vitest run src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts src/__tests__/drift-check-scripts.test.ts` | ✅ | ⬜ pending |
| 297-16-03 | 16 | 13 | DOLLAR-01 | T-297-60..62 | PR-2 READY first; PR-3-only diff; PROD ACL re-read; e2e-seeded merge-blocking | pre-open + PROD read (MCP) | wider vitest set; lint battery; PR-3-only diff + stamp check | ✅ | ⬜ pending |
| 297-17-01 | 17 | 14 | DOLLAR-01 | T-297-63, T-297-65..66 | PROD refuses the four to authenticated, all other grants stand; `[285.1-AUTHENTICATED-DOLLAR-READ]` deleted and named in CHANGELOG | PROD read (MCP) + gh + git | `PROD-READING-PR3:` exact-line grep; merge-tree TODOS / CHANGELOG checks | n/a | ⬜ pending |
| 297-17-02 | 17 | 14 | DOLLAR-01 | T-297-64 | no signed-in dollar-read failure since the apply; main green | Sentry + gh + human-check | `Sentry since apply: none` grep; runs bound to merge SHA | n/a | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] PR-1 SQL gate for the gated read function (both sides, 54-row parity, anon EXECUTE catalogue arm) — 297-02, 297-03
- [ ] PR-3 SQL gate for the `authenticated` grant change, and the rewrites of the three arms that assert `authenticated` reads all four — 297-14, 297-15
- [ ] the reader helper and its unit test; the signed-in census; the alias/cast/embed RED fixtures (`[285.1-CENSUS-ALIAS-BLOB]`) — 297-06, 297-10
- [ ] the TS parity test against `canViewAum` — 297-10
- [ ] the live probe (signed-in owner edits and re-reads `aum` after the revoke; a non-owner non-allocator is refused) — 297-06, 297-08, 297-11, 297-13
- [ ] the simulated PR-3 revoke on the local stack, recorded in the PR-2 SUMMARY — 297-11

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| PROD grant and function posture after each apply (297-05-01, 297-16-03, 297-17-01) | DOLLAR-01 SC-1, SC-2 | PROD read through the Supabase MCP, marker query first; no CI job may read PROD | one catalogue query per reading; the recorded line is then checked by an exact-line `grep` |
| Founder signed-in browser check (297-12-02, 297-17-02) | DOLLAR-01 SC-2 | the founder's signed-in admin browser; recorded, not blocking | Discovery as an approved allocator, My Strategies and the edit page as an owner still show AUM |

The simulated PR-3 revoke (297-11-02) is no longer manual: it is a [BLOCKING] task with automated verifies (bite line, live-DB lanes, corpus diff, teardown).

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
