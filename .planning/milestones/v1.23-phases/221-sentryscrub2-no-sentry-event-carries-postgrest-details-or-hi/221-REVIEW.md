---
phase: 221-sentryscrub2
reviewed: 2026-11-27T10:32:54Z
reviewed_at_sha: 74a227fd9fb159e42cc7c1152e7bd555cae20768
depth: standard
round: 3
files_reviewed: 18
files_reviewed_list:
  - next.config.ts
  - src/instrumentation-client.ts
  - src/instrumentation.ts
  - src/lib/sentry-scrub.ts
  - src/lib/sentry-capture.ts
  - src/app/error.tsx
  - src/app/global-error.tsx
  - src/app/api/keys/feeds/route.ts
  - .env.example
  - docs/runbooks/sentry-triage.md
  - TODOS.md
  - src/__tests__/contracts/REGISTRY.md
  - src/instrumentation.test.ts
  - src/instrumentation-client.test.ts
  - src/app/auth/callback/route.test.ts
  - src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts
  - src/app/api/keys/feeds/route.test.ts
  - tests/integration/sentry-environment.test.ts
findings:
  critical: 0
  warning: 0
  info: 10
  total: 10
  necessity: 1
status: clean
---

# Phase 221: Code Review Report (round 1)

**Reviewed:** 2026-11-27T10:02:21Z, at HEAD `01b1a459`
**Depth:** standard, with the cross-file checks the brief asked for (the installed SDK and Next source were traced)
**Files Reviewed:** 17
**Status:** issues_found
**By severity:** CRITICAL 0 · HIGH 0 · MEDIUM 2 (WR-01, WR-02) · LOW 4 (IN-01 to IN-04) · INFO 2 (IN-05, IN-06)

## Summary

The scope is `git diff origin/main -- . ':!.planning'`. I read `necessity-review.md`. The worktree has neither a `.claude/skills` nor an `.agents/skills` directory.

**What holds, verified against source rather than taken from the SUMMARYs:**

- **The move is byte-identical.**
  - I diffed lines 29-475 of `src/instrumentation.ts` on origin/main against lines 17-548 of `src/lib/sentry-scrub.ts`.
  - The only differences are the additions: `POSTGREST_DROP_KEYS`, `dropDetailsAndHint` and `dropPostgrestFields`, the two dated CORRECTED docblock paragraphs, and a two-line change at the call site (`armClean`, plus `&& armClean`).
- **The arm keeps the Phase 164/209 contract: it never throws and never returns the event unscrubbed.**
  - Every read goes through `guardedRead`.
  - A `delete` is attempted, then read back.
  - A slot that cannot be cleaned is rebuilt at `extra`, and if that fails, at the event.
  - The settle pass drops the two keys again from a rebuilt copy. This is needed because `rebuildScrubbed` copies every readable key.
  - A `false` from the arm reaches `buildWithheldEvent`.
  - Nothing new runs outside the existing `try`.
- **The arm sits where the SDK actually writes the data.**
  - The SDK writes a plain-object capture to `extra.__serialized__` as `normalizeToSize(obj)`. This holds on the server (`@sentry/core` 11.11.0, `utils/eventbuilder.js:69-71`) and in the browser (`@sentry/browser`, `eventbuilder.js:17-23`).
  - `postgrest-js` 2.118 returns a non-throwing error as a JSON-parsed plain object (`processResponse`).
  - Its `PostgrestError` class, used for thrown errors and by `toOpenApiError` and `toTransportFailure`, extends `Error`. For an `Error`, the SDK ships only the name, message and stack.
  - `extraErrorDataIntegration` is not a default integration.
  - Node `LocalVariables` is opt-in through `includeLocalVariables` (`local-variables-async.js:72`).
  - In a production build, Next passes a client-thrown plain object to `reportError` raw (`client/react-client-callbacks/error-boundary-callbacks.js`), so it lands in `__serialized__` and not in a JSON message.
- **I read the bypass sites' arguments myself.**
  - `alert-digest` passes `fetchError`/`updateError` straight through. That is the canonical top-level case, and the arm covers it.
  - `admin.ts`, `preferences.ts`, `for-quants-leads-admin.ts` and `founder-lp-report` pass an `Error`, a rebuilt `Error`, or an `extra` of code, message and ids.
  - None of the sites I read passes a wrapper.
  - I did not trace what callers pass as `err` into `audit.ts` and `ops-alert`, or what `for-quants-lead` puts in its `extra`.
- **The browser init options exist in SDK 11.11.0.**
  - `dataCollection` (`core/utils/data-collection/*`) drops the query from `request.url`, the `Referer` header, and the navigation, fetch and XHR breadcrumb URLs (`breadcrumbs.js:113,153,163,205`, `httpcontext.js:20`, `helpers.js:113`).
  - `userInfo: false` sets `infer_ip: "never"` (`browser/client.js:25`).
  - No default browser integration attaches cookies or HTTP bodies. The only consumer is `httpClientIntegration`, which is not a default.
  - The real integration names are `BrowserTracing` (`browserTracingIntegration.js:13`) and `BrowserSession` (`browsersession.js:9`).
  - Console crumbs carry `category: "console"` (`core/integrations/console.js`).
- **The CSP derivation is injection-safe.**
  - `url.origin` for an http(s) URL is the scheme, host and port only, and the host must pass `DERIVED_CSP_HOST`.
  - The public key and the path never reach the header.
  - There is no other CSP setter. `src/proxy.ts` and `vercel.json` set none, and the global block in `next.config.ts` is the only CSP.
- **Next's env inlining behaves as the comments claim.**
  - `getNextConfigEnv` (`next/dist/lib/static-env.js`) skips `null`/`undefined` values.
  - Config env is spread after `NEXT_PUBLIC_*` process env (`build/define-env.js:60-61`), so config env wins.
- **The browser init cannot ship without the scrub.**
  - `instrumentation-client.ts` imports `scrubSentryEvent` statically.
  - No other `Sentry.init` and no `sentry.client.config.*` exists.
- **SCRB-03 is pinned by tests that can fail.**
  - Cases S and T assert the marker branch's redirect, the exact `[line, code, error]` arguments, the absence of the description, and the 64-character cut.
  - `route.ts` is unchanged, and lines 207-216 already log those values. This matches the CONTEXT decision "change route.ts only if the marker path does not log".
