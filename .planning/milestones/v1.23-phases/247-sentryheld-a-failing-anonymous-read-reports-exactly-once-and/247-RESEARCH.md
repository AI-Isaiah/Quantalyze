# Phase 247: SENTRYHELD - Research

**Researched:** 2026-12-01
**Domain:** Server-side Sentry capture lifetime (Next 16 `after()`) and per-instance capture throttling, in two existing call sites
**Confidence:** HIGH (every load-bearing claim was read in source at HEAD `10dbf94da`, or measured with a probe whose output is quoted below)

## Summary

The phase changes two call sites and nothing else. `failAnonRead` (`src/lib/queries.ts:674-678`) calls `captureToSentry` and throws, discarding the returned import chain. `getSocialProofStats` (`src/app/(marketing)/page.tsx:28-57`) calls `captureToSentry` once per failed stat, plus once in its catch arm, and discards every chain. The repo already contains everything the fix needs:
- the eager-capture-plus-hold shape (`scheduleDerivedRowCapture` in `queries.ts`, `scheduleLimiterCapture` in `ratelimit.ts`);
- the per-instance throttle (`shouldCaptureNow` in `sentry-capture.ts`);
- a test idiom for each: an `after` mock that records callbacks, and an `importActual` partial mock of `@/lib/sentry-capture` with `__resetCaptureThrottleForTests` in `beforeEach`.

The phase installs no package.

Render mode is settled by observation. The `frontend-build` job of green main CI run `46621355519` (head `d8cb5e153`) printed `┌ ƒ /` and `ƒ  (Dynamic)  server-rendered on demand`. `git diff d8cb5e15 HEAD` is empty over `src/app/layout.tsx`, `src/app/(marketing)/`, `next.config.ts` and `src/lib/supabase/server.ts`. Three independent code paths make `/` dynamic:
- the root layout's `export const dynamic = "force-dynamic"`;
- `createClient()` calling `cookies()`;
- the marketing layout's `MarketingHeaderActions`, which also calls `createClient()`.

So on `/`, `after()` runs per request, never at build time. The same log shows `/browse`, `/browse/[slug]`, `/discovery/[slug]` and `/factsheet/[id]/tearsheet` as `ƒ` too, which covers every route that reaches `failAnonRead`.

The headline pitfall was measured, not guessed. I put a hold into `failAnonRead` as a throwaway edit, restored it from a byte backup and checked it with `cmp`. With the hold in place, `src/lib/queries.anon-read-errors.test.ts` reported **7 passed, 3 errors, exit 1**: `TypeError: Cannot read properties of undefined (reading 'catch')`. Its stub returns `undefined`, and with no `after` mock the real `after()` throws outside a request scope, so the microtask fallback runs `.catch` on `undefined`. The other 35 test files that touch the three anonymous readers stayed green. A throwaway landing edit behaved the same way: `page.stat-errors.test.tsx` failed 4 of 5 with `No "shouldCaptureNow" export is defined on the "@/lib/sentry-capture" mock`. `page.signed-in`, `public-truth-copy`, `public-truth-census`, `role-home-call-sites`, `anon-strategies-projection` and `copy-census` stayed green, and eslint exited 0.

**Primary recommendation:**
- Add a module-private `scheduleAnonReadCapture(op, capture)` sibling in `queries.ts`, a byte copy of the house shape with an op-named warn line. Hand it the `captureToSentry(...)` promise before the `throw`.
- In `page.tsx`, collect the failed stats and make one aggregated `captureToSentry` call behind `shouldCaptureNow("marketing:social-proof")`. Hold it with a module-private copy of the same `after()` + `queueMicrotask` shape, and put the catch arm behind the same key.
- Rewrite both test files' mocks so every stub returns a promise and `after` is mocked. Then every PROOF-01 neuter goes RED on a named assertion, never on an unhandled error.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Holding the capture (HELD-01, and the landing site)
- `after()` lives at the call site, never in `sentry-capture.ts` (ROADMAP goal, bundle constraint).
- The hold uses the existing shape of `scheduleDerivedRowCapture` in `src/lib/queries.ts`: `after(() => capture.catch(() => {}))` inside a try, and on a synchronous `after()` throw (non-request scope) a `console.warn` plus `queueMicrotask` fallback. Observability must never throw into the read.
- In `failAnonRead` the capture is created and scheduled before the `throw`, and the thrown error is unchanged (message, type), so every caller's error-boundary behaviour and existing tests keep their contract.
- Next 16 docs (`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md`): `after` runs even when the render throws, and is not a request-time API. On a statically rendered page it would run at build or revalidate time, so the landing page's render mode must be confirmed dynamic (it reads the session through `createClient()` plus `auth.getUser()`, which reads cookies) and that evidence recorded in the plan SUMMARY (STACK.md flagged it unmeasured).

