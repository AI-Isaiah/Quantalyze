---
phase: 247-sentryheld-a-failing-anonymous-read-reports-exactly-once-and
status: secured
verdict: SECURED
asvs_level: 1
block_on: high
threats_total: 6
threats_closed: 6
threats_open: 0
audited_at_sha: be1fa9065c3f271bb924971cf5e7bec90104723d
---

# Phase 247 SENTRYHELD: Security Verification

Verified against `git diff 7f022c6a4..HEAD -- src TODOS.md` on branch `gsd/phase-247-sentryheld`. The two target test files ran green at audit time (30 passed). Implementation files were not modified.

| Threat | Category | Severity | Disposition | Status | Evidence |
|--------|----------|----------|-------------|--------|----------|
| T-247-01 | DoS (alert channel) | medium | mitigate | CLOSED | `getSocialProofStats` in `src/app/(marketing)/page.tsx` builds one aggregated `captureToSentry` per view, behind `failed.length > 0 && shouldCaptureNow(SOCIAL_PROOF_CAPTURE_KEY)`. The catch arm is gated by the same key. A healthy view never reaches `shouldCaptureNow`. Tests: `page.stat-errors.test.tsx` "one view with three failing stats sends ONE event", "a second failing view inside the window sends nothing remote", "the first failing view ... re-arms at 60 s", "a healthy view does not consume the window", "a failing stat and a thrown read in one view still send only one event". |
| T-247-02 | Repudiation (observability loss) | medium | mitigate | CLOSED | `scheduleAnonReadCapture` (`src/lib/queries.ts`, called in `failAnonRead` before the throw) and `holdSocialProofCapture` (`page.tsx`) pass the capture to `after()`. The held callback awaits the capture, then `Sentry.flush(2000)`, and never rejects (round-1 MD-01 / SFH-F1). All three readers route through `failAnonRead` (`getStrategiesByCategory`, `getPopulatedCategorySlugs`, `getFactsheetDetail`). The catch arm is held too. Tests: `queries.anon-read-errors.test.ts` "failAnonRead hands its one capture to after() before the throw...", "the held work does not settle until Sentry's flush(2000) resolves...", "a rejecting flush never rejects"; the same three plus "a thrown read hands its one capture to after() too" in the page test. First-event-sent is pinned by the window re-arm test. |
| T-247-03 | DoS (read and render) | medium | mitigate | CLOSED | Both hold helpers wrap `after()` in try/catch with `console.warn` and a `queueMicrotask` fallback that swallows capture rejection. Tests: "outside a request scope the read still throws its own error, captures once, and warns through the microtask fallback" (queries) and "outside a request scope the capture falls back to a microtask, warns, and the stats that read fine still render" (page). |
| T-247-04 | Info disclosure | low | mitigate | CLOSED | Tags are `op`, fixed stat names and PostgREST `code` strings only. `captureToSentry` still runs `scrubCaptureInput` and `scrubRecord`. `git diff --quiet 7f022c6a4..HEAD -- src/lib/sentry-capture.ts` exits 0 (UNCHANGED). Test: "distinct codes are all named: strategies 42501 plus aum 57014 tag code 42501,57014". |
| T-247-05 | Repudiation (incident sizing) | low | mitigate | CLOSED | Per-stat `console.error` sits inside `reported()` ahead of the gate, and the catch-arm `console.error` precedes `shouldCaptureNow`. `failAnonRead` logs before scheduling. Tests: page test log-count assertions (3 stat logs in one view; log count 1 then 2 across a suppressed second view; thrown-read log). |
| T-247-SC | Tampering (supply chain) | low | accept | CLOSED (accepted) | The diff touches no `package.json` or lockfile; the changed files are `queries.ts`, `page.tsx`, two test files and `TODOS.md`. No package installed. Accepted risk, recorded here. |

## Accepted risks log

- T-247-SC: no dependency change in this phase. Accepted at plan time (RESEARCH Package Legitimacy Audit: none).
- Residual, documented in the `holdSocialProofCapture` docblock: `shouldCaptureNow` stamps the window on the attempt, so a first event lost in flight mutes the rest of that 60 s window on that instance. The window is per server instance.

## Non-blocking observations (not register threats)

- NEW-1 / `247-FLUSH-OUTCOME-SILENT` (MEDIUM, booked in `TODOS.md`): a timed-out or failed `flush` is swallowed silently in both hold helpers. This is a below-threshold observability gap that is already tracked. It does not reopen T-247-02, because the hand-off and the awaited flush are present and tested.
- HELD-01 counts per read, not per request: the tearsheet page can read twice (plan flagged assumption 1).

## Unregistered flags

None. The SUMMARY `## Threat Flags` section reads "None".

**threats_open:** 0
