# Phase 221: SENTRYSCRUB2 - Pattern Map

**Mapped:** 2026-11-26
**Files analyzed:** 11 (4 new, 7 modified) plus 6 docs/pointer edits listed at the end
**Analogs found:** 11 / 11 (all git-tracked; verified with `git ls-files`)

All line numbers are at worktree HEAD. Plans should cite symbols, not lines (`plan-anchor-verify` re-resolves `file:line` anchors).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `src/lib/sentry-scrub.ts` (NEW, moved from `src/instrumentation.ts` lines 29-471) | utility (event scrub) | transform | `src/instrumentation.ts` itself (it is the move source) | exact |
| `src/instrumentation.ts` (MOD: import + re-export; `register()` untouched) | config / hook | request-response | itself | exact |
| `src/instrumentation-client.ts` (NEW) | config (browser SDK init) | event-driven | `register()` in `src/instrumentation.ts:528-568` | exact (same options, browser SDK) |
| `next.config.ts` (MOD: `env` inline + `withConfiguredSentryOrigin`) | config | request-response (headers) | `withConfiguredSupabaseOrigin` in `next.config.ts:62-110` | exact |
| `src/instrumentation.test.ts` (MOD: SCRB-01 gate + companions) | test (real-SDK envelope) | event-driven | `[209 CR-01/CR-02]` describe at `:1119` and `[209 SC2]` at `:274` | exact |
| `src/instrumentation-client.test.ts` (NEW, jsdom project) | test | event-driven | `[209 CR-01/CR-02]` harness (transport shape) + `src/instrumentation.test.ts:7-13` mock shape | role-match |
| `src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts` (MOD) | test (contract) | request-response | itself | exact |
| `src/app/auth/callback/route.test.ts` (MOD: marker-path log gate) | test | request-response | tests "H" (`:349-388`), "K" (`:390-`), "Q" (`:531`) | exact |
| `src/app/auth/callback/route.ts` | route | request-response | NO CHANGE (log already at `:207-216`, before marker redirect) | n/a |
| `.env.example` (MOD: commented reference lines) | config | n/a | `SENTRY_DSN` block at `:138-141` | exact |
| `TODOS.md`, `CHANGELOG.md`, `VERSION`/`package.json` | ledger | n/a | project rules in CLAUDE.md | n/a |

## Pattern Assignments

### `src/lib/sentry-scrub.ts` (utility, transform) — SCRB-01 arm + the move

**Analog:** `src/instrumentation.ts`. What moves: everything from the `// Phase 164 / SHARE-01` banner (line 29) through the end of `scrubSentryEvent` (line 471): `SENTRY_WITHHELD_*`, `WithheldReason`, `SlotRead`, `guardedRead`, `scrubSlot`, `SCRUB_REBUILT_MARKER_KEY`, `WalkContext`, `rebuildScrubbed`, `withholdSlot`, `cleanOrWithhold`, `SDK_LIVE_OBJECT_KEYS`, `scrubRecordStrings`, `buildWithheldEvent`, `scrubSentryEvent`. Docblocks move with them. Stays in `instrumentation.ts`: `SOFT_SKIP_PROD_KEYS`, `warnUnsetSoftSkipKeys`, `SHARE_TOKEN_SECRET_MIN_LENGTH`, `shareTokenSecretBootError`, `register`, `wizardPageLoadIdTag`, `scrubWrappedPlainObjectError` (uses `scrubSeamErrorForCapture`), `onRequestError`. After the move, grep whether `scrubSharePath` is still used in what stays in `instrumentation.ts` before dropping its import (line 1); `scrubSeamErrorForCapture` (line 2) stays.

**Imports pattern** (`src/instrumentation.ts:1`): the moved module needs only
```typescript
import { scrubSharePath } from "@/lib/scrub-share-path";
```
(no `server-only`, no `next/*`; both lib modules have zero imports). Do NOT add `import "server-only"` — the browser init imports this file.

**Guarded read primitive to reuse** (`instrumentation.ts:55-61`):
```typescript
function guardedRead(holder: unknown, key: string | number): SlotRead {
  try {
    return { ok: true, value: (holder as Record<string | number, unknown>)[key] };
  } catch {
    return { ok: false };
  }
}
```

**Rebuild-at-nearest-writable-parent primitive to reuse** (`instrumentation.ts:197-209`): `cleanOrWithhold(parent, key, ctx, clean)` returns true when the child is clean or was rebuilt at this parent; it is the call the new arm composes.
```typescript
function cleanOrWithhold(parent: unknown, key: string | number, ctx: WalkContext, clean: (child: unknown) => boolean): boolean {
  const read = guardedRead(parent, key);
  if (!read.ok) return withholdSlot(parent, key, undefined, ctx);
  const child = read.value;
  if (child === null || typeof child !== "object") return true;
  if (clean(child)) return true;
  return withholdSlot(parent, key, child, ctx);
}
```

