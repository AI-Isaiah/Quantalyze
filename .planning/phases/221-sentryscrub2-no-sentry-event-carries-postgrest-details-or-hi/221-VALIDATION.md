---
phase: "221"
slug: "sentryscrub2-no-sentry-event-carries-postgrest-details-or-hi"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-11-26"
---

# Phase 221 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `221-RESEARCH.md` `## Validation Architecture`.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (two projects: `jsdom` default, `node` = `NODE_ENV_TEST_FILES`) |
| **Config file** | `vitest.config.ts`, `vitest.node-env.ts` |
| **Quick run command** | `npx vitest run <file>` |
| **Full suite command** | `npm test && npm run typecheck && npm run lint` |
| **Estimated runtime** | ~3 seconds per file; full suite several minutes |

---

## Sampling Rate

- **After every task commit:** the single test file the task touches.
- **After every plan wave:** `npx vitest run src/instrumentation.test.ts src/instrumentation-client.test.ts src/app/auth/callback/route.test.ts src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts src/__tests__/contracts/env-manifest.test.ts tests/integration/sentry-environment.test.ts src/lib/sentry-capture.test.ts src/__tests__/critical-regressions.test.ts` then `npm run typecheck`.
- **Before `/gsd-verify-work`:** full suite plus a `next build` smoke green.
- **Max feedback latency:** 30 seconds per task.

---

## Per-Task Verification Map

| Requirement | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|-------------|-----------------|-----------|-------------------|-------------|--------|
| SCRB-01 | direct plain-object capture ships no `details`/`hint` | integration (node) | `npx vitest run src/instrumentation.test.ts` | ✅ (add cases) | ⬜ pending |
| SCRB-01 | 164/209 scrub behaviour unchanged after the move | unit | `npx vitest run src/instrumentation.test.ts tests/integration/sentry-environment.test.ts src/lib/sentry-capture.test.ts` | ✅ | ⬜ pending |
| SCRB-02 | client `captureToSentry` produces a scrubbed envelope; hooks identity; integration filter | unit (jsdom) | `npx vitest run src/instrumentation-client.test.ts` | ❌ W0 | ⬜ pending |
| SCRB-02 | CSP admits the DSN-derived ingest origin only when a DSN is set | contract | `npx vitest run src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts src/__tests__/critical-regressions.test.ts` | ✅ (add cases) | ⬜ pending |
| SCRB-02 | `.env.example` documents new env reads | census | `npx vitest run src/__tests__/contracts/env-manifest.test.ts` | ✅ | ⬜ pending |
| SCRB-03 | marker path logs `error_code`, never `error_description` | unit (node) | `npx vitest run src/app/auth/callback/route.test.ts` | ✅ (add cases) | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `src/instrumentation-client.test.ts` — SCRB-02 (jsdom)
- [ ] `src/lib/sentry-scrub.ts` move lands before the client test imports it

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| A browser error from the deployed preview/production reaches Sentry with `environment` set and no query string | SCRB-02 | needs the real Vercel build env (`SENTRY_DSN` at build time) and the live ingest | after deploy, trigger a client capture, read the event in Sentry |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 30s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