- **TODOS.md:** exactly three entries are deleted: `[209-SENTRY-DIRECT-CAPTURE-DETAILS]`, `[167.2.1-CLIENT-SENTRY-NOOP]` and `[219-CALLBACK-VERIFY-ERROR-LOG]`. This matches the ROADMAP. No other line in TODOS.md changed.
- **Runs:**
  - The four phase test files pass (153/153).
  - Four other suites that read `next.config` also pass with a DSN exported (195/195).

**Concerns:** there are two MEDIUMs. Neither is a leak the diff introduces.

1. **WR-01, pre-existing.** The server channel still sends raw query strings.
2. **WR-02, introduced as documentation.** The residual this phase records is routed to a phase whose scope does not cover it.

## Warnings

### WR-01: Server Sentry events still carry the raw request query, so `/auth/callback`'s `code` or `token_hash` can reach Sentry (MEDIUM, security; pre-existing, not introduced by this diff, not a phase-goal gap)

**File:** `src/instrumentation.ts:269` (`onRequestError`, `extra.path`) and `src/instrumentation.ts:94` (the server `Sentry.init`, which sets no `dataCollection`)

**Issue:**

- **`extra.path` keeps the query.**
  - Next documents `onRequestError`'s `request.path` as the path plus the query: `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation.md:103` ("e.g. /blog?name=foo").
  - `extra.path` is `scrubSharePath(request.path)`, which collapses share-path segments only.
  - So an uncaught throw in the callback route ships `/auth/callback?code=…` or `?token_hash=…&type=…` to Sentry.
- **`request.url` and `query_string` keep it too.** When the server SDK attaches request data, `core/integrations/requestdata.js:107-112` filters both through `dataCollection.urlQueryParams`. That defaults to `true` (`resolveDataCollectionOptions.js`), so the query is kept.
- **What can leak, and when:**
  - The route has no capture of its own, so an event exists for this URL only when a throw escapes the handler.
  - In `GET` (`src/app/auth/callback/route.ts:137-189`), only `await createClient()` runs before `exchangeCodeForSession` / `verifyOtp`. supabase-js returns auth failures rather than throwing them.
  - The realistic window is therefore a systemic `createClient()` failure, for example a misconfigured deploy. During that window every callback request is captured, and its `token_hash` has not been redeemed.
  - A PKCE `code` is not usable without the verifier cookie. An unredeemed `token_hash` is, and for `type=recovery` it signs the holder in.
- **Why record it here.**
  - This phase made the browser drop every query. The runbook "Scrub" row (`docs/runbooks/sentry-triage.md:16`) is correctly scoped to the browser.
  - The server is now the only query channel left, and nothing records it.

**Fix:** mirror the browser in one place.

```ts
// src/instrumentation.ts register()
Sentry.init({
  // ...
  dataCollection: { urlQueryParams: false },
});
// onRequestError:
path: scrubSharePath(request.path.split("?")[0]),
```

- Add a real-SDK envelope case: `onRequestError` with `request.path` set to `/auth/callback?code=<sentinel>`, asserting the sentinel is absent.
- Because the issue is pre-existing and outside the phase goal, booking it with an owner is an acceptable alternative to fixing it in this phase.

### WR-02: The recorded residual (a wrapped PostgREST object, or `details` in a caller's own `extra`) is routed to Phase 247, which does not own it (MEDIUM, security/data-integrity bookkeeping; introduced by this diff's docblocks; a phase-goal gap only as an unowned residual, with no measured leak)

**File:** `src/lib/sentry-scrub.ts:229-232`, `src/lib/sentry-capture.ts:76-82`

**Issue:**

- **What the arm leaves out.** The arm drops `details`/`hint` from the top level of `extra.__serialized__` only. That limit was chosen on purpose (RESEARCH, CONTEXT [Scrub placement]).
- **Who the docblocks name.** Two shipped docblocks route the rest to "Phase 247 SENTRYHELD owns those callers".
- **What Phase 247 actually owns.** Its ROADMAP entry (`### Phase 247:`) covers HELD-01/HELD-02: report a failing anonymous read exactly once, and throttle the landing page's social-proof capture. It is caller-only, for `failAnonRead` and `getSocialProofStats`, and owns neither nested `__serialized__` content nor `details` in a caller's `extra`.
- **A path no caller can fix.** In the browser, a GlobalHandlers unhandled rejection whose reason wraps a PostgREST error lands as `__serialized__.error.details`. An example is a rejected `{ data, error }` response. There is no capture site there for any phase to change.
- **Why that matters.** The phase goal reads "No Sentry event, from any capture site, server or browser, carries … `details` or `hint`". Its known gap now points at an owner that will not close it. That is the orphaned-pointer class that CLAUDE.md's TODOS rule (b) exists to stop.
- **No leak is proven.** None of the bypass sites I read passes a wrapper (see Summary, including the sites I did not trace).

**Fix:** either option works.

- **(a) Book and repoint.** Book a `TODOS.md` entry with a real owner, trigger and gate, covering nested `__serialized__.*.details`, caller-own `extra.details`, and the browser unhandled-rejection path. Repoint both docblocks to it in the same PR.
- **(b) Widen the arm.** Walk `__serialized__` down to the SDK's normalise depth (3) and drop `details`/`hint` at every level, using the same guarded delete, rebuild and settle sequence. This also closes the browser path that no caller can fix.

## Info (LOW and INFO; recorded here only, never booked in TODOS.md)

### IN-01 (LOW): The env inline skips the CSP's validation, and an empty `NEXT_PUBLIC_SENTRY_DSN` cannot turn the browser channel off

**File:** `next.config.ts:221-228` (compare `next.config.ts:127-138`)

**Issue:**

- **Mismatched validation.**
  - `withConfiguredSentryOrigin` refuses a DSN that is unparseable, uses a scheme other than http(s), or has a host outside `DERIVED_CSP_HOST`.
  - The `env` block inlines the same value without those checks.
  - A DSN the CSP refuses therefore still produces a browser `Sentry.init`. `BrowserSession` is filtered, so nothing is sent on page load. But every event that is captured is then blocked by the CSP, with a console violation, and the browser channel is silently dead.
