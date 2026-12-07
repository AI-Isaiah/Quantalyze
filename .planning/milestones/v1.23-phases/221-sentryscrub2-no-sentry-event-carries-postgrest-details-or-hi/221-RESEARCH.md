# Phase 221: SENTRYSCRUB2 - Research

**Researched:** 2026-11-26
**Domain:** Sentry event scrubbing (server + browser), Next.js 16 `instrumentation-client`, CSP `connect-src`, auth-callback logging
**Confidence:** HIGH on in-repo mechanics and SDK behaviour (read and run this session); MEDIUM on two build-time facts that need one `next build` smoke (A2, A3)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Client channel shape (SCRB-02)**
- Option (a) of `[167.2.1-CLIENT-SENTRY-NOOP]`: a client `Sentry.init` in `src/instrumentation-client.ts` (the Next.js convention; read `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation-client.md` first). The TODOS entry said the founder chooses between (a) and (b); the founder-booked ROADMAP goal (2026-11-23) states "browser code gets a client `Sentry.init` running the same scrub", so (a) is the recorded choice, not a decision this discuss makes. — **Reversibility:** costly — once browser events flow, issue history, alert rules and the CSP all depend on the channel; removing it is a coordinated change.
- The browser init opens no extra URL channel: no Session Replay, no browser tracing integration and `tracesSampleRate` 0 (or tracing integration absent), `sendDefaultPii` false, console breadcrumbs dropped exactly as the server init does (`beforeBreadcrumb` drops `category === "console"`), `beforeSend` and `beforeSendTransaction` both `scrubSentryEvent`. Navigation breadcrumbs that record `location.href` are covered by the scrub's full-event walk. — **Reversibility:** costly — every integration turned on later widens what a third party receives, and each needs its own scrub proof.
- The browser needs the DSN. Exposing the DSN in the client bundle is inherent to the founder's choice (a); a Sentry DSN is a public ingest identifier by design (it authorises sending events, not reading them). — **Reversibility:** one-way — a DSN that has shipped in a public bundle stays public; the remedy is rotating the DSN in Sentry.
- The CSP `connect-src` in `next.config.ts` currently blocks any Sentry ingest host. The client channel must actually deliver (SC-3), so the CSP must admit the ingest origin derived from the DSN, added only when a DSN is set, following the existing Supabase-origin derivation and its contract test (`csp-connect-src-supabase-origin.contract.test.ts`). The `tunnel` alternative (a same-origin relay route) was considered and not chosen: it adds a public route handler that forwards arbitrary envelopes, which is new attack surface for no gain here. — **Reversibility:** costly — a security header change, pinned by contract tests.

**Decided autonomously**
- [Scrub placement] "one arm in scrubSentryEvent, applied to extra.__serialized__ (and only there), so every direct site and every client event gets it at the last hop; the 16 direct sites are not re-routed through captureToSentry" — a function-local arm, removable in one edit.
- [Scrub placement] "delete the details and hint keys (mirroring scrubSeamErrorForCapture, which omits them), guarded reads and writes per the Phase 209 contract, and a frozen or unwritable __serialized__ is rebuilt by the existing rebuild path, never thrown" — internal behaviour of a private helper.
- [Code layout] "move the scrub (scrubSentryEvent and its private helpers) into a client-safe module under src/lib (it imports only scrub-share-path and seam-redaction, neither server-only) and re-export it from src/instrumentation.ts so existing imports and tests keep working" — a file move with a re-export.
- [DSN source] "build-time inline of the existing SENTRY_DSN as NEXT_PUBLIC_SENTRY_DSN via next.config env (an explicit NEXT_PUBLIC_SENTRY_DSN wins if set), so no new Vercel variable is a founder step; no DSN means no client init and no CSP entry" — config wiring, one file.
- [Tests] "a vitest test that runs the client init against an in-memory transport, calls captureToSentry from a real use-client module (or the shared helper as a use-client module calls it), and asserts an envelope arrives with details/hint and a share token scrubbed; plus a static pin that the client init's beforeSend is scrubSentryEvent" — test-only.
- [SCRB-03] "add the missing gate: a callback test sending error_code=otp_expired with the email-change marker in next, asserting the console line carries the code and not error_description; prove it RED on a neutered copy of the branch (or on route.ts from before 701e4d9c), restore from byte backup; change route.ts only if the marker path does not log" — test-first, code change only if needed.
- [PROOF-01] "neuter the named arm in a byte backup copy, run the gate, see RED with the arm named, cp back, cmp, GREEN; recorded verbatim in each plan SUMMARY" — process, no product effect.

### Claude's Discretion
- Plan split and wave order, provided SCRB-01's scrub lands no later than the client init (SC-2). One PR for the phase is acceptable since both land together.
- Exact sliced length for the callback log (existing code uses 64).

### Deferred Ideas (OUT OF SCOPE)
- Source-map upload for browser stack traces (`withSentryConfig`), Session Replay and browser tracing: each would need its own scrub proof. Not booked; propose only if browser events prove unreadable.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| SCRB-01 | A direct `Sentry.captureException` of a plain object carrying PostgREST `details` and `hint` produces an envelope with neither, proven by a real-SDK envelope test. | Section "Q1/Q2": SDK serialisation measured (both builds put the whole object in `extra.__serialized__`); arm design on the existing guarded walk; harness extension in `[209 CR-01/CR-02]` describe; RED is the unmodified HEAD. |
| SCRB-02 | A `captureToSentry` call in a `"use client"` module produces an event that passes the same scrub as a server event, and no build ships a client `Sentry.init` without that scrub in its `beforeSend`. | Sections "Q3-Q6": client-safe module move, `instrumentation-client.ts` options (corrected for SDK 11.11), jsdom harness (browser SDK via `vi.mock` aliasing), env inlining, CSP derivation, census/pin touch points. |
| SCRB-03 | The auth callback's GoTrue error branch logs the `error_code` value, sliced short, and never logs `error_description`. | Section "Q7": `route.ts:207-216` already logs on the marker path before the marker redirect; the phase adds the missing marker-path gate; RED via neutered byte-backup copy. |
</phase_requirements>

## Summary

Phase 221 is three small changes with one large blast radius. SCRB-01 is one function-local arm in the existing guarded scrub walk. SCRB-03 is a test-only gate, because `src/app/auth/callback/route.ts` already logs `error_code` on the marker path (lines 207-216, before the marker redirect at 226) since commit `701e4d9ca`. SCRB-02 is the real work: a browser `Sentry.init`, a build-time DSN inline, a CSP entry, and the first browser events this app has ever sent.

