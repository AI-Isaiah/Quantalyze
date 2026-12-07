---
phase: 221-sentryscrub2-no-sentry-event-carries-postgrest-details-or-hi
plan: 04
subsystem: infra
tags: [sentry, browser, instrumentation-client, scrub, SCRB-02, PROOF-01]
requires: ["221-01", "221-03"]
provides:
  - "SCRB-02 browser half: src/instrumentation-client.ts, a guarded top-level Sentry.init whose beforeSend and beforeSendTransaction are the very scrubSentryEvent the server uses"
  - "SC-3 delivery proof: a captureToSentry call from a real use-client module (setStorageRecoveryFlag) produces a scrubbed event on an in-memory transport"
affects: [src/instrumentation-client.ts, src/instrumentation-client.test.ts, .env.example, src/lib/sentry-scrub.ts]
tech-stack:
  added: []
  patterns: ["Next instrumentation-client convention, no exports", "vi.mock of @sentry/nextjs aliased to the real @sentry/browser with an in-memory transport", "options-recording init wrapper for an exact option-set pin"]
key-files:
  created:
    - src/instrumentation-client.ts
    - src/instrumentation-client.test.ts
  modified:
    - .env.example
    - src/lib/sentry-scrub.ts
key-decisions:
  - "[SCRB-02] browser init option set is exactly dsn, environment, traceLifecycle static, dataCollection { userInfo false, urlQueryParams false }, an integrations filter, beforeBreadcrumb, beforeSend, beforeSendTransaction; the test pins the whole key set so an added option is a reviewed change"
  - "[SCRB-02] no onRouterTransitionStart export (it only feeds BrowserTracing), no trace sample rate or sampler, no Replay, no tunnel"
  - "[Claude's Discretion] the init guard is `if (dsn)` around one synchronous Sentry.init, with the literal process.env.NEXT_PUBLIC_SENTRY_DSN read into a const"
status: complete
metrics:
  duration: "~35 min"
  completed: 2026-11-27
commits: 2
plan_head_before: ce490f1532cc43638c8cf6eca558e9c56966d7e2
plan_head_after: a24240ec80ed27cff4d29aafcb2b5148a64d8f57
actuals:
  tokens: 4800
  tasks: 2
  commits: 2
---

# Phase 221 Plan 04: SCRB-02 browser half Summary

A browser `Sentry.init` now exists in `src/instrumentation-client.ts`, running the same `scrubSentryEvent` as the server for both `beforeSend` and `beforeSendTransaction`, so a `captureToSentry` call in a "use client" module reports instead of being a silent no-op, with no tracing, replay, session or query-string channel opened beside it.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 (tracer) | A captureToSentry call in a real use-client module produces a scrubbed event through the browser init | 83bc7c53c |
| 2 | The browser init opens no extra channel and runs the same scrub as the server, shown RED under five neuters | a24240ec8 |

Plan anchors: `node scripts/verify-plan-anchors.mjs <this plan>` printed `OK: 1 plan file(s), no stale claims.` (exit 0).

## What changed

- `src/instrumentation-client.ts` (new, no exports): reads the literal `process.env.NEXT_PUBLIC_SENTRY_DSN`; with no DSN it does nothing. With one it makes ONE synchronous `Sentry.init` call with `dsn`, `environment` (the literal `process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT`, else `development`), `traceLifecycle: "static"`, `dataCollection: { userInfo: false, urlQueryParams: false }`, an `integrations` filter dropping `BrowserTracing` and `BrowserSession`, `beforeBreadcrumb` nulling category `console`, and `beforeSend` and `beforeSendTransaction` both `scrubSentryEvent`. Every option carries a Phase 209 style reason comment.
- `src/instrumentation-client.test.ts` (new, jsdom project, not listed in `vitest.node-env.ts`): 11 cases in two describes, `[221 SCRB-02] a capture in browser code reaches Sentry through the client init` (2) and `[221 SCRB-02] the browser init opens no extra channel and runs the server's scrub` (9).
- `.env.example`: two commented reference lines `# NEXT_PUBLIC_SENTRY_DSN=` and `# NEXT_PUBLIC_SENTRY_ENVIRONMENT=` with a two-line comment, and "and instrumentation-client.ts (browser)" appended to the existing DSN comment line.
- `src/lib/sentry-scrub.ts`: a dated `CORRECTED 2026-11-27 ... a client init now exists` paragraph under the SERVER-ONLY docblock paragraph (comment only). The paragraph above stays as lineage.
- Not touched, as scoped: `register()`, `next.config.ts`, `vitest.node-env.ts`, the 19 use-client capture files, `error.tsx`, `global-error.tsx`. STATE.md untouched.

## PROOF-01 record (verbatim)