- **No browser-only off switch.**
  - `process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN` treats an explicit empty `NEXT_PUBLIC_SENTRY_DSN` as unset and falls through to `SENTRY_DSN`.
  - So the browser channel cannot be turned off without also removing the server DSN.

**Fix:**

- Derive the DSN once, with one validator, and use the result for both the `env` value and the CSP.
- Use `??`, so that `NEXT_PUBLIC_SENTRY_DSN=""` means no browser init.

### IN-02 (LOW): The docs offer `NEXT_PUBLIC_SENTRY_ENVIRONMENT` as settable, but config `env` always overrides it

**File:** `docs/runbooks/sentry-triage.md:15`, `.env.example:146`

**Issue:**

- **What the docs say.** The runbook row lists the variable first, which reads as though an explicit value wins. `.env.example` offers `# NEXT_PUBLIC_SENTRY_ENVIRONMENT=` as a variable to set.
- **What the config does.** `next.config.ts:224-227` always sets it to `VERCEL_ENV ?? "development"` when a DSN exists, and config env wins over process env (`define-env.js:60-61`). Setting it is a silent no-op.
- **The two `.env.example` lines conflict.** The line above it says "the environment is always derived".

**Fix:**

- Drop that line from `.env.example`.
- Reword the runbook row to "derived at build from `VERCEL_ENV`, else `development`; not settable".

### IN-03 (LOW): BrowserTracing removal on the real `@sentry/nextjs` client is pinned only by a synthetic list

**File:** `src/instrumentation-client.test.ts:199-218`

**Issue:**

- **What each test can see.**
  - The filter test runs on a hand-built `[{ name: "BrowserTracing" }, …]`.
  - The live-client test runs on `@sentry/browser`, because the mock at `:25-43` substitutes it, and that SDK never adds BrowserTracing. So no test asserts that BrowserTracing is absent on the real nextjs client.
  - The build smoke greps strings only.
- **The risk.** If an SDK bump renamed the integration that `nextjs/build/esm/client/browserTracingIntegration.js` spreads, tracing would switch on silently.
  - Spans would still pass `beforeSendTransaction` under `traceLifecycle: "static"`.
  - But `sentry-trace`/`baggage` headers would start riding the app's fetches.
- **Already declared.** The file header lists this as a declared limit.

**Fix:** add one assertion against the real nextjs client defaults, proving that the name the filter removes is present there.

### IN-04 (LOW): A stale pointer still calls `src/instrumentation.ts` "the only Sentry init in the repo"

**File:** `src/lib/analytics-schemas.ts:55`

**Issue:** Plan 05's sweep of dated corrections missed this line. It is false now that `src/instrumentation-client.ts` exists.

**Fix:** add a dated `⛔ CORRECTED 2026-11-27 (Phase 221)` note naming both inits.

### IN-05 (INFO): Impossible-state guard, the client's `?? "development"` fallback cannot fire in a built bundle

**File:** `src/instrumentation-client.ts:24`

**Category:** necessity

**Issue:**

- `next.config.ts:221-228` inlines `NEXT_PUBLIC_SENTRY_ENVIRONMENT` under the same condition as the DSN, and its value is already `VERCEL_ENV ?? "development"`.
- So inside `if (dsn)` the environment is always inlined. The fallback, and its test at `instrumentation-client.test.ts:222-227`, cover only a harness that is not a Next build.
- It is harmless.

**Fix:** none needed. Optionally, a comment saying the fallback covers non-Next harnesses only.

### IN-06 (INFO): A hard-coded site count, and an unmeasured claim about bundle loading

**File:** `src/instrumentation.test.ts:1398`, `src/app/error.tsx:26-31`, `src/app/global-error.tsx:24-29`

**Issue:**

- **The count disagrees with its sources.** The test comment says "The 12 direct Sentry.captureException sites", while CONTEXT says 16 and a grep at HEAD gives yet another count. Regenerate it with `grep -rnaE "captureException\(" src | grep -v "\.test\.\|__tests__"` rather than restating a number.
- **The bundle claim is unmeasured.** The error-boundary corrections say the SDK loads on every page "whenever the build carried a DSN". But the import in `instrumentation-client.ts` is unconditional. Whether a DSN-less build tree-shakes it was never measured, because plan 05's smoke ran only with a DSN.

**Fix:**

- Cite the command instead of a number.
- Either measure a DSN-less build or drop the qualifier.

---

_Reviewed: 2026-11-27T10:02:21Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Fix round 1

**Fixed at:** 2026-11-27, branch `gsd/phase-221-sentryscrub2`
**Fixer:** gsd-code-fixer. The next.config.ts finding (IN-01) is left to the fixer that runs after this one.

| Finding | Status | Commit |
|---|---|---|
| WR-01 | fixed | `53fecd174` |
| WR-02 | fixed | `9d1b651f0` |
| SFH-M1 (added from the silent-failure review) | fixed | `226d8c1cd` |
| (test typing follow-up, no behaviour) | | `9621cd796` |

**Round-1 gates:** `npx vitest run src/instrumentation.test.ts tests/integration/sentry-environment.test.ts src/lib/sentry-capture.test.ts src/instrumentation-client.test.ts` is 4 files, 122/122 passed. `npm run typecheck` and `npm run lint` exit 0.

### WR-01: server query string (fixed)

