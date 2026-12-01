---
phase: "247"
slug: "sentryheld-a-failing-anonymous-read-reports-exactly-once-and"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-01"
---

# Phase 247 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (jsdom default project) |
| **Config file** | `vitest.config.ts` |
| **Quick run command** | `npx vitest run src/lib/queries.anon-read-errors.test.ts "src/app/(marketing)/page.stat-errors.test.tsx"` |
| **Full suite command** | `npm test` |
| **Estimated runtime** | ~30 seconds (quick run) |

---

## Sampling Rate

- **After every task commit:** quick run command plus `npx tsc --noEmit`
- **After every plan wave:** quick run, the pin run and the reader blast radius listed in 247-RESEARCH.md "Validation Architecture", plus `npx eslint --no-cache` on the four touched files
- **Before `/gsd-verify-work`:** full suite green in CI bound to the head SHA
- **Max feedback latency:** 60 seconds

Read the vitest summary line every time: `Errors 0` is required; `Tests N passed` alone is not green.

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 247-01-xx | 01 | 1 | HELD-01 | observability loss on cold finish | capture handed to `after()` before the throw, once | unit | `npx vitest run src/lib/queries.anon-read-errors.test.ts` | ✅ extend | ⬜ pending |
| 247-01-xx | 01 | 1 | HELD-02 | alert-channel DoS on `/` | one aggregated, throttled, held event per view and window | unit | `npx vitest run "src/app/(marketing)/page.stat-errors.test.tsx"` | ✅ extend | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

Existing infrastructure covers all phase requirements. The mock rewrites in both test files (promise-returning stub, `after` mock, `importActual` partial mock of `@/lib/sentry-capture` with throttle reset) land in the same task as the source change.

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| `/` renders dynamically, so `after()` runs per request | HELD-02 | Build-route evidence, not a unit test | Read the PR head's `frontend-build` job log for the `ƒ /` route row and record it in the SUMMARY |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
