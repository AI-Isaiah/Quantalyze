# Phase 247: SENTRYHELD — a failing anonymous read reports exactly once, and the landing page at most once per window - Context

**Gathered:** 2026-12-01
**Status:** Ready for planning

<domain>
## Phase Boundary

Two server-side capture sites change, and only their callers change (ROADMAP: "caller-only"):

1. `failAnonRead` in `src/lib/queries.ts` (used by `getStrategiesByCategory`, `getPopulatedCategorySlugs`, `getFactsheetDetail`). Today it calls `captureToSentry` and throws at once, discarding the returned promise, so on a serverless cold finish the tagged `{op, code}` event can be lost (TODOS `170.6.1.1-FAILANONREAD-CAPTURE-HELD`, HELD-01). After this phase the capture promise is handed to `after()` (with the house `queueMicrotask` fallback) BEFORE the throw, and the site still captures exactly once per failing read.
2. `getSocialProofStats` in `src/app/(marketing)/page.tsx`. Today it captures once per failed stat per request (up to 3 events per page view, every view), and discards each promise (TODOS `170.6.1.1-LANDING-CAPTURE-THROTTLE`, HELD-02). After this phase a page view produces at most one Sentry event, at most one per throttle window, the first one in a window is always sent, the capture is held through `after()`, and the per-stat `console.error` stays unconditional.

Out of scope: `captureToSentry`'s signature and body (`src/lib/sentry-capture.ts` must not import `next/server`: six client components import it), `onRequestError`'s own route-level capture of the thrown error (a separate, untagged-by-op event that already exists and is not this phase's), the Python Sentry path (ALERTPAGE), and every other `captureToSentry` call site.

</domain>

<decisions>
## Implementation Decisions

### Holding the capture (HELD-01, and the landing site)
- `after()` lives at the call site, never in `sentry-capture.ts` (ROADMAP goal, bundle constraint).
- The hold uses the existing shape of `scheduleDerivedRowCapture` in `src/lib/queries.ts`: `after(() => capture.catch(() => {}))` inside a try, and on a synchronous `after()` throw (non-request scope) a `console.warn` plus `queueMicrotask` fallback. Observability must never throw into the read.
- In `failAnonRead` the capture is created and scheduled before the `throw`, and the thrown error is unchanged (message, type), so every caller's error-boundary behaviour and existing tests keep their contract.
- Next 16 docs (`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md`): `after` runs even when the render throws, and is not a request-time API. On a statically rendered page it would run at build or revalidate time, so the landing page's render mode must be confirmed dynamic (it reads the session through `createClient()` plus `auth.getUser()`, which reads cookies) and that evidence recorded in the plan SUMMARY (STACK.md flagged it unmeasured).

### Throttling the landing capture (HELD-02)
- ROADMAP success criterion 2 is the authority: a landing page view produces AT MOST ONE Sentry event per throttle window, and the first one is always sent. The TODOS entry's "keyed on stat plus code" wording would allow three events in one window (one per stat), which contradicts the criterion, so the criterion wins: one aggregated capture per page view, behind ONE page-level throttle key.
- The aggregated event names every failed stat and every distinct code in its tags (for example `stat: "strategies,aum"`, `code: "42501"`), so no information the three events carried is lost.
- The throttle is the existing `shouldCaptureNow` from `src/lib/sentry-capture.ts` with its default window (60 s, per instance by construction, as its docblock records). The catch-all "read threw" arm shares the same key, so it too stays within one event per window.
- The `console.error` per failed stat stays unconditional (the operator sizes an incident from the log count; `shouldCaptureNow`'s docblock requires it).
- Rendering is unchanged: a failed stat is still `null` and renders the dash; the page still renders.

### Proof (PROOF-01)
- Each new gate goes RED on a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`), and goes GREEN, all recorded verbatim in the plan SUMMARY. Neuter targets at minimum: (a) failAnonRead without the hold (capture not handed to `after()` before the throw), (b) the landing throttle removed (two failing views in one window produce two events), (c) the landing aggregation removed (one view with three failing stats produces three events), (d) the first event suppressed.

### Decided autonomously
- [Holding] Q: "Reuse scheduleDerivedRowCapture or add a sibling?" → Selected: "Planner's choice within src/lib/queries.ts, provided the existing derived-row callers keep their exact behaviour and warn text; the landing page may import after from next/server directly" — local refactor, no contract or data touched.
- [Throttle] Q: "Window length?" → Selected: "shouldCaptureNow default (60 s)" — one constant, trivially changed.
- [Throttle] Q: "Which error object is captured for the aggregated event?" → Selected: "the first failed stat's error, with all failed stats and codes in tags" — event shape only, no persisted contract.
- [Tests] Q: "Where do the gates live?" → Selected: "extend src/app/(marketing)/page.stat-errors.test.tsx (reset the throttle with __resetCaptureThrottleForTests between tests, mock next/server after) and add a focused failAnonRead test through one public reader with after() mocked, asserting the capture promise is handed to after() before the throw and captureException runs exactly once" — test files only.
- [Scope] Q: "Should onRequestError's separate event for the thrown error be suppressed to make it literally one event?" → Selected: "No; HELD-01 counts the one TAGGED event from failAnonRead, and the route-level event is a different, pre-existing signal" — no code touched by not doing it.

### Claude's Discretion
None.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `scheduleDerivedRowCapture` (`src/lib/queries.ts`): the `after()` plus `queueMicrotask` hold; `after` is already imported in that file.
- `shouldCaptureNow(key, now?, windowMs?)` and `__resetCaptureThrottleForTests` (`src/lib/sentry-capture.ts`).
- `captureToSentry` already returns its import chain ("SOURCE-COMPATIBLE BY DESIGN"), resolving, never rejecting.

### Established Patterns
- `ratelimit.ts` `scheduleLimiterCapture` and `resilient-fetch.ts` hold captures the same way.
- Landing tests mock `@/lib/supabase/server` with a thenable builder and `@/lib/sentry-capture` with a pushing stub; the stub must now return a promise and the throttle must be reset between tests.

### Integration Points
- `failAnonRead` callers: `getStrategiesByCategory`, `getPopulatedCategorySlugs`, `getFactsheetDetail` (PGRST116 handled before the call).
- Census/pin tests that read these files: `src/__tests__/public-truth-copy.test.tsx`, `src/__tests__/public-truth-census.test.tsx`, `src/__tests__/role-home-call-sites.test.ts`, `src/lib/anon-strategies-live-probe.test.ts`, `src/lib/anon-strategies-projection.test.ts` must stay green.

</code_context>

<specifics>
## Specific Ideas

Sources: TODOS.md entries `170.6.1.1-FAILANONREAD-CAPTURE-HELD` and `170.6.1.1-LANDING-CAPTURE-THROTTLE` (both closed by this phase, so the ship deletes them and names them in the CHANGELOG), REQUIREMENTS HELD-01/HELD-02, research v1.22 STACK/PITFALLS rows for SENTRYHELD.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.

</deferred>