**Insertion point for the new arm** (`scrubSentryEvent`, `instrumentation.ts:450-458`): inside the existing `try`, after `ctx` is built and before `scrubRecordStrings`:
```typescript
const eventId = guardedRead(event, "event_id");
const ctx: WalkContext = { eventId: ..., channel: null };
const rootClean = scrubRecordStrings(event, ctx);          // <- arm goes just above this line
return rootClean ? event : (buildWithheldEvent(event, "root") as unknown as T);
```
Skeleton (`dropKeys` / `dropPostgrestFields`, then `const armClean = dropPostgrestFields(event, ctx); const rootClean = scrubRecordStrings(event, ctx) && armClean;`) is in 221-RESEARCH.md "Code Examples > SCRB-01 arm". Constraints to carry into the plan: (1) write nothing when `extra` / `__serialized__` is absent or holds neither key, because the existing frozen-`extra` cases assert `out.extra` equals exactly `{ path: PLACEHOLDER, scrub_rebuilt: "0" }`; (2) after `withholdSlot` rebuilds, re-read `__serialized__` and drop the keys again (Pitfall 2: `rebuildScrubbed` copies every readable key); (3) only `extra.__serialized__`, top level only.

**Docblock correction:** `scrubSentryEvent`'s docblock lines 408-414 (`⛔ SENTRY IS SERVER-ONLY IN THIS REPO`) get a dated `⛔ CORRECTED 2026-11-26 (Phase 221)` note, lineage kept (repo practice: dated corrections, never rewrites).

**Re-export from `src/instrumentation.ts`:** `register()` needs a normal import (it wires `beforeSend: scrubSentryEvent` at `:555-556`), plus `export { scrubSentryEvent } from "@/lib/sentry-scrub";` per CONTEXT.

---

### `src/instrumentation-client.ts` (config, event-driven) — SCRB-02

**Analog:** `register()` in `src/instrumentation.ts:528-558`. Copy the hook wiring and the two guard comments' substance; swap the DSN source and add the browser-only options from RESEARCH Q4.

**Server init to mirror** (`instrumentation.ts:530-557`, option names that must carry over verbatim):
```typescript
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.VERCEL_ENV ?? "development",
  traceLifecycle: "static",
  beforeBreadcrumb: (crumb) => (crumb.category === "console" ? null : crumb),
  beforeSend: scrubSentryEvent,
  beforeSendTransaction: scrubSentryEvent,
});
```
**Client differences (RESEARCH Q4, measured against SDK 11.11.0):** `dsn` from literal `process.env.NEXT_PUBLIC_SENTRY_DSN` (no init when unset); `environment` from literal `process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "development"`; NO `tracesSampleRate`/`tracesSampler` key (`0` still enables spans); `dataCollection: { userInfo: false, urlQueryParams: false }` (no `sendDefaultPii` in this SDK); `integrations: (defaults) => defaults.filter((i) => i.name !== "BrowserTracing" && i.name !== "BrowserSession")`; no `replayIntegration`; no required exports (do not export `onRouterTransitionStart`). Import shape: `import * as Sentry from "@sentry/nextjs"; import { scrubSentryEvent } from "@/lib/sentry-scrub";`.

**Constraints:**
- Read env keys as LITERAL `process.env.NEXT_PUBLIC_SENTRY_DSN` / `process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT` (Next inlines literals only; `env-manifest.test.ts` also scans for literal reads).
- Do NOT edit or refactor `register()`'s `Sentry.init({...})` text: `tests/integration/sentry-environment.test.ts:35-45` regex-reads `src/instrumentation.ts` for `/Sentry\.init\([\s\S]*?environment\s*:/` and `/process\.env\.VERCEL_ENV/`.
- Comments carry phase/decision lineage (Phase 221, D-ids, why `traceLifecycle: "static"` and why `0` is not off), matching the Phase 209 comment style at `instrumentation.ts:537-554`.

---

### `next.config.ts` (config, request-response) — DSN inline + CSP

**Analog:** `withConfiguredSupabaseOrigin` (`next.config.ts:62-110`) and its call site (`:365-378`).

**Reusable helpers already in the file** (`:19`, `:28-48`): `DERIVED_CSP_HOST = /^[a-z0-9.-]+$/` and `cspSourceAllows(source, scheme, hostname, port)`.