**Five premises in CONTEXT/TODOS do not survive measurement against the installed SDK (`@sentry/nextjs` 11.11.0) and the planner must act on them:**
1. **`sendDefaultPii` does not exist in 11.11.0.** `grep -rl sendDefaultPii` across `@sentry/core|browser|react|nextjs` returns nothing. Its replacement is `dataCollection` (`userInfo`, `urlQueryParams`, ...). The browser init must set `dataCollection: { userInfo: false, urlQueryParams: false }`; a literal `sendDefaultPii: false` is a dead key that type-checks nowhere and does nothing.
2. **With SDK defaults a PKCE auth `?code=` and a URL fragment reach the event, and `scrubSentryEvent` does not touch them.** Measured through the real browser SDK + the real `scrubSentryEvent`: `request.url` and the navigation breadcrumb carried `/auth/callback?code=AUTHCODE123&access_token=[Filtered]&token_hash=[Filtered]#access_token=HASHTOK`. The SDK's own denylist filters `access_token`/`token_hash` (substring `token`) but NOT `code`. `dataCollection.urlQueryParams: false` removed all query params (measured). Fragments survive both (see Open Question 2).
3. **`tracesSampleRate: 0` is not "tracing off".** `hasSpansEnabled` is `options.tracesSampleRate != null || !!options.tracesSampler`, so `0` enables the span machinery. Leave the key absent and also drop the `BrowserTracing` integration, which `@sentry/nextjs`'s client `init` always pushes into the defaults.
4. **The browser event's `environment` defaults to `"production"`** (measured envelope header from the real browser SDK; the `@sentry/nextjs` client falls back to `NODE_ENV`, which is `"production"` on every `next build` including Vercel previews). Preview browser events would be filed as production and would be selected by every `environment:production` query in this repo. The init must set `environment` explicitly.
5. **`@sentry/nextjs` under vitest resolves to the SERVER build, even in the jsdom project** (measured: integrations list was Node's `Http, Postgres, ...`; `replayIntegration` undefined). A test that calls `init` from `@sentry/nextjs` does not exercise the browser SDK. The harness must alias `@sentry/nextjs` to `@sentry/browser` (measured working, see Code Examples).

Also measured: "16 direct sites" is a **grep-line count** (16 lines contain `Sentry.captureException`); 2 of them are comment lines, so there are **14 real call sites**, of which `instrumentation.ts` (`onRequestError`, already scrubbed) and `sentry-capture.ts` (the chokepoint itself) are not bypass sites, leaving **12 sites that bypass `scrubCaptureInput`**. The 19 `"use client"` capture files regenerate as 19.

**Primary recommendation:** Plan A (scrub arm + file move, SCRB-01) and Plan B (callback test, SCRB-03) run in wave 1; Plan C (client init + env inline + CSP + census touch points + pointer fixes, SCRB-02) runs in wave 2 depending on A. Ship as one PR. No new package.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Last-hop `details`/`hint` drop | Shared lib (`src/lib/sentry-scrub.ts`, runs in `beforeSend`) | API / Backend + Browser | One function runs in both runtimes; the SDK calls it just before the envelope is serialised. |
| Browser SDK init | Browser / Client (`src/instrumentation-client.ts`) | — | Next runs it after HTML load, before hydration. |
| DSN to browser | Frontend Server (build step: `next.config.ts` `env`) | Browser | Inlined at `next build`; the browser only sees the string. |
| CSP `connect-src` for the ingest origin | Frontend Server (`next.config.ts` `headers()`) | Browser (enforces) | Header is built server-side per response; the browser blocks a fetch the header does not admit. |
| Callback error-code log | API / Backend (`/auth/callback` route handler) | — | Server-side route; log goes to Vercel logs. |
| Event ingest | Third party (Sentry EU region `de.sentry.io`, per `docs/runbooks/sentry-triage.md`) | — | Trust boundary: anything in the envelope leaves our infrastructure. |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@sentry/nextjs` | 11.11.0 installed (`^11.8.0` in `package.json`) `[VERIFIED: node_modules/@sentry/nextjs/package.json "version": "11.11.0"]` | Server + browser SDK | Already the only Sentry dependency; STACK research for v1.22 says "Add nothing" `[VERIFIED: .planning/research/v1.22/STACK.md:75]`. |

`npm view @sentry/nextjs version` returns 11.19.0 `[VERIFIED: npm registry, run this session]`. **Do not bump in this phase**: every measurement below is against 11.11.0 and a bump is a separate decision.

### Supporting
None. `@sentry/browser` and `@sentry/core` are transitive; the test harness imports `@sentry/browser` through `vi.importActual` (a phantom dependency in a test only). If a lint rule or reviewer objects, the fallback is `vi.importActual("@sentry/react")`, which re-exports the browser SDK `[VERIFIED: node_modules/@sentry/nextjs/build/esm/index.client.js: "export * from '@sentry/react';"]`.

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `import * as Sentry from "@sentry/nextjs"` in the client init | `@sentry/browser` directly | About half the bytes (see Q4) but it is not a direct dependency (adding one contradicts "Add nothing") and `captureToSentry`/`error.tsx` call `import("@sentry/nextjs")`; both share the global carrier so it would work, but it is a second decision. Not recommended here. |
| `dataCollection.urlQueryParams: false` | Add `code` to a custom key denylist | Denylist keeps other params (`?next=`, `?from=`) in events; `false` is total and one line. |

**Installation:** none.

## Package Legitimacy Audit

No external package is installed or added by this phase. `@sentry/nextjs` is already a direct dependency; `@sentry/browser` is imported only inside one test via `vi.importActual` and is already in `node_modules` (resolved version 11.11.0 `[VERIFIED: node_modules/@sentry/browser/package.json]`). Gate not applicable.

**Packages removed due to [SLOP] verdict:** none. **Packages flagged [SUS]:** none.

## Architecture Patterns

### System Architecture Diagram

```
 BROWSER (after HTML, before hydration)                         SERVER (Vercel)
 ┌────────────────────────────────────────────┐                ┌──────────────────────────────┐
 │ src/instrumentation-client.ts              │                │ next.config.ts               │
 │  dsn = process.env.NEXT_PUBLIC_SENTRY_DSN ─┼─ inlined at ───┤  env: { NEXT_PUBLIC_SENTRY_DSN│
 │  if (!dsn) → no init (no events, no CSP)   │   next build   │   = explicit || SENTRY_DSN }  │
 │  Sentry.init({ beforeSend,                 │                │  headers(): CSP connect-src   │
 │     beforeSendTransaction = scrubSentryEvent│               │   + withConfiguredSentryOrigin│
 │     beforeBreadcrumb drops "console", ...})│                └──────────────┬───────────────┘
 └───────┬──────────────────────┬─────────────┘                               │ CSP header per response
         │                      │                                              ▼
  "use client" modules   window.onerror / unhandledrejection        browser enforces connect-src
  captureToSentry() ──►  (GlobalHandlers, default integration)       (Sentry ingest origin admitted
  error.tsx / global-error.tsx  import("@sentry/nextjs")              only when a DSN is set)
         │                      │
         └──────────┬───────────┘
                    ▼
   SDK builds event: non-Error plain object → extra.__serialized__ = whole object
                    ▼
   beforeSend = scrubSentryEvent (src/lib/sentry-scrub.ts, shared)
     1. NEW arm: delete details/hint from extra.__serialized__ (guarded; rebuild if unwritable)
     2. existing walk: share-token path scrub on every string, rebuild/withhold on failure
                    ▼
   transport (fetch, keepalive) ──► https://oNNN.ingest.<region>.sentry.io  (third party)

 SERVER path (unchanged wiring): src/instrumentation.ts register() → same scrubSentryEvent
 12 direct Sentry.captureException sites → SDK → scrubSentryEvent (now drops details/hint)

 AUTH CALLBACK (SCRB-03, independent): GET /auth/callback?error&error_code
   → console.error(line, error_code.slice(0,64), error.slice(0,64))  [already present]
   → marker `email_change=confirmed` in `next` → redirect to Account tab
```

### Recommended Project Structure
```
src/
├── lib/sentry-scrub.ts            # NEW: scrubSentryEvent + private helpers moved from instrumentation.ts (client-safe)
├── instrumentation.ts             # imports + re-exports scrubSentryEvent; register()/onRequestError unchanged
├── instrumentation-client.ts      # NEW: browser init, no exports required
└── instrumentation-client.test.ts # NEW (jsdom project; do NOT add to vitest.node-env.ts)
```

### Pattern 1: scrub arm inside the existing guarded walk (SCRB-01)
**What:** before `scrubRecordStrings(event, ctx)`, run a guarded pass that deletes `details` and `hint` from `event.extra.__serialized__` using only `guardedRead`, a try/catch'd `delete`, and a read-back; if the container is not writable, go through `cleanOrWithhold`/`withholdSlot` and then drop the keys from the rebuilt (always writable) copy.
**When to use:** every event, both runtimes. A no-op when `extra` or `__serialized__` is absent (the existing frozen-`extra` cases assert `out.extra` equals exactly `{ path: PLACEHOLDER, scrub_rebuilt: "0" }`; the arm must not add keys or write when there is nothing to drop).
**Example:** see Code Examples.

### Pattern 2: client init mirrors the server init's guards
`traceLifecycle: "static"` (the type docs say the default is `'stream'` `[VERIFIED: node_modules/@sentry/core/build/types/types/options.d.ts:314-315 "(`traceLifecycle: 'stream'`, the default)"]`, and streamed spans never reach `beforeSendTransaction`), the same console-drop `beforeBreadcrumb`, both hooks bound to `scrubSentryEvent`.

### Anti-Patterns to Avoid
- **Editing `register()`'s `Sentry.init({...})` text.** `tests/integration/sentry-environment.test.ts:35-45` reads `src/instrumentation.ts` as text and asserts `/Sentry\.init\([\s\S]*?environment\s*:/` and `/process\.env\.VERCEL_ENV/`. Extracting an options builder out of `register()` turns that pin red. Leave `register()` as is; only change what the `scrubSentryEvent` import points at.
- **Calling `init` from `@sentry/nextjs` in a unit test and calling it a browser test.** It is the Node SDK there (measured).
- **Setting `tracesSampleRate: 0` to mean off.** It turns spans on.
- **Reading the exception text for the sentinel.** The browser event's exception value is `Object captured as exception with keys: code, details, hint` (measured). It lists key NAMES, never values. A test asserting the strings `details`/`hint` are absent from the envelope would be wrong; assert the VALUE sentinels.
- **A new file under `src/__tests__/contracts/`.** `contracts-registry.test.ts` pins that directory's file set and count; add the CSP cases to the existing contract file instead.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Stripping query strings from SDK-collected URLs | A custom `beforeSend` URL rewriter | `dataCollection: { urlQueryParams: false }` | The SDK applies it to `request.url`, referrer, and fetch/xhr/history breadcrumb URLs (`filterCollectedUrl` call sites in `breadcrumbs.js:113,153,163,205,206` and `httpcontext.js`). Measured to remove `?code=`. |
| Removing integrations | Patching globals | `integrations: (defaults) => defaults.filter(...)` | `@sentry/browser`'s `init` builds the list from `options.integrations` (function form receives defaults) `[VERIFIED: node_modules/@sentry/browser/build/npm/esm/dev/sdk.js:45-48]`. |
| The in-memory transport | A fake `fetch` | The real SDK with `transport: () => ({ send, flush })` | The existing 209 harness proves this shape; it catches what a fixture cannot (the SDK's own serialisation, `sdkProcessingMetadata` deletion). |
| Guarded deletes and rebuilds | New try/catch ladders | `guardedRead`, `withholdSlot`, `cleanOrWithhold`, `rebuildScrubbed` already in the moved module | The Phase 209 contract (never throw, never return unscrubbed, content-free log line) is already implemented there. |
| Deriving the CSP host | A second host-validation regex | `DERIVED_CSP_HOST` and `cspSourceAllows` in `next.config.ts` | Same injection class (`new URL()` accepts `;`, `,`, decoded `'` in a host). |
| Parsing the DSN | Regex | `new URL(dsn).origin` | A DSN is a URL: `https://<key>@oNNN.ingest.<region>.sentry.io/<project>`. `.origin` drops the key and path. |

**Key insight:** the scrub already walks every string in the event; the work in this phase is one more arm plus making the same function reachable from the browser. Every "new" capability has an existing SDK option or an existing repo helper.

## Q1. How the SDK serialises a non-Error capture `[VERIFIED: source read + executed this session]`

**Server build (`@sentry/core` `eventbuilder.js:67-79`)**, used by `@sentry/nextjs` on Node:
```js
const extras = { ["__serialized__"]: normalizeToSize(exception, normalizeDepth) };
```
`isPlainObject(exception)` gates it (class instances whose `toString` tag is `[object Object]` also qualify). The exception text comes from `getMessageForObject`: a string `name` yields `'<name>' captured as exception with message '<message>'`; else a string `message` is used AS the exception value; else `Object captured as exception with keys: <sorted key names>`.

**Browser build (`@sentry/browser` `eventbuilder.js:19-52`)**: same `extra.__serialized__ = normalizeToSize(exception, normalizeDepth)`, and the exception value is ALWAYS `Object captured as exception with keys: <sorted key names>` (never the `message`). `errorFromProp` (an Error-valued property) still leaves the whole object in `__serialized__`.

**Executed at HEAD (server build, jsdom project, in-memory transport):** `captureException({ code: "23505", message: "dup", details: "D-SENT", hint: "H-SENT" })` reached `beforeSend` with `extra = {"__serialized__":{"code":"23505","message":"dup","details":"D-SENT","hint":"H-SENT"}}`. The browser build (executed through the aliasing harness) delivered `extra: {"__serialized__":{"code":"23505","details":"D-SENT","hint":"H-SENT"}}` and exception value `Object captured as exception with keys: code, details, hint`. The sentinel survived into the serialised envelope in both runs: this is the RED baseline.

**Depth:** `normalizeToSize(obj, depth = normalizeDepth ?? 3, maxSize = 100 * 1024)`; `prepareEvent` then normalises the event again at `normalizeDepth = 3` `[VERIFIED: core/build/esm/utils/normalize.js:16-22, prepareEvent.js:17]`. By the time `beforeSend` runs, `__serialized__` is a plain normalised object (executed above). A PostgREST error nested one level (`{ error: { details } }`) stays under `__serialized__.error`; the locked decision drops `details`/`hint` at the top level of `__serialized__` only, so a WRAPPED PostgREST object is a residual (Phase 247 SENTRYHELD owns callers). None of the 12 bypass sites passes a wrapper (read: `alert-digest` passes `fetchError`/`updateError` directly).

**Anywhere else?** `details`/`hint` can also reach an event via a caller-supplied `extra` (not touched by this arm, by decision), and via Error `cause` chains rendered by `linkedErrors` (as message text, not as fields). The default integrations do not include `extraErrorData` `[VERIFIED: browser default list measured; server list measured]`, so own properties `details`/`hint` on an `Error` instance are not serialised. The key-name text "details, hint" in the exception value does not matter: it carries names only.

## Q2. The real-SDK harness and showing RED

`src/instrumentation.test.ts:1119` `describe("[209 CR-01/CR-02] the registered Sentry options, through the real SDK envelope")` already: takes the options `register()` hands to the mocked `init`, calls `real.init({...registered, tracesSampleRate: 1, transport: () => ({ send: async (envelope) => { envelopes.push(envelope); return {}; }, flush: async () => true }) })`, and reads `envelopes`. It already declares, verbatim:

```ts
const DETAILS = "DETAILS-SENTINEL Key (email)=(victim@example.com) already exists";
const HINT = "HINT-SENTINEL ask the founder";
```
`[VERIFIED: src/instrumentation.test.ts:1122-1123]`. The file runs in the node project `[VERIFIED: vitest.node-env.ts:196 "src/instrumentation.test.ts",]`.

**Add one `it` to that describe** (the SCRB-01 gate): `await real.withIsolationScope(async () => { real.captureException({ code: "23505", message: "duplicate key value", details: DETAILS, hint: HINT }); })`, `await real.flush(2000)`, then:
- anti-vacuity: the envelope has an `event` item whose `extra.__serialized__` is present and still carries `code` and `message` (so the arm drops only the two keys and the capture really went down the non-Error path);
- `JSON.stringify(envelopes)` contains neither `DETAILS-SENTINEL` nor `HINT-SENTINEL` nor `victim@example.com`.

**RED first:** write this test against unmodified HEAD; it fails because `__serialized__.details` carries the sentinel (executed equivalent above). That satisfies SC-1 "shown RED before the fix" with no neutering. After the fix, also do the PROOF-01 neuter: byte-backup the module that holds the arm, delete the arm's call, run, expect RED naming this test, `cp` back, `cmp`, GREEN.

Add companion unit cases next to the `[209 SC2]` frozen-object cases (`src/instrumentation.test.ts:274`, using `registeredInitOptions()` and `deliver`): (a) a frozen `__serialized__` holding `details`/`hint` is rebuilt, delivered, keys gone, `code` kept; (b) a getter that throws on `details` does not throw out of the hook; (c) an event with no `extra`/`__serialized__` is unchanged (existing frozen-`extra` expectations stay green).

## Q3. Moving `scrubSentryEvent` to a client-safe module

- **Import chain `[VERIFIED: grep of import statements]`:** `src/lib/scrub-share-path.ts` and `src/lib/seam-redaction.ts` contain no `import` statements at all (the only hits are prose in docblocks). `scrubSentryEvent` itself needs only `scrubSharePath`; `seam-redaction` is used only by `scrubWrappedPlainObjectError`, which stays in `src/instrumentation.ts`. Neither module touches `server-only`, `next/*`, or Node built-ins. `src/lib/sentry-capture.ts` is already imported by six client components for the same reason.
- **What moves (`src/instrumentation.ts`, lines 27-478 region):** `SENTRY_WITHHELD_*` constants, `WithheldReason`, `SlotRead`, `guardedRead` (55), `scrubSlot`, `SCRUB_REBUILT_MARKER_KEY`, `WalkContext`, `rebuildScrubbed` (112), `withholdSlot` (155), `cleanOrWithhold` (197), `SDK_LIVE_OBJECT_KEYS`, `scrubRecordStrings` (258), `buildWithheldEvent` (322), `scrubSentryEvent` (440). Move the docblocks with them. Stays: `SOFT_SKIP_PROD_KEYS`, `warnUnsetSoftSkipKeys`, share-secret boot check, `register`, `wizardPageLoadIdTag`, `scrubWrappedPlainObjectError`, `onRequestError`.
- **Importers of `scrubSentryEvent` today `[VERIFIED: grep -rln scrubSentryEvent src scripts docs e2e .github]`:** only `src/instrumentation.ts` (definition + `register()` wiring at lines 555-556) and `src/instrumentation.test.ts` (prose mentions at 139 and 1109, no import). The tests reach it through `register()`'s registered hooks, so the move is invisible to them. `export { scrubSentryEvent } from "@/lib/sentry-scrub"` is harmless and is what CONTEXT decided; `register()` also needs a normal import.
- **Source-reading pins on `src/instrumentation.ts` `[VERIFIED: grep -rn instrumentation across src, scripts, tests, e2e, .github, tools]`:** exactly one: `tests/integration/sentry-environment.test.ts:35-45` (see Anti-Patterns). Everything else is prose comments (`src/lib/queries.ts:3443`, `src/lib/analytics-schemas.ts:55`, ...). No census counts exports of `instrumentation.ts`. `plan-anchor-verify` re-resolves `file:line` anchors only for PENDING plans, so plans should cite symbols, not lines.
- **Docblock correction:** the text `⛔ SENTRY IS SERVER-ONLY IN THIS REPO` is at `src/instrumentation.ts:408` and moves with the function. Add a dated `⛔ CORRECTED 2026-11-26 (Phase 221)` note (lineage kept, per repo practice) saying a client init now exists and adopts this same `beforeSend`.

## Q4. Client init with `@sentry/nextjs` 11.11.0

**Resolution `[VERIFIED: node_modules/@sentry/nextjs/package.json exports]`:** the `"."` export has a `"browser"` condition → `./build/esm/index.client.js` (and `"node"` → `index.server.js`). Under a bundler that applies the `browser` condition to the client graph, `import * as Sentry from "@sentry/nextjs"` in `instrumentation-client.ts` gets the client build. Whether Next 16's bundler applies it is `[ASSUMED]` (A2): the repo's existing dynamic `import("@sentry/nextjs")` in `"use client"` files compiles today, which is circumstantial; **plan a `next build` smoke** (grep the client chunks for `sentry.javascript.nextjs` and `BrowserTracing`).

**No plugin needed `[VERIFIED: read client/index.js, tunnelRoute.js, routeProvider.js]`:** `release`, `_sentryRewritesTunnelPath`, route manifests, asset prefix are all read with `process.env.X || GLOBAL_OBJ.X` fallbacks and degrade to `undefined`; `applyTunnelRouteOption` returns without a tunnel. `withSentryConfig` only adds source-map upload, release injection and the tunnel (all out of scope). Not exercised under `next build` here.

**What `init` adds beyond `@sentry/browser`'s defaults `[VERIFIED: client/index.js getDefaultIntegrations]`:** `browserTracingIntegration()` is pushed unless `__SENTRY_TRACING__` is false (a build-time define this repo does not set), plus `NextjsClientStackFrameNormalization`. It also adds `filterNextRedirectError` and (dev only) `devErrorSymbolicationEventProcessor`.

**Default browser integrations, executed `[VERIFIED: probe output, 11.11.0]`:** `EventFilters, FunctionToString, ConversationId, BrowserApiErrors, Breadcrumbs, Console, GlobalHandlers, LinkedErrors, Dedupe, HttpContext, CultureContext, BrowserSession` (+ `BrowserTracing` and `NextjsClientStackFrameNormalization` from the nextjs wrapper).

**Recommended options (every key checked against the installed SDK):**
- `dsn`, and `environment` (explicit; see Pitfall 3).
- `integrations: (defaults) => defaults.filter((i) => i.name !== "BrowserTracing" && i.name !== "BrowserSession")`. `BrowserTracing` is the id `[VERIFIED: browserTracingIntegration.js:13 const BROWSER_TRACING_INTEGRATION_ID = "BrowserTracing";]`. Dropping it removes span creation and the `sentry-trace`/`baggage` request-header injection. `BrowserSession` sends a release-health session envelope on every page load: an extra channel with no value here.
- No `tracesSampleRate`/`tracesSampler` key. `traceLifecycle: "static"` (pin, mirrors the server).
- No `replayIntegration`, no `replaysSessionSampleRate` keys (Replay is an opt-in integration `[VERIFIED: not in the default list]`).
- `dataCollection: { userInfo: false, urlQueryParams: false }` `[VERIFIED: core/build/types/types/datacollection.d.ts: "`false`: Do not collect any data." and field list userInfo / urlQueryParams]`. Measured with these: `infer_ip: "never"`, no query string anywhere.
- `beforeBreadcrumb: (crumb) => (crumb.category === "console" ? null : crumb)` verbatim from `src/instrumentation.ts:549`, `beforeSend: scrubSentryEvent`, `beforeSendTransaction: scrubSentryEvent`.
- Keep `GlobalHandlers` (decision: "browser captures actually report"). It also reports `window.onerror` and `unhandledrejection`, which is new event volume (Open Question 3). An unhandled rejection of a plain PostgREST object takes the `isUnhandledRejection` branch of the same `eventFromPlainObject`, so the SCRB-01 arm covers it.

**`onRouterTransitionStart`:** NOT required. `[CITED: node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation-client.md "Unlike server-side instrumentation, you do not need to export any specific functions."]` Without `BrowserTracing`, `captureRouterTransitionStart` has nothing to feed; do not export it. Navigation breadcrumbs still come from the `Breadcrumbs` integration's `history` handler (measured: `{"category":"navigation","data":{"from":"/","to":"/factsheet-share/[token]#frag"}}`).

**Execution timing `[CITED: instrumentation-client.md]`:** after HTML, before hydration; only synchronous top-level code is guaranteed. A top-level `Sentry.init` is synchronous. Dev logs a warning above 16 ms; harmless.

**Bundle-size estimate `[VERIFIED as a proxy: esbuild --bundle --minify, browser+production conditions, next/* externalised, this session]`:** `@sentry/nextjs` client `init` with default integrations: 184 KB minified, **64,419 bytes gzip** (about 63 KiB); with the two integrations filtered out at runtime the bundle is unchanged (64,431 bytes: filtering is a runtime list, not tree-shaking). `@sentry/browser` `init` with defaults: 91.9 KB minified, **32,053 bytes gzip**. Treat ~60 KiB gzip as the planning figure, loaded eagerly on every page (it is in `instrumentation-client`, not lazy). The comment in `error.tsx`/`global-error.tsx` ("Lazy import keeps @sentry/nextjs out of the static bundle") stops being true; leave the code, add a dated note or leave it (surgical-changes rule: planner's call). The v0.x ADR estimate of "~20KB gzipped" `[CITED: docs/architecture/adr-0010-observability.md:90]` is stale for 11.x.

## Q5. Testing the client init in vitest

- **Environment:** jsdom is the default project; only files named in `vitest.node-env.ts` run under node. `src/instrumentation-client.test.ts` is a new `.ts` test, not listed there, so it gets jsdom (needed: the browser SDK reads `window`, `document`, `location`). Vitest here is 5.0.5 `[VERIFIED: probe run banner]`.
- **Aliasing technique (executed, green):**
  ```ts
  vi.mock("@sentry/nextjs", async () => {
    const b = await vi.importActual<typeof import("@sentry/browser")>("@sentry/browser");
    return { ...b, init: (o) => b.init({ ...o, transport: () => ({ send: async (e) => { envelopes.push(e); return {}; }, flush: async () => true }) }) };
  });
  ```
  With this, (1) `import("./instrumentation-client")` runs the REAL file's top-level `Sentry.init(...)` on the real browser SDK, with the registered options untouched except the transport, and (2) `captureToSentry`'s `import("@sentry/nextjs")` resolves to the same mock, i.e. the same global client. Executed: `captureToSentry(new Error("via helper"), { tags: { a: "b" } })` produced an envelope (2 envelopes for 2 captures).
- **Limit to declare:** the harness runs `@sentry/browser`, not `@sentry/nextjs`'s client wrapper, so `BrowserTracing`, the Next frame normaliser and `filterNextRedirectError` are not in the loop. Cover the integration filter by calling the captured `options.integrations([{ name: "BrowserTracing" }, { name: "BrowserSession" }, { name: "Breadcrumbs" }])` and asserting only `Breadcrumbs` survives. The real-bundler facts are the `next build` smoke (A2).
- **What the test must assert (SC-3):**
  1. DSN set → module import calls `init` once; DSN unset → `init` not called (`vi.resetModules()` + `vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", ...)` + dynamic import; `unstubEnvs: true` is on `[VERIFIED: vitest.config.ts]`).
  2. `captureToSentry(new Error("x"), { tags, extra: { path: "/factsheet-share/<TOKEN>" } })` from the shared helper (a stand-in for a `"use client"` caller; optionally also call from a real client module such as `src/lib/storage/cross-tab.ts`) ships an envelope whose JSON has no `<TOKEN>` and contains `/factsheet-share/[token]`.
  3. `window.history.pushState({}, "", "/factsheet-share/<TOKEN>?code=AUTHCODE#frag")` then a capture: envelope has no token and no `AUTHCODE` (measured with the same options: placeholder present, `AUTHCODE123` absent), and a `navigation` breadcrumb is present (anti-vacuity).
  4. `captureException({ code, message, details: DETAILS, hint: HINT })` ships no sentinel.
  5. Static pin by behaviour: capture the options passed to `init`; `expect(opts.beforeSend).toBe(scrubSentryEvent)` and the same for `beforeSendTransaction` (imported from `@/lib/sentry-scrub`); `traceLifecycle` is `"static"`; `tracesSampleRate`/`tracesSampler`/`replaysSessionSampleRate` are `undefined`; `dataCollection` equals `{ userInfo: false, urlQueryParams: false }`; `beforeBreadcrumb` returns `null` for `{ category: "console" }` and the same object for `{ category: "navigation" }`.
- **Teardown:** `await Sentry.close()` in `afterEach` (as the 209 harness does with `real.close()`). `BrowserApiErrors` patches timers/`addEventListener` and is not undone by `close`; tolerable per file (each file has its own worker environment), mention if a flake appears.
- **`captureToSentry` without an init (today's browser behaviour) `[VERIFIED: core/build/esm/scope.js:443-446]`:** `captureException` returns an event id and, with no client on the scope, only logs `"No client configured on scope - will not capture exception!"` in debug builds: a silent no-op. That is the defect `[167.2.1-CLIENT-SENTRY-NOOP]` describes.

## Q6. DSN wiring and CSP

**`env` in `next.config.ts` `[VERIFIED: node_modules/next/dist/server/config-schema.js:662-667, lib/static-env.js getNextConfigEnv, build/define-env.js:53-61,240-243]`:** schema is `record(string, union(string, undefined))`, `NextConfig['env']` is `Record<string, string | undefined>` `[VERIFIED: config-shared.d.ts:1464]`. `getNextConfigEnv` skips `null`/`undefined` values and otherwise defines `process.env.<key>`; config `env` is spread AFTER `NEXT_PUBLIC_*` process env, so it wins on a key clash. A key matching `^(NODE_.+|__.+)$` or `NEXT_RUNTIME` throws; `NEXT_PUBLIC_SENTRY_*` is fine. Per the docs these values are always included in the JS bundle `[CITED: node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/env.md]`. Because config `env` overrides the process env, the value itself must encode the precedence: `NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN`. Evaluated once, at config load (build time). Inline `NEXT_PUBLIC_SENTRY_ENVIRONMENT` the same way, only when a DSN exists (undefined values are skipped).

**CSP today `[VERIFIED: next.config.ts:333]`:** `... connect-src 'self' https://*.supabase.co wss://*.supabase.co https://plausible.io` (the literal at `value:`). Built in `headers()` and passed through `withConfiguredSupabaseOrigin(h.value)` at `next.config.ts:377`. Helpers: `DERIVED_CSP_HOST = /^[a-z0-9.-]+$/` (line 19), `cspSourceAllows` (28), `withConfiguredSupabaseOrigin` (62).

**Add `withConfiguredSentryOrigin(csp)`** next to it, chained at the same mapping site: read `process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN` WHEN CALLED; `new URL(dsn)` in a try; require `https:` (or `http:` for a self-hosted/local ingest) and `DERIVED_CSP_HOST.test(url.hostname)`; skip if an existing source already matches (`cspSourceAllows`); append `url.origin` to `connect-src` only. No `ws:` twin. Unset/empty/invalid DSN returns `csp` byte-for-byte. A real DSN host looks like `oNNN.ingest.<region>.sentry.io`; this org is in the EU region (`de.sentry.io`) `[CITED: docs/runbooks/sentry-triage.md "Region | **EU** — https://de.sentry.io"]`, so expect `.ingest.de.sentry.io`. `.env.example:141` shows `SENTRY_DSN=https://your-dsn@sentry.io/project-id`, a different shape; the derivation must work for both and the tests must use obviously fake labels (public repo, no real DSN or project id in tracked text).

**Pins to keep green `[VERIFIED: read]`:**
- `src/__tests__/critical-regressions.test.ts:281-310` matches `/Content-Security-Policy[\s\S]*?value:\s*"([^"]+)"/` against the TEXT of `next.config.ts`. The literal after the first `Content-Security-Policy` ... `value:` must stay one double-quoted string, unchanged. Derive the Sentry origin in the `headers()` mapping (as Supabase does), never by editing the literal. Do not put `value: "` text in a new comment above the CSP literal.
- `src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts` compares the global CSP to a hand-typed literal for unset/production cases (`toBe(CSP_LITERAL)`, lines 99-135). Once the new derivation reads `SENTRY_DSN`, a developer or CI env that carries a DSN would turn those cases red. Add `vi.stubEnv("SENTRY_DSN", undefined)` and `vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", undefined)` in a `beforeEach` of that file, then add new cases: fake `https://publickey@o123.ingest.de.sentry.io/1` gains exactly `https://o123.ingest.de.sentry.io`; explicit `NEXT_PUBLIC_SENTRY_DSN` wins; unparseable / `ftp://` / host with `;` `'` `,` `*` yield the literal; the anti-vacuity case (exactly one CSP entry, global block only) still holds. Add the cases to the EXISTING file (registry-safe). A RED proof: make the new function return `csp` unchanged and expect the new case to fail.
- **`.env.example` census (new, easy to miss) `[VERIFIED: src/__tests__/contracts/env-manifest.test.ts:94-175]`:** every LITERAL `process.env.<KEY>` read under `src/` must be in `.env.example` (an active `KEY=` line or a commented `# KEY=` line counts) or in the test's allowlists, and every ACTIVE `.env.example` key must be read literally in `src/`. `src/instrumentation-client.ts` will read `process.env.NEXT_PUBLIC_SENTRY_DSN` and, if used, `process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT`, so add `# NEXT_PUBLIC_SENTRY_DSN=` and `# NEXT_PUBLIC_SENTRY_ENVIRONMENT=` as COMMENTED reference lines beside `.env.example:141` (commented lines satisfy direction (a) and are exempt from the dead-entry check (b)). `next.config.ts` is outside `src/`, so its reads of `SENTRY_DSN` are not censused.

## Q7. SCRB-03: the auth callback

**The marker path DOES log before redirecting `[VERIFIED: src/app/auth/callback/route.ts:207-228]`:**
```ts
  const verifyError = url.searchParams.get("error");
  const verifyErrorCode = url.searchParams.get("error_code");
  if (verifyError || verifyErrorCode) {
    console.error(
      "[auth/callback] verify redirected with an error:",
      (verifyErrorCode ?? "none").slice(0, 64),
      (verifyError ?? "none").slice(0, 64),
    );
  }
```
and only after it the `carriesEmailChangeConfirmed(safeNext, req)` redirect at line 226. `error_description` is never read. `git show 701e4d9ca^:src/app/auth/callback/route.ts` contains no `verify redirected` string (the line was added by RESETFAILLOUD), and the current file is byte-identical to the file at `701e4d9ca` (`diff` empty). So **no `route.ts` change is needed**; the phase adds the missing marker-path gate.

**The gap in the existing tests `[VERIFIED: src/app/auth/callback/route.test.ts:349-388, 531-538]`:** the log is asserted only at test "Q" with `next=/pending-approval`; tests H/I/J cover the marker redirect without spying on the console. Nothing proves the log fires on the marker path.

**Test to add** (new `describe`/`it` after "J", same file; the file runs in the node project, line 188 of `vitest.node-env.ts`): URL `http://localhost:3000/auth/callback?error=access_denied&error_code=otp_expired&error_description=secret-desc&next=%2Fprofile%3Ftab%3Daccount%26email_change%3Dconfirmed` (the `next` encoding used by test H). Spy `console.error` with `mockImplementation(() => {})`. Assert (1) `spy` was called with `"[auth/callback] verify redirected with an error:"`, `"otp_expired"`, `"access_denied"`; (2) the response `location` is `http://localhost:3000/profile?tab=account` (anti-vacuity: the marker branch really ran); (3) `JSON.stringify(spy.mock.calls)` does not contain `secret-desc`. A second case with a 200-character `error_code` asserts the logged argument has length 64 (the slice). Restore the spy at the end (the file's pattern).

**RED proof (PROOF-01):** `cp src/app/auth/callback/route.ts <scratchpad>/route.ts.bak`; delete the `if (verifyError || verifyErrorCode) { console.error(...) }` block in the working copy; run `npx vitest run src/app/auth/callback/route.test.ts`; expect the new test red (and test Q red too, which proves the new gate fails for the same reason); `cp` back; `cmp`; rerun green. Never `git checkout`/`stash` on uncommitted work.

## Q8. Census (regenerated 2026-11-26 at HEAD `4a8914c72`)

- `grep -rn -a 'Sentry.captureException' src | grep -v '\.test\.' | grep -v __tests__`: **16 lines**. Real call sites: **14** (`src/app/error.tsx:28`, `src/app/global-error.tsx:26`, `src/app/api/preferences/route.ts:269`, `src/app/api/for-quants-lead/route.ts:115`, `src/app/api/cron/ops-alert/route.ts:50`, `src/app/api/alert-digest/route.ts:73` and `:206`, `src/app/api/cron/founder-lp-report/route.ts:222`, `src/lib/for-quants-leads-admin.ts:152`, `src/lib/admin.ts:124`, `src/lib/preferences.ts:273`, `src/lib/audit.ts:222`, `src/lib/sentry-capture.ts:218`, `src/instrumentation.ts:675`). The other 2 lines are comments (`sentry-capture.ts:72`, `audit.ts:198`). Bypassing `scrubCaptureInput`: 12 (all but the chokepoint and `onRequestError`, which scrubs its own input).
- `"use client"` files that call `captureToSentry` or import `@sentry/*` (command: `grep -rl -a -E "^.use client.;?" src | grep -v '\.test\.' | xargs grep -l -a -E 'captureToSentry|@sentry/'`): **19**: `KpiStrip`, `ScenarioCommitDrawer`, `ScenarioComposer`, `widgets/lib/widget-boundary`, `widgets/performance/EquityChart`, `StrategiesSection`, `ForQuantsCtas`, `app/error`, `factsheet/[id]/error`, `app/global-error`, `ForgotPasswordForm`, `SignupForm`, `useMandateAutoSave`, `PortfolioOptimizer`, `ReplacementCard`, `ApiKeyManager`, `RequestIntroButton`, `SyncProgress`, `lib/storage/cross-tab`. Behaviour change to flag: `SignupForm.tsx:143` (`captureMessage`), `ForgotPasswordForm.tsx:67`, and both error boundaries start REPORTING in production once the init ships; these sites were written when browser captures reported nothing.
- Tests or lint rules that count or pin these: none found. `scripts/copy-census/scan.ts:122` lists `captureException`/`captureMessage`/`captureToSentry` as call names for a copy census (strings of captures, unaffected). No pin for "no client `Sentry.init`", `sentry.client.config` or `instrumentation-client` exists in `src`, `scripts`, `tests`, `e2e`, `.github` or `tools` (grep returned only the prose docblock at `src/instrumentation.ts:408-409` and `docs/architecture/adr-0010-observability.md:47`, which is a historical option list).

## Q9. Pointers to fix when the three TODOS entries are deleted

`grep -rn -a -E '209-SENTRY-DIRECT-CAPTURE-DETAILS|167\.2\.1-CLIENT-SENTRY-NOOP|219-CALLBACK-VERIFY-ERROR-LOG'` over the repo (excluding `node_modules`, `.git`):
- **Delete (the entries):** `TODOS.md:292-296` (`[219-...]`), `TODOS.md:298-303` (`[209-...]`), `TODOS.md:1175-~1208` (`[167.2.1-...]`, runs until the line before `[167.2.1-LOCAL-STACK-NO-CROSS-WORKTREE-LOCK]`; its "Interim rule" paragraph at `:1199` goes with it).
- **Lineage, leave:** `CHANGELOG.md:2392, 3242, 13853`; `.planning/milestones/v1.18-ROADMAP.md`, `.planning/milestones/v1.20-phases/167.2.1-*` (archived), `.planning/research/v1.22/STACK.md:75`.
- **Planning records the closing workflow owns:** `.planning/REQUIREMENTS.md:202-204` (`covers:` ids, ticking), `.planning/ROADMAP.md:1067` (goal text names the three ids).
- **Source/doc readers that carry the same claim without the id (fix in the same PR, dated correction, not rewrite):**
  - `src/instrumentation.ts:408-416` docblock `⛔ SENTRY IS SERVER-ONLY IN THIS REPO` (moves to `src/lib/sentry-scrub.ts`).
  - `src/lib/sentry-capture.ts:66-73` "WHAT THIS DOES NOT CLOSE ... call `Sentry.captureException` without passing through this scrub": now partially closed (the last hop drops `details`/`hint`); add a dated note.
  - `src/app/api/keys/feeds/route.ts:61` comment "the card runs in the browser, where there is no Sentry": becomes false.
  - `src/app/error.tsx:24-25`, `src/app/global-error.tsx:22-23` "Lazy import keeps @sentry/nextjs out of the static bundle": becomes false.
  - `docs/runbooks/sentry-triage.md` (config table lists only `SENTRY_DSN`/`src/instrumentation.ts`; add the client DSN, the browser `environment` value and that the client channel scrubs the same way).
  - `.env.example` (required by the env census, see Q6).
  - `docs/architecture/adr-0010-observability.md:95` ("declares `NEXT_PUBLIC_SENTRY_DSN` but no code reads it") is dated evidence in an ADR; optional note.
- The CHANGELOG entry for the ship names all three ids in `### Removed` or `### Notes` per the repo's section vocabulary, and records that `[219-...]`'s code half was already done by RESETFAILLOUD (#1375) so the phase closed it with a test.

## Common Pitfalls

### Pitfall 1: the sentinel test passes vacuously
**What goes wrong:** the capture takes the `Error` path (an `Error` is never put in `__serialized__`), or the arm deletes the whole `__serialized__`.
**How to avoid:** assert `__serialized__` exists and keeps `code`/`message` after the fix, assert the sentinel is gone, and capture a plain object (not `new Error`, not a class with `Error` in its prototype chain).
**Warning signs:** the test is green at HEAD.

### Pitfall 2: frozen `__serialized__` rebuilt by `withholdSlot` still carries `details`/`hint`
**What goes wrong:** `rebuildScrubbed` copies every readable key, so `cleanOrWithhold(extra, "__serialized__", ...)` returning true after a rebuild does not mean the keys are gone.
**How to avoid:** after the rebuild, re-read `__serialized__` (now a writable plain copy) and drop the keys again, or give `rebuildScrubbed` an optional top-level omit set. Test with `Object.freeze` on `__serialized__`.

### Pitfall 3: browser events filed under the wrong environment
**What goes wrong:** the browser SDK's `environment` falls back to `"production"` (measured header) or `NODE_ENV`; previews would be tagged production and pollute `environment:production` (the flag-monitor query is `level:error transaction:/process-key correlation_id:* environment:production` `[VERIFIED: src/app/api/cron/flag-monitor/route.ts:248-249]`, and the triage runbook filters on production).
**How to avoid:** set `environment` explicitly from an inlined `VERCEL_ENV` (`?? "development"`, matching `src/instrumentation.ts:536`'s `process.env.VERCEL_ENV ?? "development"` convention). The SDK would read `NEXT_PUBLIC_VERCEL_ENV` `[VERIFIED: common/getVercelEnv.js]`, which exists only if the Vercel project exposes system env vars to the browser; the repo does not read it anywhere (`grep NEXT_PUBLIC_VERCEL` shows only `NEXT_PUBLIC_VERCEL_URL`).

### Pitfall 4: a DSN in the environment turns the existing CSP contract cases red
See Q6: stub both DSN variables in `beforeEach` of the contract file.

### Pitfall 5: DSN not present at build time silently disables the client channel
`NEXT_PUBLIC_*`/config `env` is inlined at `next build`. If `SENTRY_DSN` is only a runtime variable (not exposed to the Vercel build), the client init is off and nothing says so (A1). `SOFT_SKIP_PROD_KEYS` already warns about `SENTRY_DSN` at server start, but not about the inlined copy. Consider a build-time `console.warn` in `next.config.ts` when `VERCEL_ENV === "production"` and no DSN resolves (never throw), and put the check in the plan's verification (after deploy, load a page and see a ingest request).

### Pitfall 6: more events than before
`GlobalHandlers` plus the 19 client capture files start sending. Quota and new-issue alert noise are expected on first deploy; not a defect (Open Question 3).

### Pitfall 7: test pollution from the browser SDK
`close()` and fresh module state per test; reset modules between DSN-set and DSN-unset cases.

## Code Examples

Every discrete value below appears in a verbatim quote above or is an in-repo symbol named there. These are skeletons for the planner, not final code.

### SCRB-01 arm (in `src/lib/sentry-scrub.ts`)
```ts
// Source: composes helpers quoted in Q3 (guardedRead, cleanOrWithhold, withholdSlot) — skeleton
const POSTGREST_DROP_KEYS = ["details", "hint"] as const;

/** Delete `details`/`hint` from one object; true only when both are gone afterwards. */
function dropKeys(target: unknown): boolean {
  let clean = true;
  for (const key of POSTGREST_DROP_KEYS) {
    const had = guardedRead(target, key);
    if (!had.ok) { clean = false; continue; }          // unreadable getter: treat as dirty
    if (had.value === undefined) continue;             // nothing to drop: write nothing
    try { delete (target as Record<string, unknown>)[key]; } catch { /* frozen */ }
    const back = guardedRead(target, key);
    if (!back.ok || back.value !== undefined) clean = false;
  }
  return clean;
}

function dropPostgrestFields(event: unknown, ctx: WalkContext): boolean {
  const extra = guardedRead(event, "extra");
  if (!extra.ok || extra.value === null || typeof extra.value !== "object") return true;
  if (!cleanOrWithhold(extra.value, "__serialized__", ctx, dropKeys)) return false;
  // A rebuilt copy still holds the keys (rebuildScrubbed copies everything): settle it.
  const after = guardedRead(extra.value, "__serialized__");
  return !after.ok || after.value === null || typeof after.value !== "object" || dropKeys(after.value);
}
// in scrubSentryEvent, inside the existing try, before the walk:
//   const armClean = dropPostgrestFields(event, ctx);
//   const rootClean = scrubRecordStrings(event, ctx) && armClean;
```

### SCRB-01 gate (add to the `[209 CR-01/CR-02]` describe in `src/instrumentation.test.ts`)
```ts
// Source: extends src/instrumentation.test.ts:1119 harness; DETAILS/HINT are the constants at :1122-1123
it("SCRB-01: a direct captureException of a plain PostgREST object ships neither details nor hint", async () => {
  await real.withIsolationScope(async () => {
    real.captureException({ code: "23505", message: "duplicate key value", details: DETAILS, hint: HINT });
  });
  await real.flush(2000);
  const event = envelopes.flatMap((e) => e[1]).find((i) => i[0].type === "event")?.[1] as
    { extra?: { __serialized__?: Record<string, unknown> } } | undefined;
  expect(event?.extra?.__serialized__).toMatchObject({ code: "23505", message: "duplicate key value" }); // anti-vacuity
  const serialized = JSON.stringify(envelopes);
  expect(serialized).not.toContain("DETAILS-SENTINEL");
  expect(serialized).not.toContain("HINT-SENTINEL");
  expect(serialized).not.toContain("victim@example.com");
});
```

### Client init (`src/instrumentation-client.ts`)
```ts
// Source: option names verified against @sentry/core 11.11.0 types and sources quoted in Q4
import * as Sentry from "@sentry/nextjs";
import { scrubSentryEvent } from "@/lib/sentry-scrub";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "development",
    traceLifecycle: "static",
    // no tracesSampleRate / tracesSampler: `0` would still enable spans (hasSpansEnabled is `!= null`)
    dataCollection: { userInfo: false, urlQueryParams: false },
    integrations: (defaults) =>
      defaults.filter((i) => i.name !== "BrowserTracing" && i.name !== "BrowserSession"),
    beforeBreadcrumb: (crumb) => (crumb.category === "console" ? null : crumb),
    beforeSend: scrubSentryEvent,
    beforeSendTransaction: scrubSentryEvent,
  });
}
```

### `next.config.ts` inlines
```ts
// Source: static-env.js getNextConfigEnv (undefined values skipped; config env wins over process env)
env: {
  NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN,
  NEXT_PUBLIC_SENTRY_ENVIRONMENT: (process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN)
    ? process.env.VERCEL_ENV ?? "development"
    : undefined,
},
```

### Harness for the client test (executed pattern)
```ts
const envelopes: unknown[] = [];
vi.mock("@sentry/nextjs", async () => {
  const b = await vi.importActual<typeof import("@sentry/browser")>("@sentry/browser");
  return { ...b, init: (o: Record<string, unknown>) => b.init({ ...o, transport: () => ({ send: async (e: unknown) => { envelopes.push(e); return {}; }, flush: async () => true }) } as never) };
});
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `sendDefaultPii` | `dataCollection` (`userInfo`, `urlQueryParams`, `httpHeaders`, ...) | SDK 11.x (absent from 11.11.0) | `sendDefaultPii: false` is not a real option here; use `dataCollection`. |
| Static transactions via `beforeSendTransaction` | Span streaming is the default (`traceLifecycle: 'stream'`) | SDK 11.x | Pin `traceLifecycle: "static"` wherever the scrub is on `beforeSendTransaction` (server already does; client must too). |
| `sentry.client.config.ts` | `instrumentation-client.ts` | Next 15.3+ | The file convention; no required exports. |

**Deprecated/outdated:** the ADR's "~20KB gzipped" client cost; the `error.tsx` "lazy import keeps it out of the bundle" rationale once the init is static.

## Runtime State Inventory

Not a rename/refactor/migration phase. Omitted, except one item: the scrub function MOVES file; nothing stored, registered or cached carries its path. Build artifacts: none (no generated manifest names `src/instrumentation.ts` exports).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `SENTRY_DSN` is exposed to the Vercel BUILD environment for Production and Preview (needed for the `next.config.ts` inline). | Q6, Pitfall 5 | Client init silently off; no events and no CSP entry. Founder confirms in Vercel env settings, or sets `NEXT_PUBLIC_SENTRY_DSN` explicitly. |
| A2 | Next 16 bundlers apply the `browser` export condition to `@sentry/nextjs` in the client graph, and the init works under `next build` without `withSentryConfig`. Read from source, never built. | Q4 | Build error or server SDK in the browser. Mitigate with one `next build` smoke before PR (grep client chunks for `sentry.javascript.nextjs`). |
| A3 | Client bundle cost of about 60 KiB gzip eager (esbuild proxy; Next's own minifier and chunking differ). | Q4 | Heavier first load than expected; if unacceptable, import `@sentry/browser` instead (a separate decision). |
| A4 | The DSN host will have the shape `oNNN.ingest.<region>.sentry.io` (EU `de`); only the runbook and `.env.example` are visible, the real DSN is not in the repo. | Q6 | CSP derives from `new URL(dsn).origin`, so any valid host works; risk is only in test fixtures. |
| A5 | No auth flow in this app puts a token in a URL fragment (grep found no `access_token` or `location.hash` use outside `factsheet-context.tsx:323` and the PII denylist). This is an absence reading. | Open Question 2 | A fragment token would reach Sentry in `request.url` and navigation breadcrumbs. |
| A6 | Event volume from `GlobalHandlers` plus 19 client capture files is acceptable for the Sentry plan. | Pitfall 6 | Quota exhaustion drops other alerts. |

## Open Questions (RESOLVED)

1. **Do browser events need their own `environment` mechanism, or is inlining `VERCEL_ENV` through `next.config.ts` acceptable?**
   - Known: the default is `"production"` (measured) or `NODE_ENV`; `NEXT_PUBLIC_VERCEL_ENV` is not read by this repo.
   - Unclear: whether the Vercel project auto-exposes `NEXT_PUBLIC_VERCEL_ENV`.
   - Recommendation: inline `NEXT_PUBLIC_SENTRY_ENVIRONMENT` as in Code Examples; it needs no founder step.
   RESOLVED: plan 03 inlines `NEXT_PUBLIC_SENTRY_ENVIRONMENT` from `VERCEL_ENV`; plan 04 reads it.
2. **URL fragments.** `dataCollection.urlQueryParams: false` removes queries; the fragment survives the SDK and `scrubSharePath` (measured `#access_token=HASHTOK` kept). The app is PKCE (A5), so it is low risk.
   - Recommendation: accept and record it in the SUMMARY, OR add a tiny fragment strip. If added it must live in the shared scrub (so server and browser stay the same function) and carry its own RED proof; prefer accept-and-record.
   RESOLVED: accepted residual (CONTEXT research-correction bullet; plan 04 T-221-19).
3. **Keep `GlobalHandlers` (window `onerror`/`unhandledrejection`)?** It matches the goal "browser captures actually report" and is covered by the SCRB-01 arm, but it is the largest new event source.
   - Recommendation: keep defaults, note the volume in the SUMMARY; revisit with a `sampleRate` only if quota becomes a problem.
   RESOLVED: keep it (CONTEXT research-correction bullet).
4. **Sentry alert rules.** A new browser event stream can trip existing issue-alert rules. Founder-side, not code. Mention in the ship notes.
   RESOLVED: founder-side; carried in plan 05 Task 3 ship notes.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | vitest, scripts | yes | v25.8.1 | CI uses Node 22 (per `vitest.config.ts` comment); no Node-25-only syntax needed |
| npm / `npx vitest` | all gates | yes | vitest 5.0.5 | — |
| esbuild (measurement only) | bundle estimate | yes (`node_modules/.bin`) | — | — |
| `next build` | A2/A3 smoke | not run in this research (needs env; heavy) | next 16.4.2 | planner schedules it as a verification step |
| Docker / DB | none | not needed (no DB, no migration) | — | — |

Missing dependencies with no fallback: none.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 5.0.5 (two projects: `jsdom` default, `node` = `NODE_ENV_TEST_FILES`) |
| Config file | `vitest.config.ts`, `vitest.node-env.ts` |
| Quick run command | `npx vitest run <file>` (about 1-3 s per file; the six-file set below ran green at HEAD: 6 files, 151 tests) |
| Full suite command | `npm test` (`vitest run`); plus `npm run typecheck`, `npm run lint` |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| SCRB-01 | Direct plain-object capture ships no `details`/`hint` (real SDK, in-memory transport) | integration (node) | `npx vitest run src/instrumentation.test.ts` | exists; add the `it` in the `[209 CR-01/CR-02]` describe + frozen/getter/no-extra cases beside `[209 SC2]` |
| SCRB-01 | Existing 209/164 scrub behaviour unchanged after the move | unit | `npx vitest run src/instrumentation.test.ts tests/integration/sentry-environment.test.ts src/lib/sentry-capture.test.ts` | exist |
| SCRB-02 | `captureToSentry` from the shared helper produces a scrubbed envelope via the client init; hooks identity; integration filter; env/tracing/PII options | unit (jsdom) | `npx vitest run src/instrumentation-client.test.ts` | Wave 0: new file |
| SCRB-02 | CSP admits the derived ingest origin only when a DSN is set; injection refused; no DSN means byte-identical literal | contract | `npx vitest run src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts src/__tests__/critical-regressions.test.ts` | exist; add stubs + cases |
| SCRB-02 | `.env.example` documents the new `process.env` reads | census | `npx vitest run src/__tests__/contracts/env-manifest.test.ts` | exists |
| SCRB-03 | Marker path + `error_code=otp_expired` logs code, never description; slice at 64 | unit (node) | `npx vitest run src/app/auth/callback/route.test.ts` | exists; add `it`s |
| All | No new type or lint errors; planning hygiene | static | `npm run typecheck && npm run lint` | exist |

### RED-first protocol per gate (PROOF-01, byte backup, never `git checkout`/`stash`)
- **SCRB-01:** write the test, run at unmodified HEAD, record the red (sentinel present). After the fix: `cp src/lib/sentry-scrub.ts <scratch>/sentry-scrub.ts.bak`, remove the `dropPostgrestFields` call, run `src/instrumentation.test.ts`, record RED naming the SCRB-01 test, `cp` back, `cmp`, GREEN.
- **SCRB-02 (four neuters, each restored and `cmp`'d):** (1) comment out the `Sentry.init(...)` call in `src/instrumentation-client.ts`, expect "envelope arrives" red; (2) set `beforeSend: (e) => e`, expect the identity pin and the sentinel/token assertions red; (3) make `withConfiguredSentryOrigin` return `csp` unchanged, expect the new CSP case red; (4) remove the `.env.example` lines, expect `env-manifest` red.
- **SCRB-03:** neuter the `console.error` block in a byte-backup copy of `src/app/auth/callback/route.ts` (or run the new test against `git show 701e4d9ca^:src/app/auth/callback/route.ts`, written to a scratch path and `cp`'d in temporarily), record RED, restore, `cmp`, GREEN.

### Sampling Rate
- **Per task commit:** the single test file the task touches.
- **Per wave merge:** the six-file set `src/instrumentation.test.ts src/instrumentation-client.test.ts src/app/auth/callback/route.test.ts src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts src/__tests__/contracts/env-manifest.test.ts tests/integration/sentry-environment.test.ts src/lib/sentry-capture.test.ts src/__tests__/critical-regressions.test.ts`, then `npm run typecheck`.
- **Phase gate:** `npm test`, `npm run typecheck`, `npm run lint`, and the `next build` smoke (A2/A3) green before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `src/instrumentation-client.test.ts`: covers SCRB-02 (jsdom; not in `vitest.node-env.ts`).
- [ ] `src/lib/sentry-scrub.ts` move lands first so the client test can import `scrubSentryEvent` for the identity pin.
- [ ] No framework install needed.

## Security Domain

`security_enforcement` is absent in `.planning/config.json`, so it is treated as enabled.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (callback logging only; no auth logic changes) | existing GoTrue flow untouched |
| V3 Session Management | no | — |
| V4 Access Control | no | — |
| V5 Input Validation | yes | DSN-derived CSP host passes `DERIVED_CSP_HOST`; `error_code`/`error` log values are `.slice(0, 64)` |
| V6 Cryptography | no | — |
| V7 Error Handling and Logging | yes | log `error_code` only, never `error_description`; the scrub is the redaction point for a third-party sink |
| V8 Data Protection | yes | `scrubSentryEvent` + `dataCollection` (`userInfo: false`, `urlQueryParams: false`); no Replay, no tracing |
| V14 Configuration | yes | CSP `connect-src` change pinned by contract tests; DSN is public by design |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| PostgREST `details`/`hint` (row values, emails) to a third party | Information Disclosure | last-hop arm in `scrubSentryEvent` (SCRB-01) |
| Share-token path or PKCE `?code=` in browser `request.url`/breadcrumbs | Information Disclosure | `scrubSharePath` walk + `urlQueryParams: false` |
| CSP directive injection via an env-derived host | Tampering | `DERIVED_CSP_HOST` charset guard, http/https only, no wildcard |
| Event spam to the public DSN | Denial of Service | accepted: DSN authorises send-only; Sentry-side rate limits and inbound filters |
| Streamed spans bypassing `beforeSendTransaction` | Information Disclosure | `traceLifecycle: "static"` and tracing off |
| Unscrubbed browser event if the init is added without the hook | Information Disclosure | behavioural identity pin on `beforeSend`/`beforeSendTransaction` (SC-2) |

## Sources

### Primary (HIGH confidence)
- `node_modules/@sentry/core`, `@sentry/browser`, `@sentry/nextjs`, `@sentry/react` 11.11.0 source and types (eventbuilder, client/index.js, data-collection, httpcontext, breadcrumbs, hasSpansEnabled, package exports): read this session.
- Executed probes in the worktree jsdom project (server build and browser build with the real `scrubSentryEvent`): outputs quoted above. Temporary probe files were deleted; `git status` is clean apart from this file.
- `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation-client.md`, `instrumentation.md`, `05-config/01-next-config-js/env.md`, `instrumentationClientInject.md`; `node_modules/next/dist/server/config-schema.js`, `lib/static-env.js`, `build/define-env.js`.
- In-repo: `src/instrumentation.ts`, `src/instrumentation.test.ts`, `src/lib/sentry-capture.ts`, `src/lib/scrub-share-path.ts`, `src/lib/seam-redaction.ts`, `src/app/auth/callback/route.ts` and test, `next.config.ts`, CSP contract test, `critical-regressions.test.ts`, `env-manifest.test.ts`, `tests/integration/sentry-environment.test.ts`, `vitest.config.ts`, `vitest.node-env.ts`, `.env.example`, `TODOS.md`, `docs/runbooks/sentry-triage.md`.
- `npm view @sentry/nextjs version` (registry).

### Secondary (MEDIUM confidence)
- esbuild bundle measurements as a proxy for client bundle size (A3).

### Tertiary (LOW confidence)
- None used. No web search was needed; no Context7 call (not authenticated; SDK source in `node_modules` was the authority).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, no new package; versions read from `node_modules`.
- Architecture: HIGH for scrub and callback; MEDIUM for the real-bundler behaviour of the client init (A2).
- Pitfalls: HIGH, each is either measured or traced to a file and line.

**Research date:** 2026-11-26
**Valid until:** 2026-12-26 (SDK is at 11.19.0 upstream; re-measure if the installed version changes)
