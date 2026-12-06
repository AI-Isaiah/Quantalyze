# Phase 221: SENTRYSCRUB2 - Context

**Gathered:** 2026-11-26
**Status:** Ready for planning

<domain>
## Phase Boundary

No Sentry event, from any capture site, server or browser, carries a PostgREST error's `details` or `hint`, and a capture made in browser code actually reaches Sentry. Three parts, from the ROADMAP goal and REQUIREMENTS SCRB-01..03:

1. **SCRB-01 (last-hop scrub).** `scrubSentryEvent` (`src/instrumentation.ts`) drops `details` and `hint` from a non-Error capture's `extra.__serialized__`, so the 16 direct `Sentry.captureException` sites that bypass `scrubCaptureInput` (`src/lib/sentry-capture.ts`) are covered at the last hop. Gate: a real-SDK envelope test through the in-memory transport in `src/instrumentation.test.ts`, shown RED before the fix.
2. **SCRB-02 (client init).** Browser code gets a client `Sentry.init` whose `beforeSend` (and `beforeSendTransaction`) is the same scrub, landing in the same change as, or after, part 1. A `captureToSentry` call in a `"use client"` module produces an event, proved by a test against the client init.
3. **SCRB-03 (callback log).** The auth callback's GoTrue `error` / `error_code` branch logs `error_code`, sliced short, never `error_description`. Gate: a callback test with `error_code=otp_expired` AND the email-change marker, shown RED before the fix.

Out of scope: Session Replay, client tracing, source-map upload (`withSentryConfig`), and the caller-side changes owned by Phase 247 SENTRYHELD (ordered after this phase).

</domain>

<decisions>
## Implementation Decisions

### Client channel shape (SCRB-02)
- Option (a) of `[167.2.1-CLIENT-SENTRY-NOOP]`: a client `Sentry.init` in `src/instrumentation-client.ts` (the Next.js convention; read `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation-client.md` first). The TODOS entry said the founder chooses between (a) and (b); the founder-booked ROADMAP goal (2026-11-23) states "browser code gets a client `Sentry.init` running the same scrub", so (a) is the recorded choice, not a decision this discuss makes. — **Reversibility:** costly — once browser events flow, issue history, alert rules and the CSP all depend on the channel; removing it is a coordinated change.
- The browser init opens no extra URL channel: no Session Replay, no browser tracing integration and `tracesSampleRate` 0 (or tracing integration absent), `sendDefaultPii` false, console breadcrumbs dropped exactly as the server init does (`beforeBreadcrumb` drops `category === "console"`), `beforeSend` and `beforeSendTransaction` both `scrubSentryEvent`. Navigation breadcrumbs that record `location.href` are covered by the scrub's full-event walk. — **Reversibility:** costly — every integration turned on later widens what a third party receives, and each needs its own scrub proof.
- Corrected after research (221-RESEARCH.md, installed `@sentry/nextjs` 11.11.0), superseding the wording of the bullet above where they differ: `sendDefaultPii` does not exist in this SDK; use `dataCollection: { userInfo: false, urlQueryParams: false }` (drops every query param, including a PKCE `?code=`). `tracesSampleRate: 0` still enables spans, so leave it absent and filter out the `BrowserTracing` integration the nextjs client init always adds; also filter out `BrowserSession` (a session envelope per page load). Pin `traceLifecycle: 'static'` on the client too. Set `environment` explicitly from an inlined `VERCEL_ENV`, because the browser default is `'production'` and previews would be filed as production. Keep `GlobalHandlers` (uncaught browser errors are the point of the channel; the SCRB-01 arm covers them). URL fragments survive both the scrub and `urlQueryParams: false`; the app is PKCE-only, so a fragment carries no auth secret today: accepted residual, recorded in the ship CHANGELOG, not fixed here. — **Reversibility:** costly — each integration re-enabled later needs its own scrub proof.
- The browser needs the DSN. Exposing the DSN in the client bundle is inherent to the founder's choice (a); a Sentry DSN is a public ingest identifier by design (it authorises sending events, not reading them). — **Reversibility:** one-way — a DSN that has shipped in a public bundle stays public; the remedy is rotating the DSN in Sentry.
- The CSP `connect-src` in `next.config.ts` currently blocks any Sentry ingest host. The client channel must actually deliver (SC-3), so the CSP must admit the ingest origin derived from the DSN, added only when a DSN is set, following the existing Supabase-origin derivation and its contract test (`csp-connect-src-supabase-origin.contract.test.ts`). The `tunnel` alternative (a same-origin relay route) was considered and not chosen: it adds a public route handler that forwards arbitrary envelopes, which is new attack surface for no gain here. — **Reversibility:** costly — a security header change, pinned by contract tests.