**Derivation skeleton to copy** (`:62-110`), minus the ws twin (Sentry ingest is fetch only):
```typescript
function withConfiguredSupabaseOrigin(csp: string): string {
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!configured) return csp;
  let url: URL;
  try { url = new URL(configured); } catch { return csp; }
  ...
  if (!DERIVED_CSP_HOST.test(url.hostname) && url.hostname !== "[::1]") return csp;
  const directive = /(^|;)(\s*connect-src\b[^;]*?)(\s*)(?=;|$)/.exec(csp);
  if (!directive) return csp;
  const sources = directive[2].trim().split(/\s+/).slice(1);
  ...
  if (unmatched.length === 0) return csp;
  const [whole, lead, body, trailing] = directive;
  const start = directive.index;
  return csp.slice(0, start) + lead + body + " " + unmatched.join(" ") + trailing + csp.slice(start + whole.length);
}
```
New `withConfiguredSentryOrigin(csp)`: read `process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN` when called; `new URL(dsn).origin` (drops key and path); accept `https:` (and `http:` for self-hosted); same hostname guard; one candidate only; unset/invalid returns `csp` byte-identical; never throws.

**Chaining site** (`:365-378`): extend the existing mapping, do not touch the CSP literal at `:333`:
```typescript
h.key === "Content-Security-Policy"
  ? { ...h, value: withConfiguredSupabaseOrigin(h.value) }
  : h,
// becomes withConfiguredSentryOrigin(withConfiguredSupabaseOrigin(h.value))
```
**Pin that must stay green:** `src/__tests__/critical-regressions.test.ts:281-310` regex-matches the first `Content-Security-Policy ... value: "..."` literal in the file TEXT. Keep that literal a single double-quoted string; do not add comment text containing `value: "` above it. Also avoid new text between `key: "Content-Security-Policy"` and the literal.

**`env` block (new top-level key on `nextConfig`)** from RESEARCH Q6: `NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_ENVIRONMENT` set to `process.env.VERCEL_ENV ?? "development"` only when a DSN resolves (undefined values are skipped by Next). Config `env` wins over process env, so the precedence is encoded in the value. Optional build-time `console.warn` (never throw) when `VERCEL_ENV === "production"` and no DSN resolves (RESEARCH Pitfall 5).

---

### `src/instrumentation.test.ts` (test, real-SDK envelope) — SCRB-01 gate

**Analog:** the `[209 CR-01/CR-02]` describe (`:1119-1180+`). Add the SCRB-01 `it` inside it. `DETAILS`, `HINT` constants already exist at `:1122-1123`; `real`, `envelopes`, `itemTypes()` are in scope.

**Harness shape to reuse** (`:1131-1167`):
```typescript
real = await vi.importActual<typeof import("@sentry/nextjs")>("@sentry/nextjs");
process.env.SENTRY_DSN = "https://publickey@o0.ingest.sentry.io/1";
process.env.VERCEL_ENV = "preview";
await register();
const registered = sentryInitMock.mock.calls[0][0] as ...;
real.init({
  ...registered,
  tracesSampleRate: 1,
  transport: () => ({
    send: async (envelope: unknown) => { envelopes.push(envelope as Envelope); return {}; },
    flush: async () => true,
  }),
} as Parameters<typeof real.init>[0]);
```
**Gate body:** use the `it` in RESEARCH "Code Examples > SCRB-01 gate" (plain-object `captureException`; anti-vacuity: `__serialized__` still has `code`/`message`; `JSON.stringify(envelopes)` lacks `DETAILS-SENTINEL`, `HINT-SENTINEL`, `victim@example.com`). Write and run at unmodified HEAD first for the RED.

**Companion unit cases** beside `[209 SC2]` (`:274`): reuse `registeredInitOptions()` (`:174-183`) and `deliver(hook, event)` (`:~283`, asserts no throw and non-null). Cases: frozen `__serialized__` holding details/hint is rebuilt and keys gone with `code` kept; throwing getter on `details` does not throw; event with no `extra` unchanged. Frozen-fixture idiom: `event.extra = Object.freeze({ ... })`.

**Runs in the node project:** the file is already listed at `vitest.node-env.ts:196`. Note the top-of-file `vi.mock("@sentry/nextjs", ...)` (`:7-13`): any import added there must keep that mock shape.

---

### `src/instrumentation-client.test.ts` (test, event-driven) — SCRB-02 gate

