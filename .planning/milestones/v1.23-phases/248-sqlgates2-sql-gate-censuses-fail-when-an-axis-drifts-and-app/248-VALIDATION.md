---
phase: "248"
slug: "sqlgates2"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-01"
---

# Phase 248 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `248-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest; SQL gates through `scripts/mutation-runner/run.mjs` on `scripts/pg-lane/run.sh` |
| **Config file** | `vitest.config.ts` |
| **Quick run command** | `npx vitest run src/lib/anon-strategies-projection.test.ts src/__tests__/supabase-migrate-test-first.test.ts src/__tests__/applied-migration-forward-corrections.test.ts` |
| **Full suite command** | `npx vitest run` + `node scripts/mutation-runner/run.mjs` + `node scripts/lint-sql-gates.mjs` + `node scripts/lint-app-guc.mjs` |
| **Estimated runtime** | quick ~30 s; mutation `--file` per gate ~1-3 min; full corpus ~15 min |

---

## Sampling Rate

- **After every task commit:** the single relevant quick command (vitest file, or `node scripts/mutation-runner/run.mjs --file <gate>`)
- **After every plan wave:** the four census files (`mutation-annotation-parser`, `mutation-runner-floors`, `gate-family-meta`, `lint-sql-gates`), plus `--subset-from` over both gates, plus the lint scripts
- **Before `/gsd-verify-work`:** full vitest, the full mutation corpus, a local-stack run of both gate files, and the recorded SQLG-05 CLI reading
- **Max feedback latency:** 180 seconds

---

## Per-Task Verification Map

| Requirement | Behavior | Test Type | Automated Command | File Exists |
|-------------|----------|-----------|-------------------|-------------|
| SQLG-01 | route axis derived from PUBLIC_ROUTES; reader axis classified; Lane B pinned by select text | unit (source census) | `npx vitest run src/lib/anon-strategies-projection.test.ts` | ✅ rewritten |
| SQLG-02 | GRANT 5a/5b: exemptions exist and are denied to anon | SQL gate + runner | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_strategies_anon_grants.sql` | ✅ +arms |
| SQLG-03 | twins 1b-3b, CHECK def, read and write denial, trigger states | SQL gate + runner | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql` | ✅ +arms |
| SQLG-03 | rollback backup counted | lane run | seed + rollback on `scripts/pg-lane/run.sh` | recipe |
| SQLG-04 | classification on both states; noop verdict; proof set; PROD subset; every refusal arm | wiring test (executed shell) | `npx vitest run src/__tests__/supabase-migrate-test-first.test.ts` | ✅ moves |
| SQLG-04 | push-range helper | unit (temp git repos) | `npx vitest run src/__tests__/pushed-migration-files.test.ts` | ❌ W0 |
| SQLG-05 | applied file byte-identical; corrections survive; register consistent | unit | `npx vitest run src/__tests__/applied-migration-forward-corrections.test.ts` | ❌ W0 |
| SQLG-05 | CLI plan reading | manual (Docker local stack) | procedure in RESEARCH § SQLG-05 | — |
| Floors | arms/steps/needles/anchors pins | unit | `npx vitest run src/__tests__/mutation-annotation-parser.test.ts src/__tests__/mutation-runner-floors.test.ts src/__tests__/gate-family-meta.test.ts src/__tests__/lint-sql-gates.test.ts` | ✅ moves |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

PROOF-01 for each gate: neuter, see RED with the named arm first, `cp` back, `cmp`, see GREEN, and record it verbatim in the plan SUMMARY. Never use `git checkout` or `git restore` on uncommitted work.

---

## Wave 0 Requirements

- [ ] `src/__tests__/pushed-migration-files.test.ts`
- [ ] `src/__tests__/applied-migration-forward-corrections.test.ts` and `docs/migration-forward-corrections.md`
- [ ] Throwaway-git-repo prelude, `psql`/`timeout` stubs and `GITHUB_OUTPUT` in the wiring test's runScript helper

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| A comment-only edit to an applied migration does or does not change `db push --dry-run` | SQLG-05 | needs a Docker local stack | RESEARCH § SQLG-05 procedure; stop Docker and clean up afterwards |
| New arms on the PG17 baseline lane | SQLG-02/03 | needs a Docker local stack | `scripts/local-stack/run.sh up`, psql both gate files, `down` |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 180s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