### Decided autonomously
- [Scrub placement] Q: "Where does the details/hint drop live?" → Selected: "one arm in scrubSentryEvent, applied to extra.__serialized__ (and only there), so every direct site and every client event gets it at the last hop; the 16 direct sites are not re-routed through captureToSentry" — a function-local arm, removable in one edit.
- [Scrub placement] Q: "Drop or redact?" → Selected: "delete the details and hint keys (mirroring scrubSeamErrorForCapture, which omits them), guarded reads and writes per the Phase 209 contract, and a frozen or unwritable __serialized__ is rebuilt by the existing rebuild path, never thrown" — internal behaviour of a private helper.
- [Code layout] Q: "How does the browser init reach scrubSentryEvent?" → Selected: "move the scrub (scrubSentryEvent and its private helpers) into a client-safe module under src/lib (it imports only scrub-share-path and seam-redaction, neither server-only) and re-export it from src/instrumentation.ts so existing imports and tests keep working" — a file move with a re-export.
- [DSN source] Q: "Which env var does the browser read?" → Selected: "build-time inline of the existing SENTRY_DSN as NEXT_PUBLIC_SENTRY_DSN via next.config env (an explicit NEXT_PUBLIC_SENTRY_DSN wins if set), so no new Vercel variable is a founder step; no DSN means no client init and no CSP entry" — config wiring, one file.
- [Tests] Q: "How is SC-3 proved?" → Selected: "a vitest test that runs the client init against an in-memory transport, calls captureToSentry from a real use-client module (or the shared helper as a use-client module calls it), and asserts an envelope arrives with details/hint and a share token scrubbed; plus a static pin that the client init's beforeSend is scrubSentryEvent" — test-only.
- [SCRB-03] Q: "The callback already logs error_code since RESETFAILLOUD (#1375, 701e4d9c). What does this phase do?" → Selected: "add the missing gate: a callback test sending error_code=otp_expired with the email-change marker in next, asserting the console line carries the code and not error_description; prove it RED on a neutered copy of the branch (or on route.ts from before 701e4d9c), restore from byte backup; change route.ts only if the marker path does not log" — test-first, code change only if needed.
- [PROOF-01] Q: "How is RED shown?" → Selected: "neuter the named arm in a byte backup copy, run the gate, see RED with the arm named, cp back, cmp, GREEN; recorded verbatim in each plan SUMMARY" — process, no product effect.

### Claude's Discretion
- Plan split and wave order, provided SCRB-01's scrub lands no later than the client init (SC-2). One PR for the phase is acceptable since both land together.
- Exact sliced length for the callback log (existing code uses 64).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `scrubSentryEvent`, `scrubRecordStrings`, `guardedRead`, `rebuildScrubbed`, `buildWithheldEvent` in `src/instrumentation.ts`: the Phase 164/209 guarded walk.
- `scrubSeamErrorForCapture` (`src/lib/seam-redaction.ts`): the capture renderer that already omits `details`/`hint`.
- `captureToSentry` / `scrubCaptureInput` (`src/lib/sentry-capture.ts`): the chokepoint; dynamic `import("@sentry/nextjs")`, so in a browser with no init it is a silent no-op today.
- Real-SDK in-memory transport harness in `src/instrumentation.test.ts` (around the `transport: () => ({` block).
- `src/app/auth/callback/route.test.ts` test "Q: the verify-error branch logs error_code and error, never error_description" (uses `next=/pending-approval`, not the marker).

### Established Patterns
- Server init in `register()` pins `traceLifecycle: "static"`, drops console breadcrumbs, wires both `beforeSend` and `beforeSendTransaction`.
- CSP built in `next.config.ts` with a derived Supabase origin and a contract test.
- Comments carry phase/decision lineage; prose corrections are dated, not rewritten.

### Integration Points
- 16 direct `Sentry.captureException` sites (`grep -rn -a 'Sentry.captureException' src`, excluding tests).
- 19 non-test `"use client"` files that call `captureToSentry` or import `@sentry/*` (regenerate; this is a grep count, not a census).
- The `scrubSentryEvent` docblock says "SENTRY IS SERVER-ONLY IN THIS REPO"; it must be corrected (dated note) when the client init lands.

</code_context>

<specifics>
## Specific Ideas

- SC-6 PROOF-01 applies to all three gates.
- SC-5: the ship PR deletes `[209-SENTRY-DIRECT-CAPTURE-DETAILS]`, `[167.2.1-CLIENT-SENTRY-NOOP]` and `[219-CALLBACK-VERIFY-ERROR-LOG]` from `TODOS.md` and names them in the CHANGELOG entry, and fixes any pointer to them (for example the `scrubSentryEvent` docblock and the "Interim rule" readers).

</specifics>

<deferred>
## Deferred Ideas

- Source-map upload for browser stack traces (`withSentryConfig`), Session Replay and browser tracing: each would need its own scrub proof. Not booked; propose only if browser events prove unreadable.

</deferred>