**Analog:** the 209 harness above for the in-memory transport; there is no existing jsdom Sentry-init test. Use the aliasing mock from RESEARCH "Harness for the client test (executed pattern)" so `@sentry/nextjs` resolves to the real browser SDK (`@sentry/nextjs` under vitest otherwise resolves to the SERVER build, even in jsdom):
```typescript
const envelopes: unknown[] = [];
vi.mock("@sentry/nextjs", async () => {
  const b = await vi.importActual<typeof import("@sentry/browser")>("@sentry/browser");
  return { ...b, init: (o: Record<string, unknown>) => b.init({ ...o, transport: () => ({ send: async (e: unknown) => { envelopes.push(e); return {}; }, flush: async () => true }) } as never) };
});
```
**Do NOT** list this file in `vitest.node-env.ts` (it needs jsdom `window`/`location`). Use `vi.resetModules()` + `vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", ...)` + dynamic `import("./instrumentation-client")`; `unstubEnvs: true` is on in `vitest.config.ts`. `await Sentry.close()` in `afterEach`.
**Assertions:** the five groups in RESEARCH Q5 (DSN set vs unset init count; `captureToSentry` envelope scrubbed; `pushState` share-path + `?code=` + navigation breadcrumb anti-vacuity; details/hint plain-object capture; options pin: `beforeSend`/`beforeSendTransaction` `toBe(scrubSentryEvent)` imported from `@/lib/sentry-scrub`, `traceLifecycle` static, no tracing keys, `dataCollection`, `beforeBreadcrumb` console drop, integration filter). Assert VALUE sentinels, never the strings `details`/`hint` (the exception text lists key names).
**Optional call-through of a real `"use client"` caller:** `src/lib/storage/cross-tab.ts` is one of the 19 files (RESEARCH Q8).

---

### `src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts` (test, contract)

**Analog:** itself. Add cases to this file; a new file under `src/__tests__/contracts/` breaks `contracts-registry.test.ts`.

**Helpers to reuse** (`:50-83`): `GLOBAL_SOURCE`, `CSP_KEY`, hand-typed `CSP_LITERAL`, `resolvedHeaderBlocks()`, `globalCsp()`, `afterEach(() => vi.unstubAllEnvs())`, and the injection helper:
```typescript
async function expectLiteralFor(label: string, value: string) {
  vi.stubEnv(ENV, value);
  expect(await globalCsp(), `D-14 injection (${label}): ${value} must never reach the header`).toBe(CSP_LITERAL);
}
```
**Required edits:** a `beforeEach` stubbing `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` to `undefined` (otherwise an env that carries a DSN turns the existing `toBe(CSP_LITERAL)` cases red); new cases per RESEARCH Q6 (fake `https://publickey@o123.ingest.de.sentry.io/1` gains exactly `https://o123.ingest.de.sentry.io`; explicit `NEXT_PUBLIC_SENTRY_DSN` wins; unparseable, `ftp:`, hosts with `;` `'` `,` `*` leave the literal). Use obviously fake DSN labels (public repo). Keep the hand-typed oracle style and the message-per-assert style (`"D-14 ...: why"`), with a Phase 221 prefix.

---

### `src/app/auth/callback/route.test.ts` (test, request-response) — SCRB-03 gate

**Analog:** describe "GR1-MD-01" (`:349-388`) for the URL/`next` encoding and marker-redirect assertions; test "Q" (`:531-538`) for the console spy assertion. Add a new `it` (after "J" in that describe, or a small new describe) that combines them.

