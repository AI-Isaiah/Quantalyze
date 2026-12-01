---
phase: 247-sentryheld-a-failing-anonymous-read-reports-exactly-once-and
verified: 2026-12-01T14:20:00Z
status: passed
score: 3/3 success criteria verified (10/10 plan truths)
verified_at_sha: be1fa9065c3f271bb924971cf5e7bec90104723d
drift_subjects:
  - src/lib/queries.ts
  - "src/app/(marketing)/page.tsx"
  - src/lib/queries.anon-read-errors.test.ts
  - "src/app/(marketing)/page.stat-errors.test.tsx"
behavior_unverified: 0
overrides_applied: 0
re_verification: false
---

# Phase 247: SENTRYHELD Verification Report

**Phase Goal:** A failing anonymous read produces exactly one tagged Sentry event that arrives, because the capture is held before the throw. A landing page view with failing social-proof stats produces at most one Sentry event per throttle window. Caller-only change (`failAnonRead` in `src/lib/queries.ts`, `getSocialProofStats` on the landing page); `captureToSentry` keeps its signature; `after()` lives at the call site.
**Verified:** 2026-12-01 at `be1fa9065`
**Status:** passed
**Re-verification:** No, initial verification (review rounds 1 and 2 are in 247-REVIEW.md)

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | HELD-01 (SC-1): a failing anonymous read captures once with tags `{op, code}` and hands the promise to `after()` before the throw | VERIFIED | `failAnonRead` (`queries.ts:675-679`): `console.error`, then `scheduleAnonReadCapture(op, captureToSentry(error, {tags:{op, code}}))`, then the throw. All three readers (lines 753, 1714, 1971) call it. Gate arms (T1, T2 x3) pass. |
| 2 | HELD-01: the hold covers delivery, not just hand-off (review MD-01 / SFH-F1, `d7bf5f172`) | VERIFIED | `scheduleAnonReadCapture` holds `capture.catch().then(import @sentry/nextjs).then(flush(2000)).catch()`. A gate arm asserts the held work does not settle until `flush` resolves and `flush` starts only after the capture settles, plus a rejecting-flush arm. |
| 3 | HELD-01: outside a request scope the read still throws its own error, the capture is made once and an op-named warn records the `queueMicrotask` fallback | VERIFIED | `try { after(...) } catch { console.warn(...); queueMicrotask(...) }`. T3 passes; neuter a3 (bare `after()`) recorded RED. |
| 4 | HELD-01: thrown error unchanged (plain `Error`, `${op}(${subject}) failed: ${message}`) | VERIFIED | Throw line unchanged; per-reader T2 arms assert message and prototype. |
| 5 | HELD-02 (SC-2): one landing view makes at most one `captureToSentry` call, tags name every failed stat and every distinct code | VERIFIED | `page.tsx`: failures collected into `failed`; one capture gated on `failed.length > 0 && shouldCaptureNow(SOCIAL_PROOF_CAPTURE_KEY)`; `stat`/`code` joined in read order, codes de-duplicated. Arms L1, L3 pass. |
| 6 | HELD-02: one 60 s window per server instance, first always sent, healthy view does not burn the window, 59_999 suppressed / 60_000 sends | VERIFIED | Operand order puts the failed check before `shouldCaptureNow`. Arms L5, L6, L7 pass. Verifier neuter (always send) went RED on L5, L6, L8. |
| 7 | HELD-02: both landing captures held through `after()` with fallback; catch arm shares the one key; per-stat `console.error` is unconditional | VERIFIED | `holdSocialProofCapture` used by both; catch arm uses the same key; the `console.error` runs inside `reported()` before any throttle. Arms L2, L4, L8, L9 pass. |
| 8 | Caller-only: `captureToSentry` keeps its signature, `after()` is at the call sites | VERIFIED | `git diff 7ad28666d~1 HEAD -- . ':!.planning'` touches only TODOS.md, queries.ts, page.tsx and the two test files. `sentry-capture.ts` is not in the phase diff. |
| 9 | PROOF-01 (SC-3): each gate RED on a neutered copy with the named arm first, restored by `cp` from a byte backup, `cmp` exit 0, GREEN, recorded verbatim | VERIFIED | SUMMARY "PROOF-01: neuters, verbatim" records 14 plan neuters (a..j), each with RED lines, `cmp=0` and GREEN. REVIEW "Fix round 1" records the flush neuter in both files with verbatim RED, `cmp=0` x2 and GREEN `30 passed`. Independently re-run by this verifier (see below). |
| 10 | TODOS.md no longer carries the two closed entries | VERIFIED | `grep -c "CAPTURE-HELD\|LANDING-CAPTURE-THROTTLE" TODOS.md` gives 0 for both ids as entries. A new `247-FLUSH-OUTCOME-SILENT` entry (MEDIUM, observability) was booked by review round 2; it is a routed follow-up, not a gap in this goal. |

