---
phase: 221-sentryscrub2
slug: sentryscrub2-no-sentry-event-carries-postgrest-details-or-hi
status: secured
threats_total: 30
threats_closed: 23
threats_accepted: 7
threats_open: 0
asvs_level: 2
block_on: high
verified_at_sha: 5ecef6ba2d28551556b6f23f70bec9723fe0b783
audited: 2026-11-27
drift_subjects:
  - src/lib/sentry-scrub.ts
  - src/instrumentation.ts
  - src/instrumentation-client.ts
  - next.config.ts
  - src/lib/sentry-capture.ts
---

# Phase 221 SENTRYSCRUB2: Security Verification

Verdict: SECURED. 0 blocking threats open. Every `mitigate` threat was traced to a code symbol and, where the mitigation is behavioural, to a test that can fail. Every `accept` threat has its entry in the accepted-risks log below.

`asvs_level` and `block_on` are not set in `.planning/config.json`; this audit used L2 (mitigation at the correct boundary, not a bare grep) and the default `block_on: high`.

Audited at worktree HEAD `5ecef6ba2` (branch `gsd/phase-221-sentryscrub2`), after review rounds 1-3 and fix rounds 1-2. Read-only for source. I re-ran the six phase test files at this HEAD: `src/instrumentation.test.ts`, `src/instrumentation-client.test.ts`, `tests/integration/sentry-environment.test.ts`, `src/lib/sentry-capture.test.ts`, `src/app/auth/callback/route.test.ts`, `src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts`. Result: 6 files, 197/197 passed.

## Threat register (plans 01-05)