Byte backups lived in `<scratchpad>/221-04/` and were restored with `cp`, checked with `cmp`, and the GREEN rerun was taken before the next neuter.

### RED at HEAD (the module does not exist), Task 1

```
$ npx vitest run src/instrumentation-client.test.ts
 FAIL  |jsdom| src/instrumentation-client.test.ts [ src/instrumentation-client.test.ts ]
Error: Failed to resolve import "./instrumentation-client" from "src/instrumentation-client.test.ts". Does the file exist?
 Test Files  1 failed (1)
      Tests  no tests
```

After `src/instrumentation-client.ts` landed: `Test Files 1 passed (1), Tests 2 passed (2)`; with env-manifest: `Test Files 2 passed (2), Tests 4 passed (4)`.

### N1: comment out the Sentry.init call

Neuter (`src/instrumentation-client.ts` line 17): `Sentry.init({` replaced by `(void 0, {`. Result: `Tests  9 failed | 1 passed (10)`. RED names:

- a direct captureToSentry carries a share path as /factsheet-share/[token], never the token
- setStorageRecoveryFlag in a use-client module produces one tagged warning event
- a captured plain PostgREST object ships neither details nor hint
- a fetch breadcrumb URL carries no query string
- a navigation to a share URL with a PKCE code ships no token and no code
- beforeBreadcrumb returns null for console crumbs and the SAME object for every other category
- beforeSend and beforeSendTransaction ARE scrubSentryEvent, and no extra channel is configured
- the integrations filter drops BrowserTracing and BrowserSession and keeps the rest
- with no inlined environment the init reports development

The one survivor is "with no DSN the module calls Sentry.init zero times", which a neutered init cannot break. Restore: `cp <scratchpad>/221-04/instrumentation-client.ts.bak src/instrumentation-client.ts`, `cmp ...` printed `cmp exit=0`. GREEN rerun: `Test Files 1 passed (1), Tests 11 passed (11)`.

### N2: identity hooks (the SC-2 proof)

Neuter: `beforeSend: scrubSentryEvent, beforeSendTransaction: scrubSentryEvent,` replaced by `beforeSend: (e) => e, beforeSendTransaction: (e) => e,`. Result: `Tests  4 failed | 6 passed (10)`. RED names:

- beforeSend and beforeSendTransaction ARE scrubSentryEvent, and no extra channel is configured
- a captured plain PostgREST object ships neither details nor hint
- a navigation to a share URL with a PKCE code ships no token and no code
- a direct captureToSentry carries a share path as /factsheet-share/[token], never the token

So a client init without the scrub cannot pass. `cmp exit=0`. GREEN rerun: 11 passed (11).

### N3: delete the integrations option

Neuter: the two `integrations:` lines removed. Result: `Tests  3 failed | 8 passed (11)`. RED names:

- beforeSend and beforeSendTransaction ARE scrubSentryEvent, and no extra channel is configured (`AssertionError: expected [ 'beforeBreadcrumb', ...(6) ] to deeply equal [ 'beforeBreadcrumb', ...(7) ]`, the exact-key-set pin)
- on the live client BrowserSession is absent while Breadcrumbs and GlobalHandlers are present (`AssertionError: expected { name: 'BrowserSession', ...(2) } to be undefined`)
- the integrations filter drops BrowserTracing and BrowserSession and keeps the rest (`TypeError: registered(...).integrations is not a function`)

`cmp exit=0`. GREEN rerun: 11 passed (11).

### N4: delete the dataCollection option

Neuter: the `dataCollection: { userInfo: false, urlQueryParams: false },` line removed. Result: `Tests  3 failed | 8 passed (11)`. RED names and reasons:

- a navigation to a share URL with a PKCE code ships no token and no code (`expected '[[{"event_id":"ca2b2ae44ac941b8952501…' not to contain 'AUTHCODE-SENTINEL'`)
- a fetch breadcrumb URL carries no query string (`expected 'https://project.example.test/rest/v1/…' not to contain '?'`)
- beforeSend and beforeSendTransaction ARE scrubSentryEvent, and no extra channel is configured (`expected undefined to deeply equal { userInfo: false, …(1) }`)

`cmp exit=0`. GREEN rerun: 11 passed (11).

### N5: delete the two commented NEXT_PUBLIC_SENTRY lines from .env.example

Result, `src/__tests__/contracts/env-manifest.test.ts`: `Tests  1 failed | 1 passed (2)`, RED name `every literal process.env read in src/ is documented or allowlisted`, message `Undocumented env keys read in src/: NEXT_PUBLIC_SENTRY_DSN, NEXT_PUBLIC_SENTRY_ENVIRONMENT.` Restore with `cp` from `<scratchpad>/221-04/env.example.bak`, `cmp exit=0`, GREEN rerun: `Tests 2 passed (2)`.