**Score:** 10/10 truths verified, 0 behavior-unverified. The behavior-dependent truths (hold before the throw, flush ordering, fallback) each have a passing behavioral arm that was shown to fail under a neuter.

### Behavioral Spot-Checks and Test Runs

| Check | Command | Result | Status |
|-------|---------|--------|--------|
| Phase tests | `npx vitest run src/lib/queries.anon-read-errors.test.ts "src/app/(marketing)/page.stat-errors.test.tsx"` | 2 files, 30 passed | PASS |
| Types | `npx tsc --noEmit` | no output, exit 0 | PASS |
| Verifier neuter 1 (`failAnonRead` captures bare, `queries.ts`) | vitest on `queries.anon-read-errors.test.ts` | 7 RED, first `failAnonRead hands its one capture to after() before the throw`; restored by `cp`, `cmp=0` | PASS (gate bites) |
| Verifier neuter 2 (landing throttle removed, `page.tsx`) | vitest on `page.stat-errors.test.tsx` | 3 RED, first `a second failing view inside the window sends nothing remote...`; restored by `cp`, `cmp=0` | PASS (gate bites) |
| Post-restore | both test files | 30 passed; `git status` shows no source changes | PASS |

Probe execution: none declared. Step 7b spot-check of a running service: skipped (no server started).

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| HELD-01 | 247-01 | Failing anonymous read produces exactly one tagged Sentry event that arrives (held before the throw) | SATISFIED | Truths 1-4 |
| HELD-02 | 247-01 | Failing landing stats produce at most one Sentry event per throttle window | SATISFIED | Truths 5-7 |
| PROOF-01 | milestone-wide success criterion | Gates proven able to fail | SATISFIED for this phase | Truth 9; closed at the milestone audit, not here |

No orphaned requirements: REQUIREMENTS.md maps only HELD-01 and HELD-02 to Phase 247, and both are claimed by the plan. (The traceability table still reads "Pending"; flipping it is a records step.)

### Anti-Patterns Found

None blocking. No TBD/FIXME/XXX introduced in the phase source diff. The `queueMicrotask` body in the fallback is intentionally a no-op extension (LO-04, recorded in REVIEW).

### Human Verification Required

None blocking. Ship-time item (open, named by the caller and SUMMARY line 260): read the PR head's own `frontend-build` log for `ƒ /` once CI runs, to confirm the landing page is still dynamically rendered so `after()` is valid there. Main's run is recorded in the SUMMARY with `┌ ƒ /`.

### Known residuals (recorded, accepted, not gaps)

- A first event lost in flight mutes the rest of its 60 s window (`shouldCaptureNow` stamps on attempt); documented in the `holdSocialProofCapture` docblock.
- A timed-out or failed flush is swallowed silently; booked as `247-FLUSH-OUTCOME-SILENT`.
- `Sentry.flush` is client-wide and its worst-case bound is about 4 s after the response (REVIEW IN-04).

### Gaps Summary

No gaps. The goal is observably achieved in the code, both gates fail under neuter and pass restored, and the diff stays inside the caller-only write scope.

---

_Verified: 2026-12-01T14:20:00Z_
_Verifier: Claude (gsd-verifier)_