| Threat | Category | Sev | Disposition | Evidence (file:symbol) | Status |
|---|---|---|---|---|---|
| T-221-01 | Info disclosure (12+ direct captureException sites ship `details`/`hint`) | high | mitigate | `src/lib/sentry-scrub.ts:dropDetailsAndHint` (POSTGREST_DROP_KEYS), `dropPostgrestFields`, called from `scrubSentryEvent` (`armClean`, ANDed into `rootClean`). Both hooks wired in `src/instrumentation.ts:register` (beforeSend and beforeSendTransaction). Real-SDK case `instrumentation.test.ts` "SCRB-01: a direct captureException of a plain PostgREST object ships neither details nor hint"; browser twin in `instrumentation-client.test.ts`. | CLOSED |
| T-221-02 | DoS (beforeSend throws on frozen or getter-only `__serialized__`, event dropped) | medium | mitigate | `sentry-scrub.ts`: `guardedRead` on every read, `delete` in try with read-back, `cleanOrWithhold` and `withholdSlot` rebuild at the nearest writable parent (`__serialized__` at `extra`, else `extra` at the event), settle pass, then `buildWithheldEvent("root")`. Outer try/catch in `scrubSentryEvent` returns `buildWithheldEvent("caught")`. Guarded-edge cases at `instrumentation.test.ts` lines 889-1004 (frozen `__serialized__`, frozen nested, frozen extra, throwing non-configurable `details` getter, untouched-when-clean, deep-frozen root). | CLOSED |
| T-221-03 | Tampering (move changes what `register()` wires) | medium | mitigate | `src/instrumentation.ts:157-158` wires the imported `scrubSentryEvent` itself, and `:7` re-exports it. Identity pin `instrumentation.test.ts` "SCRB-01: both registered hooks and the re-export are the one function" uses `toBe`. Text pin `tests/integration/sentry-environment.test.ts` green. Note: the plan's "register() byte-unchanged" gate was superseded by review fixes that added options to `register()` (WR-01, WR-03, SFH-M1). The threat's intent, one shared function and no copy, holds and is pinned. | CLOSED |
| T-221-04 | Info disclosure (a PostgREST object in a caller's own `extra`) | low | accept | Accepted-risk log AR-1. Narrowed by round-1 WR-02: nested `__serialized__` objects are now covered. Documented in `sentry-scrub.ts` `dropPostgrestFields` docblock and `sentry-capture.ts` docblock. Spot check: no non-test `extra:` literal in `src/` carries `details` or `hint`. | ACCEPTED |
| T-221-05 | Info disclosure (`error_description` reaches Vercel logs) | medium | mitigate | `src/app/auth/callback/route.ts:207-216`: the route reads only `error` and `error_code`. `error_description` appears in no code path (comment only). Cases S and Q in `route.test.ts` assert the sentinel `secret-desc` is absent from every console.error call. | CLOSED |
| T-221-06 | Repudiation (failed email-change verify leaves no trace) | medium | mitigate | `route.ts:210-217`: the `console.error` runs before the GR1-MD-01 marker redirect at `:224-232`. Case S asserts the marker redirect AND exactly one `[line, "otp_expired", "access_denied"]` call (anti-vacuity). | CLOSED |
| T-221-07 | Tampering (attacker-chosen `error_code` floods or forges logs) | low | accept | Accepted-risk log AR-2. Bounded by `.slice(0, 64)` at `route.ts:214-215`, passed as separate console.error arguments. Case T pins the 64-character cut. | ACCEPTED |
| T-221-08 | Tampering (DSN env value injects a CSP directive, keyword or wildcard) | high | mitigate | `next.config.ts:sentryIngestUrl` (new URL in try, http/https only, hostname must pass `DERIVED_CSP_HOST` = `/^[a-z0-9.-]+$/`), `usableSentryDsn`, `withConfiguredSentryOrigin` (appends `url.origin` only, one candidate, nothing else concatenated). The same hostname check guards the inlined `env` value (`sentryBuildDsn`). Contract test file: injection rows for `;`, `%27`, `,`, `*` and ftp, expecting the literal CSP. | CLOSED |
| T-221-09 | Info disclosure (DSN public key copied into the CSP header) | low | mitigate | `withConfiguredSentryOrigin` appends `url.origin` (scheme, host, port) only. Contract case "the CSP gains exactly its ingest origin and never the public key" asserts `not.toContain("publickey")`. Real-build corroboration: worktree `.next/routes-manifest.json` has `publickey@` count 0 and `connect-src ... https://o0.ingest.sentry.invalid`. | CLOSED |
| T-221-10 | Elevation (CSP widened when no DSN is configured) | medium | mitigate | `withConfiguredSentryOrigin` returns `csp` unchanged when `usableSentryDsn()` is null. Contract `beforeEach` unsets both DSN variables, so the existing literal cases run DSN-free and assert byte-identity. Case "no DSN at all does not warn" and CSP literal. | CLOSED |
| T-221-11 | Spoofing / DoS (public DSN used to forge or flood events) | low | accept | Accepted-risk log AR-3. CONTEXT decision, one-way: a DSN authorises sending only; Sentry-side rate limits, inbound filters and rotation are the remedy. | ACCEPTED |
| T-221-12 | Repudiation (preview browser events filed as production) | medium | mitigate | `next.config.ts:262-265` inlines `NEXT_PUBLIC_SENTRY_ENVIRONMENT` as `VERCEL_ENV ?? "development"` whenever a usable DSN is inlined. `src/instrumentation-client.ts:24` reads it. Contract case asserts `"preview"` for a preview build. | CLOSED |
| T-221-13 | Info disclosure (browser init shipped without the scrub: share token in `request.url` and navigation breadcrumbs) | high | mitigate | `src/instrumentation-client.ts:46-47`: `beforeSend` and `beforeSendTransaction` are `scrubSentryEvent`, imported statically (`:2`), so the init cannot ship without it. Test pins them with `toBe` (`instrumentation-client.test.ts:147`). Case "a navigation to a share URL with a PKCE code" asserts `/factsheet-share/[token]` present and the token absent. Real-build corroboration: `event content withheld` marker present in `.next/static` (1 chunk). | CLOSED |
| T-221-14 | Info disclosure (PKCE `?code=` and other query secrets in `request.url`, referrer, breadcrumb URLs) | high | mitigate | `instrumentation-client.ts:33`: `dataCollection: { userInfo: false, urlQueryParams: false }`. Exact-equality options pin. pushState case asserts `AUTHCODE-SENTINEL` absent while the navigation breadcrumb and `request.url` are present. Fetch-breadcrumb case asserts no query string. | CLOSED |
| T-221-15 | Info disclosure (details or hint in a browser capture or an unhandled rejection of a plain object) | high | mitigate | The SCRB-01 arm runs inside the same `scrubSentryEvent` hook the browser init registers. Case "a captured plain PostgREST object ships neither details nor hint" runs on the real browser SDK and asserts `code` is kept (anti-vacuity). Nested walk (WR-02) covers a wrapped rejection reason. | CLOSED |
| T-221-16 | Info disclosure (extra channels: span streaming, trace headers, sessions, Replay) | medium | mitigate | `instrumentation-client.ts`: no `tracesSampleRate` or `tracesSampler`, no Replay, no tunnel, `traceLifecycle: "static"` (`:28`), integrations filter drops `BrowserTracing` and `BrowserSession` (`:40-41`). Options-key pin (`instrumentation-client.test.ts:147`) fails on any added option. Residual IN-03 (LOW): the filter's names are pinned on a synthetic list plus a live `@sentry/browser` client, not the real `@sentry/nextjs` client wrapper. Declared test limit; not a leak. | CLOSED |
| T-221-17 | Info disclosure (console breadcrumbs copy seam log lines that keep details/hint) | medium | mitigate | `instrumentation-client.ts:44` `beforeBreadcrumb` returns null for `category === "console"`. Pinned: null for console, same object for every other category. Server twin at `instrumentation.ts:151`, case "CR-02". | CLOSED |
| T-221-18 | Repudiation (browser events filed as production from previews) | medium | mitigate | `instrumentation-client.ts:24` plus `next.config.ts:262-265`. Wire-level assertion `expect(event.environment).toBe("preview")` on the captured envelope in the client cases. | CLOSED |
| T-221-19 | Info disclosure (URL fragment in `request.url` and navigation breadcrumbs) | low | accept | Accepted-risk log AR-4. App is PKCE-only (RESEARCH A5, an absence reading). Recorded in 221-04-SUMMARY for the ship CHANGELOG and in the runbook Scrub row (fragments not scrubbed). | ACCEPTED |
| T-221-20 | Info disclosure (DSN readable in the public bundle) | low | accept | Accepted-risk log AR-5. Decided, one-way (CONTEXT): a DSN authorises sending only; rotation in Sentry is the remedy. Comment at `next.config.ts` above `env:` states it. | ACCEPTED |
| T-221-21 | Info disclosure (server-only instrumentation module pulled into the browser bundle) | medium | mitigate | `instrumentation-client.ts` imports only `@sentry/nextjs` and `@/lib/sentry-scrub` (which imports `@/lib/scrub-share-path`, no SDK). Evidence from a real build: `grep -rl "soft-skip features DISABLED" .next/static` returns 0 files in the worktree `.next`, which I re-ran. Plan 05 recorded the same reading. | CLOSED |
| T-221-22 | Info disclosure (production build whose browser init ships without the scrub) | high | mitigate | The scrub's marker text is in `.next/static` (I re-ran the grep: 1 file); the DSN host string is in `.next/static` (2 files). Identity pin and the plan-04 neuter cases back it. | CLOSED |
| T-221-23 | Info disclosure (DSN public key copied into the CSP header, build level) | low | mitigate | `publickey@` absent from `.next/routes-manifest.json` (re-ran: 0). The `/(.*)` header's `connect-src` carries the ingest origin only. | CLOSED |
| T-221-24 | Tampering (stale "no browser Sentry" claims lead a future change to skip the browser scrub) | medium | mitigate | Dated `CORRECTED 2026-11-27 (Phase 221 SENTRYSCRUB2)` notes present in `src/app/error.tsx:26`, `src/app/global-error.tsx:24`, `src/app/api/keys/feeds/route.ts:63`, `route.test.ts:401`, `sentry-scrub.ts` docblock (`scrubSentryEvent`), and `docs/runbooks/sentry-triage.md` rows 14-16 and line 19. Residual IN-04 (LOW): `src/lib/analytics-schemas.ts:55` still says "the only Sentry init in the repo", about console integration only; recorded in REVIEW, not a threat. | CLOSED |
| T-221-25 | Repudiation (build did not see `SENTRY_DSN`, browser channel silently off) | medium | mitigate | Post-deploy manual check handed to /gsd-ship (221-05-SUMMARY "Manual post-deploy check"). Runbook Browser DSN row says "after setting the variable, redeploy". Strengthened by review SFH-M1: `src/instrumentation.ts:122-131` warns once in production when `SENTRY_DSN` is set and `NEXT_PUBLIC_SENTRY_DSN` is not (tested, no DSN fragment in the message), and SFH-M2: `next.config.ts:234-241` warns at build when a DSN is set but unusable. Note: the manual post-deploy check itself is a ship-time action and has not run yet. | CLOSED |

### Review-added threats (surfaced by review rounds 1-3, not in any plan's register)

These were found after the plans were written, so they carry no plan threat ID. Rows are listed here so the register is complete.

| Threat | Category | Sev | Disposition | Evidence (file:symbol) | Status |
|---|---|---|---|---|---|
| R-WR01 (round-1 WR-01, fixed) | Info disclosure (server error events carry the raw request query: `/auth/callback?token_hash=`) | medium | mitigate | `src/instrumentation.ts:172` `dataCollection: { urlQueryParams: false }` and `:327` `extra.path = scrubSharePath(request.path.split("?")[0])`. Tests "WR-01: onRequestError's extra.path carries no query string" and "WR-01: the registered dataCollection keeps the query out of request.url and query_string" (anti-vacuity: path kept, non-masked `probe` key). | CLOSED |
| R-WR03 (round-2 WR-03, fixed) | Info disclosure (sampled server transactions carry Next's raw `http.target` span attribute) | medium | mitigate | `src/instrumentation.ts:stripSpanUrlQuery` (cuts `http.target`, `http.url`, `url.full` at `?`, deletes `url.query`; on any failure returns the span with an empty attribute map) wired at `:162` as `beforeSendSpan: Sentry.withStaticSpan(...)`, which the SDK honours under `traceLifecycle: "static"`. Tests "WR-03: a sampled transaction's span URL attributes carry no query string" and "...ships with none, never with the query". `beforeSendTransaction: scrubSentryEvent` still runs afterwards. | CLOSED |
| R-WR02 (round-1 WR-02, fixed) | Info disclosure (a wrapped PostgREST object under a nested key of `__serialized__`) | medium | mitigate | `sentry-scrub.ts:dropDetailsAndHint` recurses to `POSTGREST_DROP_MAX_DEPTH = 3` (the SDK normalise depth), fail-closed on an unreadable slot. Tests "WR-02: a PostgREST error wrapped under a nested key" and "WR-02: a frozen nested object ... rebuilt without them". The round-2 review (IN-07) notes the `inner` probe is vacuous, but `error.details` at level 1 still bites. | CLOSED |
| R-IN09 (round-3 IN-09) | Info disclosure (a same-origin `Referer` carrying `?t=` ack token ships in `request.headers.referer` and span attribute `http.request.header.referer`) | low | accept | Accepted-risk log AR-6. Value is a one-time alert-ack capability, not an account-takeover token; auth flows and path tokens ruled out in the round-3 review. | ACCEPTED |
| R-IN10 (round-3 IN-10) | Info disclosure (root transaction name carries the raw query if a pages-router `/_error` exists) | low | accept | Accepted-risk log AR-7. Latent: this build has no pages `_error` (round-3 review, build manifest lists `/500` only). Re-open if one is ever added. | ACCEPTED |

Counts: 25 plan threats (20 mitigate, all CLOSED; 5 accept, all ACCEPTED) plus 5 review-added rows (3 CLOSED, 2 ACCEPTED). Total 30 rows: 23 CLOSED, 7 ACCEPTED, 0 OPEN.

## Accepted-risks log

| ID | Threat | Risk accepted | Why acceptable | Owner and re-open trigger |
|---|---|---|---|---|
| AR-1 | T-221-04 | `details` or `hint` passed in a caller's own `extra` (not under `__serialized__`) still ships. | Decided in CONTEXT. No non-test capture site read passes such an `extra`. The nested `__serialized__` half was closed by round-1 WR-02. | Re-open if a capture site adds `details` to `extra`. The docblocks in `sentry-scrub.ts` and `sentry-capture.ts` state the limit. |
| AR-2 | T-221-07 | A CR or LF inside the 64 characters of `error_code` or `error` can write into our own log store. | Low impact in our own Vercel log store. The value is cut to 64 and passed as a separate argument. `route.ts` unchanged by CONTEXT decision [SCRB-03]. | None. |
| AR-3 | T-221-11 | The public DSN could be used to send forged or flood events to our Sentry project. | CONTEXT one-way decision: a DSN authorises sending only. Sentry rate limits and inbound filters apply. | Rotate the DSN in Sentry if abused. |
| AR-4 | T-221-19 | URL fragments survive both `urlQueryParams: false` and the scrub in browser `request.url` and navigation breadcrumbs. | The app is PKCE-only (RESEARCH A5), so no fragment carries an auth secret. This is an absence reading, not a measurement. | Re-open if an implicit-flow or hash-token flow is introduced. In the ship CHANGELOG and the runbook. |
| AR-5 | T-221-20 | The DSN is readable in the public browser bundle. | A DSN authorises sending only. CONTEXT one-way decision. | Rotate the DSN in Sentry. |
| AR-6 | R-IN09 | The same-origin `Referer` of the alert-ack confirm page (`/api/alerts/ack?id=..&t=..`) reaches Sentry on transactions and error events. | LOW per the round-3 review: the token is a one-time ack capability for one alert and allows only marking it acknowledged. The window was not measured. | Fix is a route-scoped `Referrer-Policy: no-referrer` for `/api/alerts/ack` (smaller) or a referer query cut in `stripSpanUrlQuery`. Recorded in REVIEW only, per the TODOS rule for LOW items. |
| AR-7 | R-IN10 | The root transaction name can carry the raw query for a `GET /_error` root span. | Latent: no pages-router `_error` in this build. | Re-open if a pages `_error` is added. |

## Unregistered flags

SUMMARY `## Threat Flags` sections: all five plans report "None". That was accurate to each plan's own diff. The review rounds then found new surface that no plan registered: the server query channels (R-WR01, R-WR03), the nested PostgREST shape (R-WR02), and the Referer header (R-IN09). All four are now carried in the review-added table above. All are fixed or accepted, so none is an open `unregistered_flag`.

## Informational findings (not threats, recorded for completeness)

- IN-01 (LOW, partly fixed by SFH-M2): an explicit empty `NEXT_PUBLIC_SENTRY_DSN` still falls through to `SENTRY_DSN`, so the browser channel has no browser-only off switch. Not a disclosure.
- IN-03 (LOW): BrowserTracing removal is pinned by a synthetic list, not the real `@sentry/nextjs` client defaults. Declared test limit; no test or build check proves the name on the real client.
- IN-08 (LOW): the SFH-M1 startup line's remedy text is imprecise when `SENTRY_DSN` is set but unusable. The build warning names the real cause.
- Whole-phase test limits stated by the reviewers and unchanged: no real `next start` or Vercel request was driven; the header set of a real platform request was not enumerated (the Referer finding is why this matters).

## Audit notes

- Row arithmetic: 30 rows = 25 plan threats + 5 review-added rows. CLOSED 23 (20 plan + R-WR01, R-WR02, R-WR03). ACCEPTED 7 (T-221-04, 07, 11, 19, 20, R-IN09, R-IN10). OPEN 0.
- The only unexecuted item is the ship-time manual post-deploy check (T-221-25, RESEARCH A1): confirm on the deployed preview and production that a browser event reaches Sentry with `environment` set and no query string. The mitigation the plan declared (the hand-off, the runbook row, plus the SFH-M1 and SFH-M2 warnings) is present in code and docs.
- Local build evidence (`.next/` in the worktree, built with a fake `.invalid` DSN) is a corroboration of plan 05's smoke, not a CI artefact.