#### Throttling the landing capture (HELD-02)
- ROADMAP success criterion 2 is the authority: a landing page view produces AT MOST ONE Sentry event per throttle window, and the first one is always sent. The TODOS entry's "keyed on stat plus code" wording would allow three events in one window (one per stat), which contradicts the criterion, so the criterion wins: one aggregated capture per page view, behind ONE page-level throttle key.
- The aggregated event names every failed stat and every distinct code in its tags (for example `stat: "strategies,aum"`, `code: "42501"`), so no information the three events carried is lost.
- The throttle is the existing `shouldCaptureNow` from `src/lib/sentry-capture.ts` with its default window (60 s, per instance by construction, as its docblock records). The catch-all "read threw" arm shares the same key, so it too stays within one event per window.
- The `console.error` per failed stat stays unconditional (the operator sizes an incident from the log count; `shouldCaptureNow`'s docblock requires it).
- Rendering is unchanged: a failed stat is still `null` and renders the dash; the page still renders.

#### Proof (PROOF-01)
- Each new gate goes RED on a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`), and goes GREEN, all recorded verbatim in the plan SUMMARY. Neuter targets at minimum: (a) failAnonRead without the hold (capture not handed to `after()` before the throw), (b) the landing throttle removed (two failing views in one window produce two events), (c) the landing aggregation removed (one view with three failing stats produces three events), (d) the first event suppressed.

#### Decided autonomously
- [Holding] Q: "Reuse scheduleDerivedRowCapture or add a sibling?" → Selected: "Planner's choice within src/lib/queries.ts, provided the existing derived-row callers keep their exact behaviour and warn text; the landing page may import after from next/server directly" — local refactor, no contract or data touched.
- [Throttle] Q: "Window length?" → Selected: "shouldCaptureNow default (60 s)" — one constant, trivially changed.
- [Throttle] Q: "Which error object is captured for the aggregated event?" → Selected: "the first failed stat's error, with all failed stats and codes in tags" — event shape only, no persisted contract.
- [Tests] Q: "Where do the gates live?" → Selected: "extend src/app/(marketing)/page.stat-errors.test.tsx (reset the throttle with __resetCaptureThrottleForTests between tests, mock next/server after) and add a focused failAnonRead test through one public reader with after() mocked, asserting the capture promise is handed to after() before the throw and captureException runs exactly once" — test files only.
- [Scope] Q: "Should onRequestError's separate event for the thrown error be suppressed to make it literally one event?" → Selected: "No; HELD-01 counts the one TAGGED event from failAnonRead, and the route-level event is a different, pre-existing signal" — no code touched by not doing it.

### Claude's Discretion
None.

### Deferred Ideas (OUT OF SCOPE)
None — discussion stayed within phase scope.

**Out of scope (CONTEXT `<domain>`, verbatim):** `captureToSentry`'s signature and body (`src/lib/sentry-capture.ts` must not import `next/server`: six client components import it), `onRequestError`'s own route-level capture of the thrown error (a separate, untagged-by-op event that already exists and is not this phase's), the Python Sentry path (ALERTPAGE), and every other `captureToSentry` call site.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| HELD-01 | A failing anonymous read produces exactly one tagged Sentry event that arrives, because the capture is held before the throw. (covers: 170.6.1.1-FAILANONREAD-CAPTURE-HELD) | Pattern 1 (sibling hold in `queries.ts`); Pitfall 1 (stub must return a promise, measured); Code Example "failAnonRead test"; neuter (a) |
| HELD-02 | A landing page view with failing social-proof stats produces at most one Sentry event per throttle window. (covers: 170.6.1.1-LANDING-CAPTURE-THROTTLE) | Pattern 2 (aggregate, then throttle, then hold); render mode measured `ƒ /`; Pitfalls 2-5; Code Example "landing test"; neuters (b), (c), (d) |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

These are the directives that bind this phase. Each was read in `CLAUDE.md`, `AGENTS.md` or the user's global instructions this session.

- **Next 16 is not training-data Next.** Read the bundled docs (`node_modules/next/dist/docs/`) before code (AGENTS.md). This research read `after.md`, `cookies.md`, `route-segment-config/index.md`, `caching-without-cache-components.md` and `06-cli/next.md`.
- **Surgical changes and simplicity** (global Rules 2 and 3). Change `failAnonRead`, `getSocialProofStats` and their tests. Do not touch `scheduleDerivedRowCapture`'s callers or warn text (CONTEXT), `sentry-capture.ts` (out of scope), or any other capture site.
- **Match conventions** (Rule 11). The house hold is a per-module, module-private copy with a module-named warn line: `ratelimit.ts`, `resilient-fetch.ts`, `audit.ts`, `queries.ts`.
- **Tests verify intent** (Rule 9). Data-integrity and user-facing gates must be able to fail: neuter, see RED, restore from a byte backup. Never restore with `git checkout`, `git restore` or `git stash` on uncommitted work (MEMORY).
- **Fail loud** (Rule 12). "Tests pass" is wrong if any were skipped, and a vitest run with `Errors N` exits non-zero even when every test passed (measured, Pitfall 1).
- **CHANGELOG discipline.** Every ship writes an entry in the same commit as the VERSION bump. `VERSION` and `package.json` must be byte-equal 4-digit strings. Never run `npm version`.
- **TODOS.md holds open work only.** The ship PR deletes `170.6.1.1-FAILANONREAD-CAPTURE-HELD` and `170.6.1.1-LANDING-CAPTURE-THROTTLE` from `TODOS.md` (lines 2953 and 2963 at HEAD) and names both in the CHANGELOG entry. LOW and Info review survivors go to REVIEW.md only.
- **Ship branch changes nothing under `.planning/`** (MEMORY, ship-planning guard).
- **Skip trailer.** Never write a CI-skip token in a commit message or PR body, not even to deny it.
- **No AI authorship trailers** (MEMORY, founder 2026-10-20).
- **Public repo.** No home paths, secrets or PROD ids in tracked text.
- **Verification frontmatter.** Use `verified_at_sha` + `drift_subjects`, never `covered_digest` or `covered_files`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Holding a capture past the response (`after()`) | Frontend Server (SSR: Server Component / data helper) | — | `after` is a `next/server` API, usable from Server Components (`after.md`). It cannot live in `sentry-capture.ts`, because six `"use client"` components import that file (`sentry-capture.ts` docblock). |
| Throttling the landing capture | Frontend Server (per-instance memory) | — | `shouldCaptureNow` keeps a module-level `Map` per server instance by construction (`sentry-capture.ts:355-367`). A cross-instance store would put a network call on the failure path. |
| Aggregating failed stats into one event | Frontend Server (`getSocialProofStats`) | — | Only the page helper knows which of its three reads failed. |
| Scrubbing the event | Frontend Server (`captureToSentry` chokepoint) | Sentry SDK `beforeSend` (`src/instrumentation.ts`) | Unchanged by this phase. Tags carry stat names and PostgREST codes only. |
| Error boundary on a thrown anon read | Frontend Server (route `error.tsx`) | — | Unchanged. The thrown `Error` keeps its message and type. |

## Standard Stack

### Core (all already installed; nothing is added)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `next` (`after` from `next/server`) | 16.4.2 `[VERIFIED: node_modules/next/package.json]` | Keeps the capture promise alive past the response via the platform `waitUntil` | Bundled `after.md`: "`after` will be executed even if the response didn't complete successfully. Including when an error is thrown". Already used in `queries.ts:2`, `ratelimit.ts`, the OG route and the benchmark route. |
| `@/lib/sentry-capture` `captureToSentry` | repo | Scrubbed capture that returns its import chain | `sentry-capture.ts` docblock: "Capture to Sentry, RETURNING the import chain so the caller can hold the request alive until it settles." The returned promise resolves and never rejects. |
| `@/lib/sentry-capture` `shouldCaptureNow` | repo | Per-instance time-window throttle, which keeps the first event of a window | `[VERIFIED: src/lib/sentry-capture.ts:355-367]`: `const CAPTURE_WINDOW_MS = 60_000;` / `now: number = Date.now(),` / `windowMs: number = CAPTURE_WINDOW_MS,` / `if (last !== undefined && now - last < windowMs) return false;` / `lastCapturedAtMs.set(key, now);` / `return true;` |
| `@sentry/nextjs` | 11.11.0 `[VERIFIED: node_modules/@sentry/nextjs/package.json]` | SDK (dynamic import inside `captureToSentry`) | Untouched. |
| `vitest` | 5.0.5 `[VERIFIED: npx vitest --version]` | Test runner | Repo standard. |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Eager capture + `after(() => capture.catch(() => {}))` + microtask fallback (locked) | Lazy `after(() => captureToSentry(...))` with no fallback (the shape in `src/app/api/og/factsheet/[id]/route.tsx:72-86` and `src/app/api/benchmark/btc/prices/route.ts:100-106`) | **Rejected by CONTEXT.** Outside a request scope the lazy form drops the capture entirely, and the OG route even wraps it in a `try {} catch {}` that says so. The locked shape still captures through `queueMicrotask`. Both shapes exist in the repo, and this phase uses the `queries.ts` / `ratelimit.ts` one. |
| A sibling hold in `queries.ts` | Reusing `scheduleDerivedRowCapture` unchanged | Rejected. Its warn line is hard-coded to `"[queries.getMyAllocationDashboard] scheduling capture via queueMicrotask fallback (non-request scope)"` `[VERIFIED: src/lib/queries.ts:4395-4397]`, so an anon `/browse` read would log a dashboard label. |
| A sibling hold | Extracting a generic `holdCapture(capture, scope)` and re-pointing `scheduleDerivedRowCapture` at it | Works, but it edits the derived-row helper's body, which CONTEXT asks to keep exactly. The sibling is purely additive and matches the per-module copy convention. |
| Throttle key per stat+code (TODOS wording) | One page key | Rejected by CONTEXT: it allows three events per window and contradicts SC-2. |

**Installation:** none. **Version verification:** n/a (no new package).

## Package Legitimacy Audit

This phase installs **no** external package. It uses `after` from the installed `next` 16.4.2 and the repo's own `@/lib/sentry-capture`.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| (none) | — | — | — | — | — | — |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
HELD-01  (anon reader path: /browse, /browse/[slug], /discovery/[slug], /factsheet/[id]/tearsheet, dashboard layout)

  request ──> reader (getStrategiesByCategory | getPopulatedCategorySlugs | getFactsheetDetail)
                │ PostgREST error (not PGRST116)
                v
            failAnonRead(op, subject, error)
                ├─ console.error  (unconditional, unchanged)
                ├─ p = captureToSentry(error, {tags:{op, code}})   <- import chain starts NOW
                ├─ scheduleAnonReadCapture(op, p)
                │     ├─ try:   after(() => p.catch(() => {}))  ──> platform waitUntil holds lambda until p settles
                │     └─ catch: console.warn + queueMicrotask(p.catch)   (non-request scope: tests, scripts)
                └─ throw Error(`${op}(${subject}) failed: ...`)   (unchanged) ──> route error.tsx
                                                                    └─> onRequestError (separate, pre-existing event)

HELD-02  (landing "/", dynamic: ƒ)

  request ──> Home() ──> getUser() ──(user)──> redirect (no stats read)
                           │ anon
                           v
              getSocialProofStats()
                ├─ 3 reads in Promise.all
                ├─ per failed stat: console.error (unconditional) + push {stat, error}
                ├─ failed.length > 0 ?
                │     └─ shouldCaptureNow("marketing:social-proof") ?
                │           ├─ yes: p = captureToSentry(failed[0].error, {stat:"a,b", code:"x,y"}) ; hold(p)
                │           └─ no:  nothing remote (log lines already written)
                ├─ return {strategies|null, intros|null, aum|null}  ──> render ("—" for null)
                └─ catch (read threw):
                      console.error (unconditional)
                      shouldCaptureNow(same key) ? hold(captureToSentry(err, {stat:"all"})) : nothing
                      return all-null
```

### Recommended file touch list
```
src/lib/queries.ts                           # failAnonRead body + new module-private scheduleAnonReadCapture
src/lib/queries.anon-read-errors.test.ts     # stub returns a promise; after mocked; new HELD-01 arms
src/app/(marketing)/page.tsx                 # import after + shouldCaptureNow; aggregate; throttle; hold
src/app/(marketing)/page.stat-errors.test.tsx # importActual partial mock; after mocked; reset; new HELD-02 arms
```
Leave alone: `page.signed-in.test.tsx`, `public-truth-copy.test.tsx` and `public-truth-census.test.tsx`. Each mocks `@/lib/sentry-capture` with only `captureToSentry`, but no stat fails in them, so `shouldCaptureNow` is never touched. The probe showed all three green.

### Pattern 1: Held capture before a throw (HELD-01)
**What:** Create the capture eagerly, hand the promise to `after()`, then throw.
**When to use:** `failAnonRead` only.
**Example (proposed code; the shape is copied from `[VERIFIED: src/lib/queries.ts:4391-4402]` and `[VERIFIED: src/lib/ratelimit.ts:523-533]`):**
```typescript
// The current body, verbatim [VERIFIED: src/lib/queries.ts:674-678]:
//   function failAnonRead(op: string, subject: string, error: { code?: string; message?: string }): never {
//     console.error(`[queries.${op}] supabase error:`, error.message ?? error);
//     captureToSentry(error, { tags: { op, code: error.code ?? "none" }, level: "error" });
//     throw new Error(`${op}(${subject}) failed: ${error.message ?? "unknown error"}`);
//   }
function failAnonRead(op: string, subject: string, error: { code?: string; message?: string }): never {
  console.error(`[queries.${op}] supabase error:`, error.message ?? error);
  scheduleAnonReadCapture(op, captureToSentry(error, { tags: { op, code: error.code ?? "none" }, level: "error" }));
  throw new Error(`${op}(${subject}) failed: ${error.message ?? "unknown error"}`);
}

// Module-private (NOT exported). Same shape as scheduleDerivedRowCapture.
function scheduleAnonReadCapture(op: string, capture: Promise<void>): void {
  try {
    after(() => capture.catch(() => {}));
  } catch {
    console.warn(`[queries.${op}] scheduling capture via queueMicrotask fallback (non-request scope)`); // [ASSUMED] new text
    queueMicrotask(() => {
      void capture.catch(() => {});
    });
  }
}
```
`after` is already imported at `queries.ts:2` (`import { after } from "next/server";`).

### Pattern 2: Aggregate, then throttle, then hold (HELD-02)
**What:** Collect the failed stats, decide once whether a remote capture is due, make one aggregated capture and hold it. The catch arm uses the same key.
**Example (proposed code, the shape the landing probe ran; `ratelimit.ts:603-613` is the house precedent for "`captureToSentry` is not CALLED when suppressed"):**
```typescript
import { after } from "next/server";
import { captureToSentry, shouldCaptureNow } from "@/lib/sentry-capture";

/** One page-level key (CONTEXT): at most one landing event per window per instance. */
const SOCIAL_PROOF_CAPTURE_KEY = "marketing:social-proof"; // [ASSUMED] name; unique among the keys at HEAD

function holdSocialProofCapture(capture: Promise<void>): void { // module-private: page.tsx must not export helpers
  try {
    after(() => capture.catch(() => {}));
  } catch {
    console.warn("[marketing.getSocialProofStats] scheduling capture via queueMicrotask fallback (non-request scope)");
    queueMicrotask(() => {
      void capture.catch(() => {});
    });
  }
}

// inside the try, replacing the per-stat capture:
const failed: Array<{ stat: string; error: { code?: string; message?: string } }> = [];
const reported = (stat: string, error: { code?: string; message?: string } | null) => {
  if (!error) return false;
  console.error(`[marketing.getSocialProofStats] ${stat} read failed:`, error.message ?? error); // unchanged
  failed.push({ stat, error });
  return true;
};
// ... the three reported(...) calls, unchanged ...
if (failed.length > 0 && shouldCaptureNow(SOCIAL_PROOF_CAPTURE_KEY)) {
  holdSocialProofCapture(
    captureToSentry(failed[0].error, {
      tags: {
        op: "getSocialProofStats",
        stat: failed.map((f) => f.stat).join(","),
        code: Array.from(new Set(failed.map((f) => f.error.code ?? "none"))).join(","),
      },
      level: "error",
    }),
  );
}

// catch arm:
console.error("[marketing.getSocialProofStats] read threw:", err); // unchanged
if (shouldCaptureNow(SOCIAL_PROOF_CAPTURE_KEY)) {
  holdSocialProofCapture(captureToSentry(err, { tags: { op: "getSocialProofStats", stat: "all" }, level: "error" }));
}
```
A single failed stat yields `{ op: "getSocialProofStats", stat: "strategies", code: "42501" }`. That is byte-identical to today's per-stat tags (`[VERIFIED: src/app/(marketing)/page.tsx:39-42]`: `tags: { op: "getSocialProofStats", stat, code: error.code ?? "none" },` / `level: "error",`). So the three existing single-stat assertions and the thrown-read assertion in `page.stat-errors.test.tsx` keep their `toEqual` shape. Only their mocks change.

### Anti-Patterns to Avoid
- **Calling `shouldCaptureNow` before knowing a stat failed.** It records `now` whenever it returns true (`sentry-capture.ts:365`), so a healthy view would burn the window and suppress the first real failure. Gate on `failed.length > 0 &&` first, with short-circuit order.
- **Exporting the helper or key from `page.tsx`.** A Next page module may export only page fields. Keep both module-private. `[ASSUMED]`: Next's build-time page-export type check; not exercised this session.
- **Putting `after` in `sentry-capture.ts`.** That is a bundle break (client components) and out of scope.
- **Lazy capture inside `after` without a fallback** (the OG and benchmark shape). Locked out.
- **Throttling the `console.error`.** CONTEXT and the `shouldCaptureNow` docblock: "THE LOG LINE MUST STAY UNCONDITIONAL AT EVERY CALL SITE."

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Time-window throttle | A second `Map` + window constant in `page.tsx` | `shouldCaptureNow` | Already per-instance, keeps the first event, has a test reset. `queries.ts` has its own `DERIVED_ROW_CAPTURE_WINDOW_MS` throttle for a different (6 h, per-allocator) reason. Do not copy it. |
| Holding a promise past the response | `waitUntil` lookups, global request-context access | `after()` from `next/server` | `after.md` documents `after` as the supported wrapper over `waitUntil`. |
| Scrubbing the aggregated event | Hand-redacting tags | `captureToSentry` (scrub at the chokepoint) | Phase 221 owns scrubbing. |

## Common Pitfalls

### Pitfall 1: A non-promise capture stub turns the hold into an unhandled error (MEASURED)
**What goes wrong:** Both target test files stub `captureToSentry` as a function that returns `undefined`:
- `[VERIFIED: src/lib/queries.anon-read-errors.test.ts:30-33]`: `vi.mock("@/lib/sentry-capture", () => ({` / `captureToSentry: (err: unknown, opts: unknown) => {` / `seeded.sentry.push({ err, opts });`
- `[VERIFIED: src/app/(marketing)/page.stat-errors.test.tsx:26-30]`: the same shape.

With no `next/server` mock, the real `after` throws: `` '`after` was called outside a request scope.' `` `[VERIFIED: node_modules/next/dist/server/after/after.js:13-18]`. The fallback then runs `capture.catch` on `undefined` inside a microtask.

**Measured:** I applied the hold to `failAnonRead` and ran the file (then restored with `cp` and checked with `cmp`):
```
TypeError: Cannot read properties of undefined (reading 'catch')
 ❯ src/lib/queries.ts:4399:20
 Test Files  1 passed (1)
      Tests  7 passed (7)
     Errors  3 errors
```
The vitest exit was 1 in the 36-file run.
**How to avoid:** Make every stub return a promise (`Promise.resolve()`, or a pending promise in the hold arm), and mock `after` in both files. This matters for PROOF-01: an unhandled error is not a named-arm RED.
**Warning signs:** `Errors N` in the vitest summary while every test passes.

### Pitfall 2: A whole-module `@/lib/sentry-capture` mock hides the real throttle (MEASURED)
**What goes wrong:** The current landing test's mock has no `shouldCaptureNow`. The probe failed 4 of 5 tests with `Error: [vitest] No "shouldCaptureNow" export is defined on the "@/lib/sentry-capture" mock.` Mocking `shouldCaptureNow` as `() => true` (the ScenarioComposer idiom) would make the throttle gates vacuous: neuter (b) could never go RED.
**How to avoid:** Use the OG-route idiom `[VERIFIED: src/app/api/og/factsheet/[id]/route.test.tsx:118-121]`: `vi.mock("@/lib/sentry-capture", async (importActual) => ({` / `...(await importActual<typeof import("@/lib/sentry-capture")>()),` / `captureToSentry: vi.fn(async () => undefined),`. Reset with `__resetCaptureThrottleForTests()` in `beforeEach` (`route.test.tsx:257-258`). The page's `shouldCaptureNow` and the test's reset then share the one real `Map`.

### Pitfall 3: Module-level throttle state leaks between tests in a file
**What goes wrong:** `lastCapturedAtMs` is module-level (`sentry-capture.ts:356`). Within one test file, the first failing test consumes the key, and every later single-stat test sees 0 events.
**How to avoid:** `beforeEach(async () => { const { __resetCaptureThrottleForTests } = await import("@/lib/sentry-capture"); __resetCaptureThrottleForTests(); })`. Across files, vitest's default per-file module isolation gives each file a fresh `Map`. `[ASSUMED]`: vitest default `isolate: true`; `vitest.config.ts` sets no `isolate` key (grep, not exhaustive).
**Time control:** `shouldCaptureNow`'s `now` defaults to `Date.now()` at call time, so `vi.spyOn(Date, "now").mockReturnValue(t0)` works. That is the house style in `queries.my-allocation.test.ts` R3-WR-04 (`const nowSpy = vi.spyOn(Date, "now").mockReturnValue(t0);`). `CAPTURE_WINDOW_MS` is not exported, so type `60_000` into the test by hand. That is an independent oracle, which Rule 9 wants anyway.

### Pitfall 4: `after()` inside a render that throws
**What goes wrong (feared):** The capture is scheduled and then the reader throws. Does the callback still run?
**Answer:** Yes. `after.md` says: "`after` will be executed even if the response didn't complete successfully. Including when an error is thrown or when `notFound` or `redirect` is called." `[CITED: node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md]`. `after` is also allowed in `generateMetadata`, where the tearsheet calls `getFactsheetDetail` (same doc: "Server Components (including `generateMetadata`)"). Do not call `cookies()` or `headers()` inside the callback. The capture's closure reads neither.
**Order is what matters:** `scheduleAnonReadCapture(...)` must be the statement before `throw`. A test proves it by asserting `afterCallbacks.length === 1` after the reader rejects. `failAnonRead` runs nothing after the throw, so a recorded callback was scheduled before it.

### Pitfall 5: The catch arm can follow an aggregated capture in the same view
**What goes wrong:** The aggregated capture fires (a stat failed), then building the return object throws (the existing test uses a throwing `count` getter), and the catch arm captures again: two events in one view.
**How to avoid:** Both arms share `SOCIAL_PROOF_CAPTURE_KEY`, so the second call returns false inside the window. Add an arm for it: a failing stat plus a throwing getter in one view gives exactly one event.

### Pitfall 6: Copy-census rule A covers string literals in `src/`
**What goes wrong:** `src/__tests__/copy-census.test.ts` fails on a retired word in a prose-shaped string literal in `src/`:
- `[VERIFIED: scripts/copy-census/policy.ts:28-38]`: `{ id: "portfolio", re: /\bportfolios?\b/i },` / `{ id: "book", re: /\bbooks?\b/i },` / `{ id: "preference", re: /\bpreferences?\b/i },` and others.
- `scripts/copy-census/scan.ts:10-12` says it is "Never in comments, imports, class names, test ids, log calls or query-builder arguments", and test files are excluded.

**How to avoid:** Keep new tag values and `new Error` strings free of those words. The proposed values (`marketing:social-proof`, `strategies`, `intros`, `aum`, `all`) are clean, and the probe ran copy-census green.

### Pitfall 7: Census and pin tests that read the two source files
Checked at HEAD. None counts `captureToSentry`, `after(`, `console.error` or `failAnonRead` in either file.

| Pin | What it reads | Moves? |
|-----|---------------|--------|
| `src/lib/anon-strategies-projection.test.ts` | `.select(` literals after `.from("strategies")` in `queries.ts` readers and `page.tsx` (`"id"` count) | No, as long as the query lines are untouched. Probe green. |
| `src/lib/anon-strategies-live-probe.test.ts:297` | `page.tsx` `.from("strategies")` count literal; `afterSpy` on the OG route | No. Live-DB lane only (skips in unit shards). Its OG arm asserts `afterSpy` not called on a healthy read, and a healthy read never reaches `failAnonRead`. |
| `src/__tests__/public-truth-census.test.tsx` | Banned phrases in comment-stripped `src/app/(marketing)/**`; renders `Home` with all reads succeeding | No. Probe green. |
| `src/__tests__/public-truth-copy.test.tsx` | Renders `Home`, all reads succeeding | No. Probe green. |
| `src/__tests__/role-home-call-sites.test.ts:178` | `page.tsx` reads `ROLE_HOME_ROUTE` | No. Probe green. |
| `src/__tests__/copy-census.test.ts` | Rule A over `src/` | No if Pitfall 6 is honoured. Probe green. |
| `src/lib/queries.my-allocation.test.ts` | Derived-row `after` hold + throttle | No: the sibling leaves `scheduleDerivedRowCapture` alone. Include it in the run. |

## Code Examples

### failAnonRead test (extend `src/lib/queries.anon-read-errors.test.ts`)
```typescript
// Source: house style of src/lib/queries.my-allocation.test.ts:538-544 (after mock) and :3826-3860 (pending-capture hold arm)
const hold = vi.hoisted(() => ({
  afterCallbacks: [] as Array<() => unknown>,
  afterThrows: false,
}));
vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: (cb: () => unknown) => {
    if (hold.afterThrows) throw new Error("`after` was called outside a request scope.");
    hold.afterCallbacks.push(cb);
  },
}));
vi.mock("@/lib/sentry-capture", () => ({
  captureToSentry: (err: unknown, opts: unknown) => {
    seeded.sentry.push({ err, opts });
    return seeded.capture; // a Promise<void>: Promise.resolve() by default, a pending one in the hold arm
  },
}));
// beforeEach: hold.afterCallbacks.length = 0; hold.afterThrows = false; seeded.capture = Promise.resolve();

it("HELD-01: the capture is handed to after() before the throw, and the scheduled work waits on it", async () => {
  seeded.error = PERMISSION_DENIED;
  let release!: () => void;
  seeded.capture = new Promise<void>((r) => { release = r; });
  await expect(getStrategiesByCategory("crypto-sma")).rejects.toThrow(/getStrategiesByCategory.*crypto-sma.*failed/);
  expect(seeded.sentry).toHaveLength(1);                 // exactly once
  expect(hold.afterCallbacks).toHaveLength(1);           // neuter (a) -> 0
  let settled = false;
  const scheduled = Promise.resolve(hold.afterCallbacks[0]()).then(() => { settled = true; });
  await new Promise((r) => setTimeout(r, 0));
  expect(settled).toBe(false);                           // held, not dropped
  release();
  await scheduled;
  expect(settled).toBe(true);
});

it("HELD-01: outside a request scope the capture still goes through the microtask fallback and the read still throws", async () => {
  seeded.error = PERMISSION_DENIED;
  hold.afterThrows = true;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await expect(getStrategiesByCategory("crypto-sma")).rejects.toThrow(/getStrategiesByCategory.*crypto-sma.*failed/);
  expect(seeded.sentry).toHaveLength(1);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("[queries.getStrategiesByCategory] scheduling capture via queueMicrotask fallback"));
});
```
Run the hold arm through all three readers with `it.each` if you want per-reader evidence. The existing seven arms keep their assertions.

### Landing test (extend `src/app/(marketing)/page.stat-errors.test.tsx`)
```typescript
// Source: OG-route idiom src/app/api/og/factsheet/[id]/route.test.tsx:118-130 and :257-258
vi.mock("@/lib/sentry-capture", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/sentry-capture")>()),
  captureToSentry: (err: unknown, opts: unknown) => {
    seeded.sentry.push({ err, opts });
    return Promise.resolve();
  },
}));
vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: (cb: () => unknown) => { seeded.afterCallbacks.push(cb); },
}));
beforeEach(async () => {
  const { __resetCaptureThrottleForTests } = await import("@/lib/sentry-capture");
  __resetCaptureThrottleForTests();
  seeded.afterCallbacks = [];
  // ... existing seeding ...
});

const WINDOW_MS = 60_000; // typed by hand: shouldCaptureNow's default window (CAPTURE_WINDOW_MS is not exported)

// (c) one view, three failing stats -> ONE event naming all three
// (b) two failing views inside the window -> ONE event, and console.error still fires on both views
// (d) the first failing view after a reset -> exactly one event (and once Date.now passes t0 + WINDOW_MS, a second)
// hold: the aggregated capture reaches after() (seeded.afterCallbacks.length === 1)
// distinct codes: strategies 42501 + aum 57014 -> code "42501,57014"
// shared key: a failing stat + a throwing count getter in one view -> one event
```
Expected aggregated tags for three 42501s, in the order of the `reported` calls (strategies, intros, aum): `{ op: "getSocialProofStats", stat: "strategies,intros,aum", code: "42501" }`.

### Recording render mode in the SUMMARY (cheap, no local build)
```bash
# the PR head's own frontend-build job:
RUN=$(gh run list --workflow CI --branch gsd/phase-247-sentryheld --limit 1 --json databaseId -q '.[0].databaseId')
JOB=$(gh run view "$RUN" --json jobs -q '.jobs[] | select(.name=="frontend-build") | .databaseId')
gh run view --job "$JOB" --log | grep -aE '[┌├└] ƒ /$|ƒ  \(Dynamic\)'
# expected, as measured at d8cb5e153 (run 46621355519, job 142551858966):
#   ┌ ƒ /
#   ƒ  (Dynamic)  server-rendered on demand
```
The symbol legend is documented in `node_modules/next/dist/docs/01-app/03-api-reference/06-cli/next.md:88-89`: `○  (Static)   prerendered as static content` / `ƒ  (Dynamic)  server-rendered on demand`. A local `npm run build` with the CI placeholders (`ci.yml:1285-1290`) also prints it, but takes much longer.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `void import("@sentry/nextjs").then(...)` (fire-and-forget) | `captureToSentry` returns its chain; the caller holds it | Phase 140.4 SEAMRIM-04 (`sentry-capture.ts` docblock) | Lets this phase hold without touching the helper |
| `unstable_after` | `after` (stable) | Next 15.1.0 (`after.md` version history) | Import `after` from `next/server` |
| `export const dynamic` in the route-segment-config reference | Listed only under "Caching and Revalidating (Previous Model)"; removed when `cacheComponents` is on | Next 16.0.0 (`route-segment-config/index.md` version history) | The root layout's `force-dynamic` is honoured because `cacheComponents` is not set in `next.config.ts` (grep of `next.config.ts` for `cacheComponents\|experimental` returned nothing). The positive evidence is the `ƒ /` build line. |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Next rejects non-page named exports from `page.tsx` at build/type-check, so the helper and key must stay module-private | Anti-Patterns | Low. Keeping them private is correct either way. |
| A2 | The vitest default `isolate: true` gives each test file a fresh `sentry-capture` module (no `isolate` key in `vitest.config.ts`) | Pitfall 3 | Low. `beforeEach` reset makes each file self-sufficient anyway. |
| A3 | The proposed names (`scheduleAnonReadCapture`, `holdSocialProofCapture`, `SOCIAL_PROOF_CAPTURE_KEY = "marketing:social-proof"`, the op-named warn text) | Patterns 1 and 2 | None. These are new identifiers. The key must stay distinct from the six keys at HEAD (`benchmark-btc-prices:read-error`, `benchmark-btc-prices:dropped-closes`, `og-factsheet:${stage}`, `ratelimit:fail_open_timeout`, `seam-breaker:check`, `seam-breaker:record`). |
| A4 | When `generateMetadata` throws on the tearsheet, the page body still runs its own `getFactsheetDetail` | Open Question 1 | Affects only how many tagged events one failing tearsheet request yields (1 or 2). Each read still reports exactly once. |

## Open Questions (RESOLVED)

1. **"Exactly once" is per READ, not per request (non-blocking; record it for the verifier).**
   - What we know: `getFactsheetDetail` is not `cache()`-wrapped (`export async function getFactsheetDetail` at `queries.ts:1907`). `src/app/factsheet/[id]/tearsheet/page.tsx` calls it from both `generateMetadata` (line 41) and the page body (line 120).
   - What's unclear: whether a throwing `generateMetadata` stops the body's read (A4).
   - Recommendation: Do not change it, since it is out of scope ("caller-only"). Have the plan SUMMARY state that HELD-01 is satisfied per `failAnonRead` invocation, so a verifier does not count it per request.
2. **"Per throttle window" is per server instance.** CONTEXT locks this (the `shouldCaptureNow` docblock: "N instances emit up to N captures per window"). Say "per instance" in the SUMMARY so SC-2 is not read as global.
3. **`onRequestError`'s separate event** for a thrown anon read stays (locked: not suppressed). HELD-01 counts the one event tagged `{op, code}`.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | vitest, tsc, eslint | ✓ | v25.8.1 (local); CI uses its own pin | — |
| `next` | `after` | ✓ | 16.4.2 | — |
| `vitest` | gates | ✓ | 5.0.5 | — |
| `typescript` | `npx tsc --noEmit` | ✓ | 6.0.3 | — |
| `gh` CLI | reading the `ƒ /` build line from CI | ✓ (used this session) | — | local `npm run build` with CI placeholders |

**Missing dependencies:** none. No Docker, no database, no live-DB lane.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 5.0.5 (jsdom default project; both target files are in it) |
| Config file | `vitest.config.ts` (setup `src/test-setup.ts`, `unstubGlobals` and `unstubEnvs` on) |
| Quick run command | `npx vitest run src/lib/queries.anon-read-errors.test.ts "src/app/(marketing)/page.stat-errors.test.tsx"` |
| Pin run | `npx vitest run "src/app/(marketing)/page.signed-in.test.tsx" src/__tests__/public-truth-copy.test.tsx src/__tests__/public-truth-census.test.tsx src/__tests__/role-home-call-sites.test.ts src/lib/anon-strategies-projection.test.ts src/__tests__/copy-census.test.ts src/lib/queries.my-allocation.test.ts` |
| Reader blast radius | `grep -rlE 'getStrategiesByCategory\|getPopulatedCategorySlugs\|getFactsheetDetail\|browse-categories\|tearsheet/page\|dashboard\)/layout' src \| grep -E '\.test\.tsx?$' \| tr '\n' '\0' \| xargs -0 npx vitest run` (36 files; measured this session: 698 passed, 17 skipped). ⚠️ In zsh an unquoted `$FILES` is not word-split and vitest finds no files, so use `xargs -0`. |
| Types | `npx tsc --noEmit` |
| Lint | `npx eslint --no-cache src/lib/queries.ts "src/app/(marketing)/page.tsx" src/lib/queries.anon-read-errors.test.ts "src/app/(marketing)/page.stat-errors.test.tsx"`, then `npm run lint` (includes `check-planning-hygiene.ts`). Run eslint `--no-cache` because the repo's `--cache` can mask warnings (`LINT-CACHE-MASKS-WARNINGS`). |
| Full suite command | `npm test` (CI `frontend-test` shards + `frontend-coverage` thresholds) |

Read the summary line every time: `Errors  0` is required, and `Tests N passed` alone is not green (Pitfall 1).

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| HELD-01 | Failing anon read: one capture, handed to `after()` before the throw, held until it settles; message and type unchanged | unit | `npx vitest run src/lib/queries.anon-read-errors.test.ts` | ✅ extend (mocks must change first, Pitfall 1) |
| HELD-01 | Non-request scope: microtask fallback still captures once and warns; read still throws | unit | same | ✅ extend |
| HELD-02 | One view, three failed stats → one event naming all stats and distinct codes | unit | `npx vitest run "src/app/(marketing)/page.stat-errors.test.tsx"` | ✅ extend |
| HELD-02 | Two failing views in one window → one event; `console.error` on every failed stat of every view | unit | same | ✅ extend |
| HELD-02 | First event in a window is sent; window expiry re-arms (`Date.now` spy, `60_000` typed by hand) | unit | same | ✅ extend |
| HELD-02 | Aggregated capture reaches `after()`; catch arm shares the key; page still renders dashes | unit | same | ✅ extend |
| HELD-02 | `/` is dynamic, so `after` runs per request | build evidence | `gh run view --job <frontend-build job> --log \| grep -aE '[┌├└] ƒ /$'` | n/a (recorded in SUMMARY) |

### PROOF-01 neuter matrix (each: `cp` the file to a backup OUTSIDE the repo, neuter, run, see the named arm RED, `cp` back, `cmp`, GREEN)
| Neuter | Edit to the source | Arm that must go RED (by name) | Must NOT be the failure |
|--------|--------------------|--------------------------------|-------------------------|
| (a) no hold | `failAnonRead`: replace `scheduleAnonReadCapture(op, captureToSentry(...))` with a bare `captureToSentry(...)` | "the capture is handed to after() before the throw…": `expect(hold.afterCallbacks).toHaveLength(1)` receives 0 | an unhandled `TypeError` (the stub returns a promise) |
| (b) no throttle | drop `&& shouldCaptureNow(KEY)` (and the catch-arm gate) | "two failing views inside the window → one event": receives 2 | — |
| (c) no aggregation | restore the per-stat `captureToSentry` inside `reported` | "one view, three failing stats → one event": receives 3 | — |
| (d) first event suppressed | e.g. invert to `!shouldCaptureNow(KEY)`, or seed the key before the first view | "the first failing view is sent": receives 0 | — |
| (e) no landing hold | call `captureToSentry(...)` without `holdSocialProofCapture(...)` | "the aggregated capture reaches after()": receives 0 | — |

Paste the RED line, the `cmp` silence (exit 0) and the GREEN summary into the plan SUMMARY verbatim.

### Sampling Rate
- **Per task commit:** the quick run command plus `npx tsc --noEmit`
- **Per wave merge:** quick run + pin run + reader blast radius + eslint `--no-cache`
- **Phase gate:** the full suite green in CI (bound to the head SHA with the expected check count) before `/gsd-verify-work`

### Wave 0 Gaps
None. Both test files exist, and the framework and config are in place. The first edit in each file is a mock rewrite (promise-returning stub + `after` mock + `importActual` partial mock with reset), and it must land in the same task as the source change or before it, or the existing tests go RED as shown in the probes.

## Security Domain

`security_enforcement` is absent from `.planning/config.json`, so it is treated as enabled.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | (the landing page reads the session only to redirect; unchanged) |
| V4 Access Control | no | — |
| V5 Input Validation | no | No new input. Tags are derived from fixed stat names and PostgREST `code` strings. |
| V6 Cryptography | no | — |
| V7 Error Handling and Logging | **yes** | Keep the `console.error` unconditional. Remote capture goes through the `captureToSentry` scrub chokepoint (unchanged). The thrown error message is unchanged. |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Anonymous traffic on `/` during a grant outage burns the Sentry quota and drops other alerts | Denial of Service (of the alerting channel) | `shouldCaptureNow` page-level key; one aggregated event per view |
| Lost alert on a serverless cold finish (an outage goes unseen) | Repudiation / observability loss | `after()` hold with microtask fallback |
| PostgREST `details` or `hint` leaking into Sentry via the captured error | Information Disclosure | Unchanged: `captureToSentry` scrub + Phase 221's `scrubSentryEvent`. The aggregated tags add only stat names and codes. |

## Sources

### Primary (HIGH confidence)
- `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md`: runs after throw/redirect, allowed in Server Components and `generateMetadata`, not a request-time API, static-page caveat
- `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/cookies.md:69`: `cookies` opts a route into dynamic rendering
- `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/02-route-segment-config/index.md` and `02-guides/caching-without-cache-components.md`: `dynamic` semantics in Next 16
- `node_modules/next/dist/docs/01-app/03-api-reference/06-cli/next.md:85-89`: route table symbols
- `node_modules/next/dist/server/after/after.js:13-18`: synchronous throw outside a request scope
- Source read this session: `src/lib/queries.ts` (674-678, 4391-4402), `src/lib/sentry-capture.ts` (docblocks, 355-372), `src/app/(marketing)/page.tsx` (1-100), `src/app/(marketing)/layout.tsx`, `src/app/layout.tsx:65`, `src/lib/supabase/server.ts`, `src/lib/ratelimit.ts:523-533, 595-613`, `src/app/api/og/factsheet/[id]/route.tsx:72-86`, both target tests, `src/lib/queries.my-allocation.test.ts:538-544, 3803-3925`, `src/app/api/og/factsheet/[id]/route.test.tsx:118-130, 257-258`, census and pin tests listed in Pitfall 7, `scripts/copy-census/{policy,scan}.ts`
- CI: run `46621355519`, job `142551858966` (`frontend-build`), head `d8cb5e153`: `┌ ƒ /`, `├ ƒ /browse`, `├ ƒ /browse/[slug]`, `├ ƒ /discovery/[slug]`, `├ ƒ /factsheet/[id]/tearsheet`
- Probes (byte backup, `cmp`-verified restore, worktree left clean): hold in `failAnonRead` against `queries.anon-read-errors.test.ts` and the 36-file reader set; throwaway landing change against seven pin files + eslint

### Secondary / Tertiary
- `.planning/research/v1.22/{STACK,PITFALLS,ARCHITECTURE,FEATURES}.md` SENTRYHELD rows (planning context; superseded where CONTEXT decided otherwise, e.g. the throttle key)

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH. Nothing new; every API was read in source or the bundled docs.
- Architecture: HIGH. Both patterns are copies of in-repo precedents, and the landing shape was run as a probe.
- Pitfalls: HIGH. Pitfalls 1, 2 and 7 were measured; 3-6 come from source plus the docs; A1 and A2 are low-risk assumptions.

**Research date:** 2026-12-01
**Valid until:** 2026-12-31, or earlier if `failAnonRead`, `getSocialProofStats`, `shouldCaptureNow`, the root layout's `dynamic` export or `next.config.ts` changes