- **Edits.** `src/instrumentation.ts`: `register()`'s `Sentry.init` gains `dataCollection: { urlQueryParams: false }` (dated comment, every existing option kept), and `onRequestError` writes `extra.path` as `scrubSharePath(request.path.split("?")[0])`.
- **SDK claim verified in source.** In `@sentry/core` 11.11.0 the server `requestDataIntegration` (`integrations/requestdata.js`) reads `client.getDataCollectionOptions()`. It sets `include.query_string` from `urlQueryParams !== false` (line 33) and passes `urlQueryParams` to `filterUrlQuery` for `request.url` (line 112). `filterQueryParams` returns `undefined` for `behavior === false`, which drops the whole query. `@sentry/node` and `@sentry/nextjs` are both 11.11.0 and the envelope lists `RequestData` among the default server integrations, so the option is honoured server-side.
- **Tests** (real SDK, in-memory transport; sentinels live in constants because the SDK's ContextLines integration ships source lines next to a frame).
  - `onRequestError` with a path carrying the sentinel in `token_hash`: the envelope carries no sentinel, and `extra.path` is exactly `/auth/callback` (anti-vacuity).
  - Request data on the scope with a `probe` query param: `request.url` still contains `/auth/callback`, the envelope carries no sentinel. The key is `probe` because the SDK's own sensitive-key filter already masks a `token_hash` value, which would let the case pass without the option.
- **PROOF-01.** RED on the pre-fix code (both new cases failed). Then each half neutered alone from a byte backup (`<scratchpad>/221-fix1/instrumentation.ts.fix1`): `urlQueryParams: true` fails only the request-data case, and dropping the `split` fails only the `extra.path` case. Restored with `cp` and checked with `cmp`, then GREEN.

### WR-02: nested `details`/`hint` (fixed, option (b))

- **Edit.** `dropDetailsAndHint` in `src/lib/sentry-scrub.ts` now recurses into nested objects to `POSTGREST_DROP_MAX_DEPTH = 3` (the SDK's `normalizeToSize` depth), with the same guarded read, delete and read-back. An unreadable or unwalkable nested slot returns false, so the existing rebuild-at-parent and settle pass handle it. Both docblocks (`sentry-scrub.ts`, `sentry-capture.ts`) no longer point at Phase 247. Each carries a dated CORRECTED note, with the old wording kept as lineage.
- **Still not covered, and now stated in the docblock:** `details` in a caller's own `extra`, which is not under `__serialized__`. Nothing read in round 1 passes such an `extra`.
- **Tests.** (1) Real SDK: `captureException({ status, error: { code, message, details, hint, inner: { details } } })`; the envelope carries neither sentinel and keeps `error.code` and `error.message` (anti-vacuity). (2) Guarded edge: a frozen nested object is rebuilt at `extra` without the two keys.
- **PROOF-01.** Case (1) was RED on the pre-fix code. With `POSTGREST_DROP_MAX_DEPTH` neutered to 0 from a byte backup (`<scratchpad>/221-fix1/sentry-scrub.ts.fix2`), both cases went RED. Restored with `cp` and checked with `cmp`, then GREEN.

### SFH-M1: browser channel silently off (fixed, added note)

- **Edit.** `register()`, production only (`VERCEL_ENV === "production"`): when `SENTRY_DSN` is set and `NEXT_PUBLIC_SENTRY_DSN` is not, one `console.warn` line names the cause and the remedy. It never prints the DSN.
- **Tests.** The production case warns exactly once, the message contains no DSN fragment, and the server `init` still ran. Three silent cases: browser DSN present, not production, no server DSN.
- **PROOF-01.** The warning case was RED on the pre-fix code and the three silent cases were GREEN by design. After the fix all four are GREEN.

_Fix round 1: 2026-11-27_

## Fix round 1 (next.config)

**Fixed at:** 2026-11-27, branch `gsd/phase-221-sentryscrub2`
**Fixer:** gsd-code-fixer. Code commit `b86c6663d`.

| Finding | Status | Commit |
|---|---|---|
| SFH-M2 (silent-failure review: the `env` inline and the CSP disagree on what a usable DSN is) | fixed | `b86c6663d` |
| IN-01, mismatched-validation and shadowing halves | addressed by the same commit | `b86c6663d` |
| IN-01, no browser-only off switch (an explicit empty `NEXT_PUBLIC_SENTRY_DSN` still falls through to `SENTRY_DSN`) | not changed, kept as before | |

### SFH-M2: one definition of a usable DSN (fixed)

- **Edit.** `next.config.ts` gains `sentryIngestUrl(dsn)` (parses, http(s) only, host passes `DERIVED_CSP_HOST`: exactly the checks `withConfiguredSentryOrigin` made) and `usableSentryDsn()` (the first USABLE of `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_DSN`). `withConfiguredSentryOrigin` now calls `usableSentryDsn()`, and the `env` block inlines `usableSentryDsn()?.dsn`, so one DSN feeds both. An unusable explicit value no longer shadows a valid `SENTRY_DSN`. The CSP still reads the env when called, as before.
- **Build warning.** When a DSN variable is set but none is usable, config load prints one `console.warn` naming the cause (`[next.config] a Sentry DSN is set but unusable for the browser ...; browser reporting is off`). It never prints the DSN or its key. With no DSN at all nothing is printed and both `env` values stay undefined, as before.
- **Tests** (existing contract file `src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts`, fake labels only): an ftp-scheme DSN and an underscore-host DSN each give `env.NEXT_PUBLIC_SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_ENVIRONMENT` undefined, the literal CSP, and exactly one warning without the key; an invalid `NEXT_PUBLIC_SENTRY_DSN` with a valid `SENTRY_DSN` inlines the valid one, admits its origin and does not warn; no DSN at all does not warn.
- **PROOF-01.** On the pre-fix `next.config.ts` (byte backup `<scratchpad>/221-fix2/next.config.prefix.bak`) the new cases were RED: 3 failed, 27 passed of 30 (the two `it.each` rows and the shadowing case; the no-DSN case is GREEN by design). After the fix: 30/30 GREEN. With the fix neutered in the file (pick-first-truthy restored in `usableSentryDsn`, from the byte backup `<scratchpad>/221-fix2/next.config.fixed.bak`) the same 3 went RED again. Restored with `cp` and checked with `cmp`.
- **Gates.** `npx vitest run` over the contract file, `contracts-registry.test.ts`, `critical-regressions.test.ts`, `env-manifest.test.ts` and `src/instrumentation-client.test.ts`: 5 files, 291/291 passed. `npm run typecheck` and `npm run lint` exit 0.

_Fix round 1 (next.config): 2026-11-27_

## Round 2 re-review

**Reviewed:** 2026-11-27T10:18:38Z, at HEAD `afd3fcae2`
**Scope:** `git diff 01b1a4597..HEAD -- . ':!.planning'`, the four fix commits `53fecd174`, `9d1b651f0`, `226d8c1cd` and `b86c6663d` (plus the test-typing commit `9621cd796`). Judged against WR-01, WR-02, SFH-M1 and SFH-M2 above. The installed SDK (`@sentry/*` 11.11.0) and Next (16.4.2) sources were read for every claim below.
**Depth:** standard, with the cross-file checks against the SDK and Next sources.
**Status after round 2:** issues_found. One MEDIUM is open: **WR-03**, which leaves WR-01 partly open.

### Verdict per round-1 finding

| Finding | Verdict | Evidence |
|---|---|---|
| WR-01, server query string | **Closed for the error-event channels it named; partly open overall, see WR-03** | See "WR-01" below. |
| WR-02, nested `details`/`hint` | **Closed** | See "WR-02" below. |
| SFH-M1, browser channel silently off | **Closed** | See "SFH-M1" below. |
| SFH-M2, one usable-DSN pick | **Closed** | See "SFH-M2" below. |

#### WR-01

- **`extra.path`.** `src/instrumentation.ts:291` cuts at `?` before the share-path scrub. Cutting only removes characters, so the Phase 164 share-token redaction still applies to the path, which is where the token sits.
- **`request.url` and `query_string`.** Server `Sentry.init` now carries `dataCollection: { urlQueryParams: false }` (`src/instrumentation.ts:136`).
  - `resolveDataCollectionOptions.js` resolves every other key with `dc.<key> ?? DEFAULTS.<key>`.
  - The `client.js:115` constructor uses that same resolver whether or not `dataCollection` is passed.
  - So passing a partial object widens nothing: `userInfo`, `cookies`, headers and bodies stay at their defaults.
  - The SDK's own incoming-request span (`httpServerSpansIntegration.js:59-61`) also routes `url.full`/`url.query` through `filterCollectedUrl*`.
- **What the option does not reach** is attributes set by anything other than those integrations. That gap is WR-03.

#### WR-02

- **The walk.** `dropDetailsAndHint` (`src/lib/sentry-scrub.ts:218-252`) recurses into nested objects and arrays to `POSTGREST_DROP_MAX_DEPTH = 3`.
- **Depth 3 is enough.** The SDK runs `normalizeToSize(obj, 3)` in the event builder, and `prepareEvent.js:168-169` normalises `event.extra` to depth 3 again. So by the time `beforeSend` runs, `__serialized__` has objects at most at levels 0-1, and deeper values are `"[Object]"` strings. Three levels is more than the SDK can deliver.
- **The never-throw contract holds.**
  - `Object.keys` is inside `try`.
  - Every read goes through `guardedRead`.
  - The `delete` is in `try` and is read back.
  - Recursion is bounded by the depth cap.
  - A nested slot that is unreadable or cannot be cleaned returns `false`, so `cleanOrWithhold` rebuilds `__serialized__` at `extra`.
  - The settle pass at `:302` runs the nested walk again on the rebuilt copy. That copy is plain and writable, so the walk succeeds.
- **The never-unscrubbed contract holds.** A `false` still reaches `buildWithheldEvent`, and nothing runs outside the existing `try` in `scrubSentryEvent`.
- **Mutation is safe.** `__serialized__` is the SDK's normalised copy, so deleting from it never touches the caller's object.

#### SFH-M1

- **The condition.** `register()` (`src/instrumentation.ts:95-104`) warns when `VERCEL_ENV === "production"`, `SENTRY_DSN` is set and `NEXT_PUBLIC_SENTRY_DSN` is not.
- **It does not fire falsely on every start.** `next/dist/build/define-env.js` spreads `nextConfigEnv` into the define map for every compiler (it is not gated on `isClient`). So `process.env.NEXT_PUBLIC_SENTRY_DSN` in the server instrumentation bundle is the build-time value, exactly the "this build carries" condition the message claims.
- **The message names no DSN.**

#### SFH-M2

- **One pick.** `usableSentryDsn()` (`next.config.ts:134`) feeds both the CSP (`:163`) and the `env` inline (`:233`, `:262-265`), and it applies the same three checks `withConfiguredSentryOrigin` made before.
- **The build warning** fires only when a DSN is set and none is usable, and it prints neither the DSN nor its key.
- **Nothing regressed.** The server init still reads `SENTRY_DSN` raw.

### Can the new tests fail?

- **Run.** `npx vitest run src/instrumentation.test.ts src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts` passes 111/111 at `afd3fcae2`.
- **Judged by inspection only.** The worktree is read-only for this review, so I did not neuter the code in place, and I did not reproduce the fixer's PROOF-01 runs.
- **By inspection, each new case asserts something the pre-fix code violates.**
  - **WR-01:** the `extra.path === "/auth/callback"` anti-vacuity check, and a non-masked `probe` key that only `urlQueryParams: false` removes.
  - **WR-02:** a real-SDK `error.details` at level 1, plus the frozen nested fixture.
  - **SFH-M1:** an exactly-once warning, plus the `sentryInitMock` anti-vacuity check.
  - **SFH-M2:** the env value, the CSP literal and the warn count.
- **One probe is vacuous** (IN-07). The rest can fail.

### WR-03: Every sampled server transaction still carries the raw request query in Next's own `http.target` span attribute, so `/auth/callback`'s `token_hash`/`code` reaches Sentry and `urlQueryParams: false` does not touch it (MEDIUM, security; WR-01 is partly open; the channel predates the phase, and round 1 missed it)

**File:** `src/instrumentation.ts:110-136` (server `Sentry.init`: `tracesSampleRate: 0.1`, `traceLifecycle: "static"`, `beforeSendTransaction: scrubSentryEvent`, and the WR-01 `dataCollection` option)

**Issue:**

- **Next writes the raw URL itself.** It sets `'http.target': req.url` (path plus query) on its own `BaseServerSpan.handleRequest` span. It does this both in the app-route template that `src/app/auth/callback/route.ts` compiles into (`node_modules/next/dist/build/templates/app-route.js:426-432`) and in `server/base-server.js:463-469` for the next-server-wrapped path.
- **The SDK filters only its own attributes.** `filterCollectedUrl*` is applied where Sentry's own integrations create `url.full`/`url.query`. There is no global attribute filter: `client.js` only exposes `getDataCollectionOptions()`, and `tracing/spans/envelope.js` reads only `userInfo`.
- **`scrubSentryEvent` does not cover it.** It applies `scrubSharePath` only (`src/lib/scrub-share-path.ts:98-99`), which rewrites the `/factsheet-share/<token>` segment and leaves query strings alone.
- **Proved against the installed SDK.**
  - Setup: a probe script (`probe2.cjs`, under the session scratchpad) ran `@sentry/node` 11.11.0 with `tracesSampleRate: 1`, `traceLifecycle: "static"`, `dataCollection: { urlQueryParams: false }` and an in-memory transport.
  - It shipped a root span with `"http.target": "/auth/callback?token_hash=ROOT-SENTINEL&type=recovery"` and a child with `"http.target": "/auth/callback?code=CHILD-SENTINEL"`.
  - Both sentinels reached the transaction envelope.
  - So did a hand-set `url.full`, which shows that the filter applies when the SDK's integrations create the attribute and not at send time.
- **Corroborated by this repo's own test.** The note at `src/instrumentation.test.ts:213-219` records `contexts.trace.data.http.target` being captured off the wire from a real `next start` server.
- **What leaks, and when:**
  - The trigger is any sampled transaction (10%), not only a throw that escapes the handler. Error events do not carry span data: `spanToTraceContext` returns ids only.
  - In the success path, the transaction ships after `verifyOtp`/`exchangeCodeForSession` has redeemed the token, so the leaked value is usually spent.
  - The usable-token window is the same one WR-01 named: a handler failure before redemption, for example a systemic `createClient()` failure, with an unredeemed `type=recovery` `token_hash`.
  - The harm and window are the same as WR-01 and the trigger is broader, so the rating is the same MEDIUM.
- **Why it is a round-2 finding.**
  - The WR-01 fix comment (`src/instrumentation.ts:132-135`) says the server init "Mirrors the browser init, which drops every query too", and commit `53fecd174` says server events "no longer carry the request query string". Both are true only for error events.
  - The new WR-01 tests drive error events only, so they cannot see this channel.
- **Unverified limit.** I have not observed a Vercel-deployed `/auth/callback` transaction. The claim rests on the Next template source, the SDK probe and the `next start` capture note.

**Fix:** strip the query from URL-bearing span attributes before the transaction is sent, in one place.

- **Option 1, a static `beforeSendSpan`.** `client.js:763-799` applies it to the root span JSON (`contexts.trace`) and to every `spans[]` entry. Under `traceLifecycle: "static"` it must be wrapped with `Sentry.withStaticSpan`, or the SDK ignores it (`client.js:123-127`).
  ```ts
  // register(), beside beforeSendTransaction
  beforeSendSpan: Sentry.withStaticSpan((span) => {
    const data = span.data as Record<string, unknown> | undefined;
    for (const k of ["http.target", "url.full", "http.url"]) {
      const v = data?.[k];
      if (typeof v === "string") data![k] = v.split("?")[0];
    }
    return span;
  }),
  ```
- **Option 2, the same strip inside a guarded `beforeSendTransaction` wrapper** that runs ahead of `scrubSentryEvent`.
- **Either way, add a real-SDK transaction case.** Start a sampled span carrying `http.target: "/auth/callback?probe=<sentinel>"` through the registered options, flush, and assert that the sentinel is absent. Also assert that the path is present, as the anti-vacuity check.
- **Correct the overclaiming comment** at `:132-135` in the same change.

### Info (round 2; LOW, recorded here only, never booked in TODOS.md)

#### IN-07 (LOW): the `inner: { details }` probe in the WR-02 real-SDK test is vacuous

**File:** `src/instrumentation.test.ts` (the `WR-02: a PostgREST error wrapped under a nested key` case)

**Issue:** `prepareEvent.js:168-169` normalises `extra` to depth 3, which turns `__serialized__.error.inner` into the string `"[Object]"` before `beforeSend` runs. So the "second level" sentinel would be absent even with no nested walk. The case still bites through `error.details` at level 1, so the test as a whole can fail. Only the comment's claim about the second level is wrong.

**Fix:** drop the `inner` probe, or say in the comment that the SDK truncates it.

#### IN-08 (LOW): the SFH-M1 remedy is wrong when `SENTRY_DSN` is set but unusable for the browser

**File:** `src/instrumentation.ts:95-104`, `next.config.ts:233-241`

**Issue:** After SFH-M2, a `SENTRY_DSN` that fails `DERIVED_CSP_HOST` (or is not http(s)) is not inlined. The startup line then says "Redeploy so next.config inlines it", which a redeploy cannot fix. The build-time warning names the real cause, so the operator is not left with no signal.

**Fix:** reword it to "Redeploy, or check the build log for an unusable-DSN warning".

_Round 2 re-review: 2026-11-27T10:18:38Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Fix round 2

**Fixed at:** 2026-11-27, branch `gsd/phase-221-sentryscrub2`
**Fixer:** gsd-code-fixer. Code commit `f1b3cc322`. A re-review of this commit is still pending, so the frontmatter `status: fixed` records the fixer's view, not a clean verdict.

| Finding | Status | Commit |
|---|---|---|
| WR-03 | fixed | `f1b3cc322` |

**Round-2 gates:** `npx vitest run src/instrumentation.test.ts tests/integration/sentry-environment.test.ts src/lib/sentry-capture.test.ts src/instrumentation-client.test.ts` is 4 files, 124/124 passed. `npm run typecheck` and `npm run lint` exit 0. Run in the worktree, which shares the main checkout's `node_modules`.

### WR-03: span URL attributes carried the query (fixed)

- **Mechanism, confirmed in source.** `app-route.js:426-432` sets `'http.target': req.url`. `client.js` `processBeforeSend` applies a static `beforeSendSpan` to the root span JSON and to every `spans[]` entry. `merge(event, convertSpanJsonToTransactionEvent(...))` runs with `levels = 2`, so `contexts.trace` is replaced wholesale and a deleted key stays deleted. A throwing callback ships the span unmodified (`applyBeforeSendSpanCallback`), so the callback must not throw.
- **Edit.** `src/instrumentation.ts`: a module-private `stripSpanUrlQuery` cuts everything from `?` in `http.target`, `http.url` and `url.full`, and deletes `url.query`. `register()`'s `Sentry.init` gets `beforeSendSpan: Sentry.withStaticSpan(stripSpanUrlQuery)` beside `beforeSendTransaction` (so `scrubSentryEvent` still runs afterwards). If the attribute map cannot be rewritten (a frozen object), the span goes out with an empty attribute map rather than with the query. The round-1 comment that said the server init "drops every query too" carries a dated CORRECTED note, with the old wording kept as lineage.
- **Not touched, on purpose.** Span descriptions and the transaction name: Next names its request span `${method} ${srcPage}` (the route, no query), and a `?` in a description is legitimately a SQL placeholder in database spans, so a cut at `?` would damage those. The browser init: it has no tracing, so the channel does not exist there. `next.config.ts`: untouched.
- **Mock updates.** `src/instrumentation.test.ts` mocks `@sentry/nextjs` for `register()`; the mock now carries the REAL `withStaticSpan`, because it stamps the marker the real SDK reads. `tests/integration/sentry-environment.test.ts` mocks `{ init }` only, so its two `doMock`s gain a passthrough `withStaticSpan` (the file's regex read of `Sentry.init(...environment:` is unaffected and stays green).
- **Tests** (real SDK, in-memory transport, sentinel in a constant). (1) A sampled root span with `http.target`, `url.full` and `url.query`, and a child with `http.target` and `http.url`, all carrying `/auth/callback?token_hash=...`: the envelope has no sentinel, and `http.target` is exactly `/auth/callback` on the root and the child, with the `url.full` and `http.url` paths kept (anti-vacuity). (2) The registered hook on a frozen attribute map returns an empty map, with no sentinel.
- **PROOF-01.**
  - Pre-fix code: case (1) RED, `Received: "/auth/callback?token_hash=TOKENHASH-SENTINEL&type=recovery"`.
  - Hook neutered to a passthrough, from the byte backup `<scratchpad>/221-fix3/instrumentation.ts.fixed`: case (1) RED again, same message.
  - The `catch` branch neutered to `return span`: case (2) RED.
  - Each restore was `cp` from the backup and `cmp`, then GREEN.
- **Note.** Adding one more real `init` per file pushes the vitest run past Node's default of 10 `beforeExit` listeners, which prints a `MaxListenersExceededWarning` (a warning only; `real.close()` does not remove the SDK's listener).

_Fix round 2: 2026-11-27_

## Round 3 re-review

**Reviewed:** 2026-11-27T10:32:54Z, at HEAD `74a227fd9`
**Scope:** fix commit `f1b3cc322`: `src/instrumentation.ts`, `src/instrumentation.test.ts` and `tests/integration/sentry-environment.test.ts`. Judged against WR-03 above. The installed `@sentry/*` 11.11.0 and Next 16.4.2 sources were read for every claim below.
**Depth:** standard, with cross-file checks against the SDK and Next sources, and two probes run against the installed SDK.
**Status after round 3:** clean. WR-03 is closed, and no new MEDIUM or higher was found. Two new LOW items are recorded below (IN-09, IN-10).

### WR-03: closed

- **The hook is applied.**
  - `register()` passes `beforeSendSpan: Sentry.withStaticSpan(stripSpanUrlQuery)` (`src/instrumentation.ts:162`).
  - `processBeforeSend` (`@sentry/core` `client.js:763-799`) takes it only when `isStaticBeforeSendSpanCallback` sees the `_static` marker that `withStaticSpan` stamps.
  - It runs on the root span JSON first, then on every `spans[]` entry, and only after that on `beforeSendTransaction`, so `scrubSentryEvent` still sees the result.
  - The root result goes back through `merge(event, convertSpanJsonToTransactionEvent(...))`. `merge` with `levels = 2` replaces `contexts.trace` wholesale, so the cut values and the deleted `url.query` stay that way.
  - `@sentry/nextjs`'s own `init` neither overrides nor wraps `beforeSendSpan`.
  - The edge build re-exports `withStaticSpan` from `@sentry/vercel-edge`: `typeof` on `build/cjs/edge/index.js` is `function`. So `register()` cannot throw there on a missing export.
- **Probe 3, `<scratchpad>/221-r3/probe3.cjs`.**
  - Setup: the hook copied byte-for-byte from `f1b3cc322`, run through both `@sentry/nextjs`'s real server `init` (its Next span hooks, the `preprocessEvent` URL metadata and requestData) and plain `@sentry/node`. Options: `traceLifecycle: "static"`, `tracesSampleRate: 1`, `dataCollection: { urlQueryParams: false }`.
  - Input: a Next-shaped root span (`next.span_type: BaseServer.handleRequest`) carrying `http.target`, `url.full` and `url.query` with query sentinels, plus a child carrying `http.target` and `http.url`.
  - Planted alongside: a `normalizedRequest` with a query in `url` and in `query_string`.
  - **With the hook:** all five span sentinels are absent from the envelope, `http.target` is `/auth/callback` on both spans, and the transaction name is `GET /auth/callback`.
  - **With the hook removed:** all five come back, in both modes.
  - `request.url` and `query_string` stay clean either way, because requestData's `filterUrlQuery` handles them.
  - My round-2 `probe2.cjs` result is reversed.
- **Probe 4, `<scratchpad>/221-r3/probe4.cjs`.** Real outgoing `fetch` and `http.get` calls with query sentinels, run under the nextjs `init`.
  - Both SDK-created client spans are named `GET http://127.0.0.1:<port>/rest/v1/t`, and no sentinel appears in any attribute.
  - Next's own fetch spans, which would carry a raw `fetch GET <url>` description, are disabled: `@sentry/nextjs` `init` sets `NEXT_OTEL_FETCH_DISABLED=1`.
- **The other URL attributes the brief named are clean.**
  - Next sets `next.route`, `http.route` and `next.span_name` from the route pattern (`app-route.js:405-409`, `base-server.js:496-502`), never from the URL.
  - Next names its request span `${method} ${srcPage}` or `${method}`. The SDK's `enhanceHandleRequestRootSpan` then runs `stripUrlQueryAndFragment` on the name and renames it from the route.
  - The transaction's `request.url` is rebuilt by `setUrlProcessingMetadata` from the route, `http.target` and the referer, and is then filtered by requestData. It was clean in both probes.
  - The one exception is IN-10.
- **Unverified limit, unchanged from round 2.** No real `next start` or Vercel request was driven. The verdict rests on the Next source, the SDK source and the two probes.
  - The probes PLANTED the request headers. The header set of a real Next or Vercel request was not enumerated.
  - Request headers ship verbatim in two places (see IN-09), so the ruling-out below covers `Referer` only, not every header a platform might add.

### Never-throw and never-unscrubbed

- **The whole body is inside `try`.** On a throw, the hook returns a fresh `{ ...span, data: {} }` (`src/instrumentation.ts:112`).
- **The catch path does not throw.** The SDK hands the hook plain objects: `convertTransactionEventToSpanJson` builds the root JSON, and child spans come from `spanToJSON`. Spreading a plain object cannot throw, so the SDK's "send the span unmodified" fallback (`applyBeforeSendSpanCallback`) is not reachable from this hook.
- **An empty map is safe.** It replaces `contexts.trace.data` wholesale through `merge` at level 0.
- **No new path skips the scrub.** `beforeSendTransaction: scrubSentryEvent` still runs afterwards on every transaction.
- **Necessity: not recorded.** The `catch` branch cannot run from the SDK. The necessity rubric classes code that never runs as dead code, not as necessity. It also counts a deliberate guard at a library boundary as defence in depth. So it is noted here and not booked.

### Can the new tests fail?

- **Run.** `npx vitest run src/instrumentation.test.ts tests/integration/sentry-environment.test.ts` passes 89/89 at `74a227fd9`.
- **This rests on three kinds of evidence, none of them an in-place neuter by me** (the worktree is read-only for this review):
  - inspection of the two new cases;
  - the fixer's PROOF-01 runs, recorded under "Fix round 2";
  - probe 3 with the hook removed, which reproduces the exact pre-fix envelope values the first case asserts against.
- **Case 1** (`src/instrumentation.test.ts:1641`) runs the REGISTERED options through the real SDK, because the mock passes the real `withStaticSpan` through. It asserts exact path values on the root and the child, and that the sentinel is absent. A passthrough hook fails it, as probe 3's neutered run shows.
- **Case 2** (`:1682`) uses a frozen map. In strict-mode ESM the write throws, so the case goes RED if `catch` returns `span`. It tests a branch the SDK cannot reach (see above), but it pins the contract and does not mislead.
- **The `sentry-environment.test.ts` passthrough** (`:108`, `:120`) only keeps `register()` from throwing under a mock that has `init` alone. That is correct.

### Info (round 3; LOW, recorded here only, never booked in TODOS.md)

#### IN-09 (LOW): a same-origin `Referer` still carries a query to Sentry, on transactions and on error events

**File:** `src/instrumentation.ts:172` (the `dataCollection` option), `src/app/api/alerts/ack/route.ts:180`, `next.config.ts:410`

**Issue:**

- **Two places carry the header.** `dataCollection.httpHeaders.request` defaults to `true` (`resolveDataCollectionOptions.js:6`). Only header names are filtered, and `referer` is not a sensitive name. So the raw `Referer` ships as:
  - `request.headers.referer`, on errors and on transactions;
  - the root-span attribute `http.request.header.referer`, written by `@sentry/nextjs` `addHeadersAsAttributes` at span start.
- **Neither place touches it.** `urlQueryParams: false` does not, and the new hook does not either.
- **The header is real.** The SDK's server subscription builds `normalizedRequest.headers` from the live request (`server-subscription.js:53-68`).
- **Measured.** In probe 4, `REFERER-SENTINEL` reached both places with the hook in place.
- **Of the surfaces I checked, the only carrier is the alert-ack confirm page.**
  - Checked: every `searchParams` and `useSearchParams()` reader under `src/app` and `src/components`, and a grep for `.get("t|sig|key|invite|state|token|code|secret|otp|nonce")`.
  - No PAGE keeps an auth-grade secret in its own query. `reset-password` reads `link=expired|error`, `login` reads `next`/`redirect`/`error`, and the rest read tabs, `source`, `ids` or prefill.
  - The secret-bearing query readers are all route handlers: `/auth/callback`, `/api/alerts/ack` and `/api/verify-strategy/[id]/status`.
  - The carrier: `GET /api/alerts/ack?id=..&t=..` renders a form that POSTs same-origin to the same URL.
  - The global policy is `strict-origin-when-cross-origin`, and only `/factsheet-share` gets `no-referrer`. So the POST, and the 303-redirected `GET /allocations` after it, carry the full confirm URL with `t` as `Referer`.
- **The auth flows are ruled out.** Every `/auth/callback` exit is a `NextResponse.redirect` (`route.ts:50-246`). A redirect keeps the initiator's referrer, which is the mail client's and cross-origin, so it is origin-only.
- **Path tokens are ruled out.** A path token in a `Referer` is already redacted by `scrubSentryEvent`'s whole-event walk.
- **Why LOW, not MEDIUM like WR-01/WR-03.** It rests on the token's value alone. The value is a one-time ack capability for one alert, and the most it allows is marking that alert acknowledged. It is not an account-takeover token.
  - The window is NOT measured. Any same-origin request from the confirm page, a favicon for example, would carry the token before it is spent. So no claim is made that it is usable "only when the POST fails".

**Fix:** either of:

- extend `stripSpanUrlQuery` and the event walk to cut the query from `referer`;
- give `/api/alerts/ack` a route-scoped `Referrer-Policy: no-referrer` beside the share-lane block in `next.config.ts`.

The second is the smaller change and also covers Vercel's logs.

#### IN-10 (LOW): the root transaction name can carry the raw query, but only on a route this build does not have

**File:** `src/instrumentation.ts:99-114` (`stripSpanUrlQuery` leaves the span description alone, as the fix round documented)

**Issue:**

- **The SDK branch.** `@sentry/nextjs` `enhanceHandleRequestRootSpan` renames a root span named exactly `GET /_error` to the method plus raw `http.target`. It does this at span end, before `beforeSendSpan` runs.
- **Probe 4 shows it.** With a `next.route: /_error` root, the transaction name and the envelope header's trace context both carried `?token_hash=ERRORNAME-SENTINEL`, hook or no hook.
- **It is unreachable here.** This rests on the build manifest; the missing `pages` directory (neither `src/pages` nor `pages` exists) only corroborates it.
  - The worktree's local build lists only `/500: pages/500.html` in `.next/server/pages-manifest.json`, with no `/_error` page function. That build has `BUILD_ID` `WyyHAri9Romdv4i-9Bsa3` and its manifest is dated 2026-11-27 11:27 local time. It is a local build, not the deployed one.
  - The branch matches `/_error` alone, not `/500`.
- **It is latent.** The channel opens if a pages-router `_error` is ever added.

**Fix:** none needed now. If a pages `_error` ever lands, cut the query from the root span's description when `op` is `http.server`. That is safe: the database-span `?` concern does not apply to the root.

_Round 3 re-review: 2026-11-27T10:32:54Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
