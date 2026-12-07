---
phase: "276"
slug: "mt5serverlearn-an-mt5-broker-server-is-learned-on-its-first"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-10-15"
---

# Phase 276 — Validation Strategy

> Per-phase validation contract. Scope: plan 01 only, the criterion 1 GATE (D-14). The build for
> criteria 2–5 is re-planned from the verdict, and this file is re-seeded then.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | None for the measurement itself. A founder-run live gate cannot be tested automatically (RESEARCH `## Validation Architecture`). Tracked text is covered by the existing gates: `npm run check:planning-hygiene`, gitleaks and `node scripts/verify-plan-anchors.mjs` |
| **Config file** | none new |
| **Quick run command** | `npm run check:planning-hygiene` |
| **Full suite command** | not applicable: plan 01 changes no code |
| **Estimated runtime** | ~10 seconds |

---

## Sampling Rate

- **After every task commit:** `npm run check:planning-hygiene`, plus the plan's one-time greps
  (no `BROKER-SERVERS.md` server token in the protocol; every fenced python block passes
  `py_compile`; no print of a secret-bearing name).
- **After every plan wave:** same (one wave).
- **Before `/gsd-verify-work`:** the `## Live verification` block of CONTEXT has zero
  `_not yet taken_` entries, and the verdict is one of the closed set.
- **Max feedback latency:** 10 seconds (automated part); the founder readings are as long as the
  gate takes.

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 164.6.6.3.6-01-01 | 01 | 1 | criterion 1 | T-164.6.6.3.6-01 | protocol carries placeholders only, prints no secret | lint | `npm run check:planning-hygiene` + plan's grep/py_compile | ❌ W0 | ⬜ pending |
| 164.6.6.3.6-01-02 | 01 | 1 | criterion 1 | — | readings are yes/no, seconds, counts only | manual (founder) | `grep -c '_not yet taken_'` = 0 at close | ✅ | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `276-GATE-PROTOCOL.md` (the protocol) in the phase directory.
- No test framework install is needed.

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Whether a headless terminal authorizes on a never-seen broker server, per route M1–M4 | criterion 1 | Needs the founder's `railway ssh` and VNC on the VALIDATION gateway, plus demo credentials (D-01, D-02) | the protocol's steps, one founder step at a time |
| The validation terminal is back on the house server, and VNC is torn down | criterion 1 / D-04 | It is a live reading of production | Reading B shows `house: yes`; L6 shows no public reach |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or are manual-only by the table above
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 10s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
