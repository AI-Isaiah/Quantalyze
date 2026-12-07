# API Coverage — Sentry (`@sentry/nextjs` 11.11.0, installed; no version bump)

> Full coverage by default. Opt-outs are explicit, reasoned decisions. Phase 221 SENTRYSCRUB2 adds a browser client next to the existing server client. Every opt-out below comes from 221-CONTEXT.md (Client channel shape, the research-correction bullet, Deferred Ideas), and the plan that pins it is named. The browser-side list is repeated in 221-04-PLAN.md ("Sentry SDK coverage").

| capability | decision | reason |
|---|---|---|
| server Sentry.init (register() in src/instrumentation.ts) | INTEGRATE | existing; unchanged by this phase apart from importing the moved scrub (plan 01) |
| browser Sentry.init (src/instrumentation-client.ts) | INTEGRATE | CONTEXT Client channel shape, option (a); plan 04 |
| beforeSend and beforeSendTransaction = scrubSentryEvent, both runtimes | INTEGRATE | one shared scrub (CONTEXT [Code layout]); the details/hint arm (plan 01) and the browser identity pin (plan 04) |
| beforeBreadcrumb dropping console crumbs, both runtimes | INTEGRATE | Phase 209 CR-02 rule mirrored on the browser (plan 04) |
| traceLifecycle static, both runtimes | INTEGRATE | keeps beforeSendTransaction reachable; streamed spans bypass it (plan 04) |
| dataCollection (userInfo false, urlQueryParams false) on the browser | INTEGRATE | replaces the sendDefaultPii option this SDK lacks; drops IP inference and every URL query, a PKCE code included (plan 04) |
| explicit environment on the browser (inlined from VERCEL_ENV) | INTEGRATE | the browser default is "production"; plans 03 and 04 |
| captureException / captureMessage via existing call sites | INTEGRATE | existing callers (captureToSentry, the error boundaries, SignupForm, the 12 direct server sites); browser captures start reporting (plan 04) and every capture gets the details/hint arm (plan 01) |
| default browser integrations other than the two filtered below | INTEGRATE | kept by decision (the list is in 221-04-PLAN.md); GlobalHandlers is the point of the channel, and Console crumbs are dropped by beforeBreadcrumb |
| CSP connect-src entry for the DSN's ingest origin | INTEGRATE | CONTEXT CSP bullet; plan 03 |
| browser tracing (BrowserTracing integration, tracesSampleRate, tracesSampler) | OPT-OUT | CONTEXT: no browser tracing; a value of 0 still enables spans, so the keys are absent and the integration is filtered out (plan 04); each re-enabled integration needs its own scrub proof |
| release-health sessions (BrowserSession integration) | OPT-OUT | research-correction bullet: one session envelope per page load is an extra channel with no value here (plan 04) |
| Session Replay (replayIntegration and its sample rates) | OPT-OUT | explicitly out of scope (CONTEXT Phase Boundary and Deferred Ideas); Replay records the URL bar and would need its own scrub proof |
| tunnel (same-origin relay route) | OPT-OUT | considered and not chosen in CONTEXT: a public route handler forwarding arbitrary envelopes is new attack surface for no gain |
| withSentryConfig build plugin (source-map upload, release injection) | OPT-OUT | deferred in CONTEXT; propose only if browser stack traces prove unreadable |
| onRouterTransitionStart export | OPT-OUT | not needed: it only feeds BrowserTracing, which is filtered out (Next docs: instrumentation-client needs no exports) |
| sendDefaultPii | OPT-OUT | does not exist in the installed SDK; dataCollection is used instead |
| user feedback widget | OPT-OUT | explicitly out of scope: no product requirement in this phase |
| profiling | OPT-OUT | explicitly out of scope: no product requirement, and it is a further data channel |
| Sentry logs and metrics APIs | OPT-OUT | explicitly out of scope: console output stays in the Vercel logs (Phase 209 CR-02) |
| cron check-ins / monitors from the app SDK | OPT-OUT | explicitly out of scope: no scheduled-job change in this phase |
