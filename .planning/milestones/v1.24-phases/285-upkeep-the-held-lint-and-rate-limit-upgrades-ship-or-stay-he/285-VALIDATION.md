---
phase: "285"
slug: "upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-held-with-a-measured-reason-and-security-txt-is-renewed"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-07"
---

# Phase 285 — Validation Strategy

> Validation contract for feedback sampling during execution. Source: `285-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest 5.0.5 (jsdom); redis lane `vitest.redis.config.ts` |
| **Config file** | `vitest.config.ts`, `vitest.redis.config.ts` |
| **Quick run command** | `npx vitest run <path>` plus the react-hooks 7.1.1 scratch harness on the touched files |
| **Full suite command** | `npm ci && npm run lint && npm run typecheck && npm test` |
| **Estimated runtime** | ~60 seconds quick, ~15 minutes full |

---

## Sampling Rate

- **After every task commit:** run the harness on the touched files, plus that component's vitest files.
- **After every plan wave:** run every plan-listed vitest path, plus `npm run typecheck`.
- **Before `/gsd-verify-work`:** after the bump, `npm ci && npm run lint && npm run typecheck && npm test` must be green.
- **Max feedback latency:** 120 seconds.

---

## Per-Task Verification Map

The planner fills task IDs. Each requirement is covered by these commands:

| Requirement | Behavior | Test Type | Automated Command | File Exists | Status |
|-------------|----------|-----------|-------------------|-------------|--------|
| LINT-01 | 0 errors after the bump, with severities unchanged | lint | `npx eslint --no-cache src/` then `npm run lint` | yes | ⬜ pending |
| LINT-01 | component behaviour preserved | unit | per-plan vitest paths (RESEARCH table) | yes | ⬜ pending |
| UPKP-03 | 2.2.4 sends the shebang only to Upstash hosts | unit | new wire-form pin test | ❌ W0 | ⬜ pending |
| UPKP-03 | limiter callers unchanged | unit | `npx vitest run src/lib/ratelimit.test.ts` plus the seam tests | yes | ⬜ pending |
| UPKP-03 | real-Redis breaker lane | lane | CI `frontend-seam-redis` | yes | ⬜ pending |
| UPKP-04 | Expires is in the future and under 365 days | unit | `npx vitest run src/__tests__/security-txt.test.ts` | yes | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] The react-hooks 7.1.1 scratch harness (recipe in RESEARCH), recreated by each lint executor.
- [ ] A ratelimit wire-form pin test (new).
- [ ] A narrow test for the `discovery/layout.tsx` fail-closed gate, or an explicit citation of existing coverage.

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| A real Upstash instance accepts `allow-key-locking` | UPKP-03 | Needs Upstash credentials the agent may not read | Done 2026-12-07 by the founder. The output is recorded in CONTEXT, with its caveat. |
| Live security.txt fields | UPKP-04 | Live-site read | `curl -s https://quantalyze.xyz/.well-known/security.txt` after deploy |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