## Verification

- `npx vitest run src/instrumentation-client.test.ts src/__tests__/contracts/env-manifest.test.ts src/lib/sentry-capture.test.ts src/lib/storage/cross-tab.test.ts src/instrumentation.test.ts`: `Test Files 5 passed (5), Tests 138 passed (138)`.
- `npm run typecheck`: exit 0. `npx eslint` on the three source files: 0 problems. `npm run lint`: 0 errors (4 pre-existing warnings in unrelated files; the planning hygiene checks all OK).
- Acceptance greps: init file present; one `import * as Sentry` and one `import { scrubSentryEvent }` line; `process.env.NEXT_PUBLIC_SENTRY_DSN` read once; one line each for the two `.env.example` references; one `a client init now exists`; `grep -c 'instrumentation-client' vitest.node-env.ts` prints 0; the Task 2 greps print 1, 2 and 1.

## Deviations from Plan

**1. [Rule 1 - Test shape] The fetch breadcrumb case needed a file-level fetch stub, not an in-case one.**
- **Found during:** Task 2.
- **Issue:** the orchestrator addendum asked for the fetch crumb through the SDK's own URL filtering. `Sentry.addBreadcrumb` bypasses `filterCollectedUrl` (it is applied in the fetch instrumentation handler), so the real fetch instrumentation had to run. `@sentry/core` is an external module that `vi.resetModules()` does not reset, so the SDK wraps the global fetch once per process; a fetch stubbed inside the case arrived after an earlier test's init had already wrapped the real one, and no crumb appeared.
- **Fix:** a stub fetch, presenting itself as native (the SDK instruments only a native-looking fetch), is installed at the top of the test file before any init. No network is touched. The case now goes RED under N4 (`urlQueryParams` removed) with the URL still carrying its `?`. Answer to the addendum: asserted through the real fetch instrumentation, not `addBreadcrumb`.
- **Files modified:** `src/instrumentation-client.test.ts`. **Commit:** a24240ec8.

**2. [Rule 1 - Test shape] The integrations case was split in two.**
- **Found during:** N3.
- **Issue:** with the `integrations` option deleted, the single case died on `integrations is not a function` before reaching the live-client BrowserSession assertion, so that assertion was never shown RED.
- **Fix:** the filter-function assertion and the live-client assertion are separate cases; under N3 the live case fails on `expected { name: 'BrowserSession', ...(2) } to be undefined`.
- **Commit:** a24240ec8.

**3. Test-file split across the two task commits.** Task 1's commit carries the delivery describe only; Task 2's adds the second describe, the sentinel constants it uses and the file-level fetch stub. Task 2's cases were first run against the finished init (GREEN) and shown RED through the five neuters above, as the plan specifies.

## Authentication gates

None.

## Known Stubs

None.

## Threat Flags

None. The new network surface (browser to the Sentry ingest origin) is the plan's own threat register; its CSP `connect-src` entry was plan 03.

## Notes for /gsd-ship's CHANGELOG (plan verification list)

- **Accepted residual (T-221-19):** URL fragments survive both `urlQueryParams: false` and the scrub, in `request.url` and navigation breadcrumbs. The app is PKCE-only (RESEARCH A5, an absence reading), so no fragment carries an auth secret.
- **Behaviour change on first deploy:** browser events start flowing from `GlobalHandlers` plus the 19 "use client" capture files, including SignupForm's `captureMessage` and both error boundaries. Sentry quota use and new-issue alerts rise; the existing alert rules are founder-side.
- **Stale rationale:** `error.tsx`'s and `global-error.tsx`'s lazy-import comment no longer keeps the SDK out of the bundle, because the init is now static. Plan 05 dates that note.
- **Bundle cost:** about 60 KiB gzip eager (RESEARCH A3, an esbuild proxy; plan 05's `next build` smoke measures the real bundler).
- **Declared test limit:** `@sentry/nextjs`'s own client wrapper (its BrowserTracing push, the Next frame normaliser, the redirect filter) is outside the test loop, which aliases `@sentry/nextjs` to `@sentry/browser`. `@sentry/browser` is imported only by the test, through `vi.importActual`, from the existing `node_modules`; no package was installed.

## Self-Check: PASSED

- FOUND: src/instrumentation-client.ts, src/instrumentation-client.test.ts, .env.example (two reference lines), src/lib/sentry-scrub.ts (correction paragraph).
- FOUND in history: 83bc7c53c, a24240ec8 (`git merge-base --is-ancestor` both succeed).
- `commits: 2` measured from `plan_head_before` to `plan_head_after` with `git rev-list --count`.