**Marker-path URL + redirect assertion** (test "H", `:353-364`):
```typescript
const CALLBACK = "http://localhost:3000/auth/callback";
const ERR = "error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired";
const res = await callGet(`${CALLBACK}?${ERR}&next=%2Fprofile%3Ftab%3Daccount%26email_change%3Dconfirmed`);
expect(res.headers.get("location")).toBe("http://localhost:3000/profile?tab=account");
```
**Console-spy assertion** (test "Q", `:531-538`):
```typescript
const spy = vi.spyOn(console, "error").mockImplementation(() => {});
await callGet("http://localhost:3000/auth/callback?error=access_denied&error_code=otp_expired&error_description=secret-desc&next=/pending-approval");
expect(spy).toHaveBeenCalledWith("[auth/callback] verify redirected with an error:", "otp_expired", "access_denied");
expect(JSON.stringify(spy.mock.calls)).not.toContain("secret-desc");
spy.mockRestore();
```
Use `error_description=secret-desc` in the new case (the existing `ERR` const's description text would also work as the leak canary, but `secret-desc` is the established sentinel). Add the 200-char `error_code` case asserting the logged arg length is 64. The file runs in the node project (`vitest.node-env.ts:188`).

**Code under test (NO CHANGE needed)** (`route.ts:205-228`): the `console.error("[auth/callback] verify redirected with an error:", (verifyErrorCode ?? "none").slice(0, 64), (verifyError ?? "none").slice(0, 64))` block sits BEFORE the `carriesEmailChangeConfirmed(safeNext, req)` redirect, so the marker path logs. `error_description` is never read.

---

### `.env.example` (config)

**Analog:** `.env.example:138-141`:
```
# Sentry — optional but recommended for production error tracking.
# DSN wired in instrumentation.ts; auth token used for source-map uploads.
SENTRY_DSN=https://your-dsn@sentry.io/project-id
```
Add COMMENTED reference lines (`# NEXT_PUBLIC_SENTRY_DSN=` and `# NEXT_PUBLIC_SENTRY_ENVIRONMENT=`) right under it. `src/__tests__/contracts/env-manifest.test.ts:94-175` requires every literal `process.env.<KEY>` under `src/` to appear in `.env.example` (commented lines count) and exempts commented lines from the dead-entry check. `next.config.ts` is outside `src/`, so it is not censused.

## Shared Patterns

### Never throw out of a Sentry hook; never return an unscrubbed event
**Source:** `src/instrumentation.ts` `guardedRead` (`:55`), `cleanOrWithhold` (`:197`), the `try/catch -> buildWithheldEvent(event, "caught", ...)` in `scrubSentryEvent` (`:459-470`).
**Apply to:** the new SCRB-01 arm only. A throw in `beforeSend` makes `@sentry/core` 11.11.0 drop the event (`callback_error`).

### RED-first, byte-backup neuter (PROOF-01)
**Source:** CONTEXT decision PROOF-01 and RESEARCH "RED-first protocol per gate".
**Apply to:** every gate. Backup copy under the scratchpad, neuter the named arm, run, see RED naming the arm, `cp` back, `cmp`, GREEN; verbatim in each plan SUMMARY. Never `git checkout`/`restore`/`stash` on uncommitted work. For SCRB-01 the RED is also the unmodified HEAD. Neuters: (SCRB-01) drop the `dropPostgrestFields` call; (SCRB-02) comment out `Sentry.init(...)`, set `beforeSend: (e) => e`, make `withConfiguredSentryOrigin` return `csp`, remove the `.env.example` lines; (SCRB-03) delete the `console.error` block in a backup copy of `route.ts`.

### Test style
Intent comments name the phase/decision and WHY (`[209 SC2]`, `D-14` style); anti-vacuity assertion before every absence assertion; oracles hand-typed, never read back from the code under test.

### Behavior assertions over source-text pins
`src/__tests__/critical-regressions.test.ts` and `tests/integration/sentry-environment.test.ts` read source TEXT. Phase 221 must not change the matched text (CSP literal; `register()`'s `Sentry.init` + `VERCEL_ENV`).

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| (none) | | | Every file has an in-repo analog. Only the jsdom browser-SDK test harness has no existing precedent; it uses the executed aliasing mock quoted from RESEARCH. |

## Pointer fixes in the same PR (no analog needed; dated `CORRECTED` notes, not rewrites)

- `src/lib/sentry-capture.ts:66-73` ("WHAT THIS DOES NOT CLOSE ... call `Sentry.captureException` without passing through this scrub"): add a dated note that the last hop now drops `details`/`hint`.
- `src/app/api/keys/feeds/route.ts:61` ("the card runs in the browser, where there is no Sentry"), `src/app/error.tsx:24-25` and `src/app/global-error.tsx:22-23` ("Lazy import keeps @sentry/nextjs out of the static bundle"): now false; planner's call per surgical-changes rule.
- `docs/runbooks/sentry-triage.md` config table: add the client DSN, the browser `environment` value, and that the client channel scrubs the same way.
- `TODOS.md`: delete `[219-CALLBACK-VERIFY-ERROR-LOG]`, `[209-SENTRY-DIRECT-CAPTURE-DETAILS]`, `[167.2.1-CLIENT-SENTRY-NOOP]` (including its "Interim rule" paragraph); name all three in the CHANGELOG entry (`### Removed` or `### Notes`), plus the accepted URL-fragment residual and the first-deploy browser event volume. Follow CLAUDE.md CHANGELOG discipline (VERSION and package.json byte-equal 4-digit; no skip-CI tokens in any message).

## Metadata

**Analog search scope:** `src/instrumentation*.ts`, `src/lib/sentry-capture.ts`, `next.config.ts`, `src/__tests__/contracts/`, `src/app/auth/callback/`, `tests/integration/`, `.env.example`, `vitest.node-env.ts`
**Files read:** 8 (targeted ranges)
**Pattern extraction date:** 2026-11-26
