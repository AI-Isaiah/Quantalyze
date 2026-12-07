---
phase: 247-sentryheld-a-failing-anonymous-read-reports-exactly-once-and
reviewed: 2026-12-01T13:45:00Z
depth: deep
base: 7f022c6a4
files_reviewed: 5
files_reviewed_list:
  - src/lib/queries.ts
  - src/app/(marketing)/page.tsx
  - src/lib/queries.anon-read-errors.test.ts
  - src/app/(marketing)/page.stat-errors.test.tsx
  - TODOS.md
findings:
  critical: 0
  high: 0
  medium: 1
  low: 4
  info: 3
  total: 8
  necessity: 1
status: clean
---

# Phase 247: Code Review Report

**Reviewed:** 2026-12-01T13:45:00Z
**Depth:** deep (cross-file: the `after()` implementation in `next`, the `@sentry/nextjs` / `@sentry/core` client and flush paths, the callers of all three `failAnonRead` readers, and the sibling hold helpers)
**Files Reviewed:** 5 (diff `7f022c6a4..HEAD -- src TODOS.md`; the unscoped diff stat also shows only `247-01-SUMMARY.md`, so `sentry-capture.ts`, CHANGELOG, VERSION and package.json are unchanged, as the plan requires)
**Status:** issues_found

## Summary

Both changes do what the CONTEXT decisions prescribe, and they stay inside the plan's write scope:

- **`failAnonRead`.** The `console.error` and `throw` lines are byte-identical to HEAD. Only the capture line changed, and the new `scheduleAnonReadCapture` copies the house `after()` + `queueMicrotask` shape.
- **Landing page.** It now sends one aggregated capture per view behind one page-level `shouldCaptureNow` key. The catch arm shares that key. The per-stat `console.error` stays unconditional. The single-stat tags are byte-identical to HEAD. A healthy view does not use up the window, because `failed.length > 0` short-circuits before `shouldCaptureNow`.

By reading, each new test fails under the obvious neuters: drop the hold, drop the throttle, split the catch key, throttle the log, un-aggregate, swap the operand order. I did not run these neuters. The executed RED/GREEN runs are the fourteen recorded in `247-01-SUMMARY.md`. Both phase test files pass (26/26). The CONTEXT pin tests and 33 adjacent reader/route test files also pass (67 + 789 tests). `tsc` shows no errors in the changed files.

`/` renders dynamically: `src/app/layout.tsx:65` has `export const dynamic = "force-dynamic"`, and the page reads cookies through `createClient()` + `auth.getUser()`. So `after()` runs per request, not at build time.

The one MEDIUM sits under the phase's own premise. **The hold ends when `Sentry.captureException` is called, not when the event is sent.** Nothing on the server path flushes Sentry, so SC-1's "an event that arrives" is not established by the mechanism, and the new gates measure the wrong boundary. The decision prescribed this shape and every held site in the repo inherits it, so it is not a regression. It is a gap between the success criterion and what the code can guarantee.

The necessity rubric (`~/.claude/gsd-core/references/necessity-review.md`) was read and applied. The worktree has no `.claude/skills/` or `.agents/skills/` directory.

## Medium

### MD-01: The `after()` hold stops when `captureException` is called, not when the event is sent. SC-1's "arrives" is not delivered, and the gates test that boundary

**File:** `src/lib/queries.ts:697-706`, `src/app/(marketing)/page.tsx:32-43` (the held promise comes from `src/lib/sentry-capture.ts:227-243`)

**Issue:** Both new helpers run `after(() => capture.catch(() => {}))`, so the platform's `waitUntil` holds the lambda only until `capture` settles.

- **What `capture` is.** It is `captureToSentry`'s chain, `import("@sentry/nextjs").then(S => S.captureException(...))`, and it settles as soon as `captureException` *returns*.
- **What `captureException` does.** In `@sentry/core` 11.11.0 it is fire-and-forget. `node_modules/@sentry/core/build/cjs/client.js:158-169` pushes `eventFromException(...).then(_captureEvent)` onto `_process(...)` and returns at once. Event building, `beforeSend` (`scrubSentryEvent`) and `sendEvent` → transport (`client.js:576-681`) all run *after* the held promise has settled.
- **Nothing else flushes on this path:**
  - `next.config.ts` does not use `withSentryConfig`, so none of `@sentry/nextjs`'s flush-registering wrappers is applied: `wrapServerComponentWithSentry`, the other `wrap*WithSentry` wrappers, and `captureRequestError`. They also register their `flushSafelyWithTimeout` through `vercelWaitUntil`, which does nothing off Edge (next bullet).
  - A recursive grep of `src` (non-test) for `.flush(`, `flushSafelyWithTimeout`, `captureRequestError` and `wrap*WithSentry` returns nothing.
  - `vercelWaitUntil` returns early unless `EdgeRuntime` is a string (`node_modules/@sentry/core/build/cjs/utils/vercelWaitUntil.js:6-8`), so it does nothing on the Node runtime.
  - `onRequestError` in `src/instrumentation.ts:281+` calls `captureException` with no flush.
- **Effect on a warm instance.** The cached dynamic import resolves within microtasks, so the hold adds almost no lifetime: `waitUntil` resolves, and the platform may freeze or reap the function while the event is still being built or is in flight.
- **Why the plan missed it.** It states the goal as "so the event arrives on a serverless cold finish" (`247-01-PLAN.md:86`). RESEARCH's flow diagram assumes "waitUntil holds lambda until p settles" (`247-RESEARCH.md:149`) and never asks what `p` settling means. Threat T-247-02 (`247-01-PLAN.md`) is marked "mitigate" on the same premise. The SUMMARY's five "Flagged assumptions" do not list it either.
- **Why the gates miss it.** "held work waits until the capture settles" (`queries.anon-read-errors.test.ts`, `page.stat-errors.test.tsx`) uses a stub promise that the test releases by hand. That proves the callback awaits `captureToSentry`'s return value, a boundary that does not include delivery. The gates would stay green with an event that never leaves the process.

Scope facts for routing (left to the caller): this is a gap against SC-1 (HELD-01's "arrives"). It is inherited, not introduced: `scheduleDerivedRowCapture` (`queries.ts:4419`), `scheduleLimiterCapture` (`ratelimit.ts:523`) and `resilient-fetch.ts` have the same shape, and `sentry-capture.ts`'s own SEAMRIM-04 docblock (`:186-195`) states the premise this finding contradicts. It is non-user-facing observability.

**Fix:** Hold through a flush, at the call site (in scope, because `after()` lives there; `sentry-capture.ts` stays untouched). For example, in both helpers:

```ts
after(async () => {
  await capture;
  try {
    const Sentry = await import("@sentry/nextjs");
    await Sentry.flush(2_000); // waits for _numProcessing to drain, then the transport (client.js:271-278)
  } catch {
    // observability is best-effort
  }
});
```

A better root-cause fix is one shared server-only `holdCapture(capture, label)` that every held site uses, routed as its own item. Pair it with a gate that stubs `@sentry/nextjs` and asserts `flush` is awaited inside the held callback, so the test measures delivery rather than invocation. Until then, reword the docblocks at `queries.ts:672-673, 682-687` and `page.tsx:22-30`: they currently say the event "survives a serverless cold finish", which the code does not guarantee.

## Low

### LO-01: The tear sheet sends two tagged `getFactsheetDetail` events per failing view (pre-existing; "exactly once" holds per call, not per view)

**File:** `src/app/factsheet/[id]/tearsheet/page.tsx:41` and `:120`; `src/lib/queries.ts:1935`

**Issue:** `generateMetadata` and the page body each call `getFactsheetDetail(id)`. The reader is a plain `export async function`, not wrapped in React `cache()` (the module does use `cache()` for `getRealPortfolio` and `getMyAllocationDashboard`). A failing read can therefore run `failAnonRead` twice in one request: two tagged events, two `after()` holds, plus `onRequestError`'s own events. I have not shown the page body still runs after `generateMetadata` rejects, hence "can". The executor recorded the same thing as Flagged assumption 1 in `247-01-SUMMARY.md`. The phase title and SC-1 say a failing anonymous read reports "exactly once". That is true per call and false per view on this route. Not introduced here.

**Fix:** Wrap `getFactsheetDetail` in `cache()`, as `getRealPortfolio` is, so a failing read is fetched and captured once per request. Alternatively, record that SC-1 counts calls, not views.

### LO-02: The quota problem HELD-02 fixes on `/` remains, and grows, on the other `failAnonRead` routes

**File:** `src/lib/queries.ts:675-679` (callers: `src/app/browse/browse-categories.ts:31`, `src/app/browse/[slug]/page.tsx:43`, `src/app/(dashboard)/layout.tsx:94`, `src/app/factsheet/[id]/tearsheet/page.tsx:41,120`)

**Issue:** `failAnonRead` is unthrottled by decision. `/browse` and `/browse/[slug]` are anonymous pages with high traffic, and `/browse/[slug]` hits two failing readers in one view, `getStrategiesByCategory` plus `getPopulatedCategorySlugs`. During a grant outage each view sends two tagged events, and `onRequestError` adds route-level events on top. The phase's whole aim is to make these events *arrive* more reliably (and with MD-01 fixed they would). So the Sentry-quota burn that `170.6.1.1-LANDING-CAPTURE-THROTTLE` described, and that HELD-02 fixed for `/`, gets heavier on the next most-visited anonymous routes. The CONTEXT scope decision covers this; it is recorded so the trade is visible.

**Fix:** None needed in this phase. If a Sentry quota alert names these ops, give `failAnonRead` a per-`op:code` `shouldCaptureNow` gate before `captureToSentry`, keeping the `console.error` unconditional.

### LO-03: The shared key can suppress a different, likelier code-defect error in the same view and for the rest of the window

**File:** `src/app/(marketing)/page.tsx:90-115`

**Issue:** The aggregated capture takes the window *before* the return object is built. If anything in the return expression then throws, the catch arm's `shouldCaptureNow` returns false, and the thrown error is never captured. It is logged only. The test "a failing stat and a thrown read in one view still send only one event" locks this in. The resulting event names only `stat: "aum"` while the page renders a dash for all three stats, and the thrown error, which by construction is a code defect rather than a grant outage, does not reach Sentry for 60 s on that instance. Every new failure class on the instance during the window is muted the same way. CONTEXT accepts one key per page. The specific cost that a throw after the capture is invisible remotely is not written down anywhere. Today the return expression has no realistic throw, hence LOW.

**Fix:** Either accept it and say so in the `SOCIAL_PROOF_CAPTURE_KEY` docblock, or move the `shouldCaptureNow` + capture to just before `return`, after the result object is built, so a later throw goes to the catch arm with the window still open.

### LO-04: The `queueMicrotask` fallback body and both `.catch(() => {})` calls guard a rejection that cannot happen (cargo-culted pattern)

**File:** `src/lib/queries.ts:699-704`, `src/app/(marketing)/page.tsx:34-41`
**Category:** necessity

**Issue:** The only value either helper ever receives is `captureToSentry`'s return. Both call sites are typed `Promise<void>`. That function's chain ends in a `.catch` that *resolves* (`sentry-capture.ts:239-243`), and its outer catch returns `Promise.resolve()` (`:244-249`), so the promise cannot reject. The capture has also already started when the helper runs. So `queueMicrotask(() => { void capture.catch(() => {}) })` neither holds nor handles anything: the fallback is the `console.warn` line plus a no-op. The fallback tests check only the warn text and the capture count, so deleting the microtask body leaves them green. This is the house shape (four copies, see IN-01), so it is not a defect in this phase's logic, but the docblocks call the fallback "NOT optional", which overstates what it does.

**Fix:** Keep the `try { after(...) } catch { console.warn(...) }`, since that is the part that stops `after()` throwing into the read. Drop the microtask body, or reword the docblock to say the fallback only logs.

## Info

### IN-01: A fourth copy of an identical hold helper

**File:** `src/lib/queries.ts:697` (new), `src/app/(marketing)/page.tsx:32` (new); existing `src/lib/queries.ts:4419`, `src/lib/ratelimit.ts:523`

**Issue:** The four bodies are byte-identical apart from the warn-line prefix. CONTEXT allowed a sibling. A fix to MD-01 would have to touch all four.

**Fix:** A shared server-only `holdCapture(capture, logPrefix)` (not in `sentry-capture.ts`, because of the bundle constraint) when MD-01 is routed.

### IN-02: The `stat` and `code` tag values became combinatorial

**File:** `src/app/(marketing)/page.tsx:94-98`

**Issue:** Multi-stat events now carry values like `stat:"strategies,intros,aum"` and `code:"42501,57014"`. A Sentry saved search or alert filtering on an exact `stat:aum` or `code:42501` misses multi-stat events. I could not check the Sentry alert configuration from the repo.

**Fix:** If such filters exist, switch them to contains-matching, or add an extra boolean tag per stat (`stat_aum: "1"`).

### IN-03: The test doubles are tied to the callback form, and spies are never restored

**File:** `src/lib/queries.anon-read-errors.test.ts` (the `next/server` mock and the `warn` spies), `src/app/(marketing)/page.stat-errors.test.tsx` (the same)

**Issue:**
- **Callback form.** The `after` mock records its argument and the tests call `afterCallbacks[0]()`. An equivalent `after(capture)` (promise form, which `after-context.js` accepts) would fail with a TypeError rather than a named arm.
- **Spies.** `vi.spyOn(console, "warn").mockImplementation(...)` is never restored, and `vitest.config.ts` sets no `restoreMocks`, so later tests in each file run with `warn` silenced.
- **Stub return value.** The fallback dereferences `capture.catch` inside a microtask. Any other test file whose `captureToSentry` mock returns `undefined` and that drives a failing `failAnonRead` outside a request scope would raise an uncaught TypeError. None does today; the 33 adjacent files pass.

**Fix:** Optional. Restore the warn spy per test, or accept the callback-form coupling as deliberate.

---

_Reviewed: 2026-12-01T13:45:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure hunt, round 1 (pr-review-toolkit:silent-failure-hunter)

### SFH-F1 (HIGH): the `after()` hold settles when `captureException` returns, not when the event is delivered
Same root cause as MD-01. `@sentry/core` 11.x `captureException` queues event processing, `beforeSend` and the transport send after it returns; the SDK's own `captureRequestError.js` follows `captureException` with a `flush(2000)` under `waitUntil`. This repo has no `withSentryConfig` and no flush call in `src`, so the held promise in `scheduleAnonReadCapture` (`src/lib/queries.ts`) and `holdSocialProofCapture` (`src/app/(marketing)/page.tsx`) ends before delivery. Minimal fix: after the capture settles, await `flush(2000)` from a dynamic `import("@sentry/nextjs")` inside the `after()` callback, never rejecting; add a gate where `flush` returns a gated promise and the held callback must not settle until it resolves; neuter by removing the flush.

### SFH-F2 (MEDIUM): the throttle is stamped before delivery, so a lost first event also suppresses the rest of the window
`shouldCaptureNow` in `getSocialProofStats` records the window on the attempt. Fixed by SFH-F1 (no re-arm mechanism); the docblock should say "first sent" is bound to the flushed capture.

### SFH-F3 (LOW): the hold gates prove the callback awaits the promise it is given, not delivery
Closed by the SFH-F1 gate.

### SFH-F4 (LOW): the aggregated event captures only `failed[0].error`
Accepted in CONTEXT ("event shape only"). No fix.

## Round-1 disposition (orchestrator)
- Fix now (one fixer round, minimal): MD-01 + SFH-F1 (one defect), SFH-F2 (docblock only, resolved by the flush).
- Not fixed (LOW/INFO, recorded here only): LO-01..LO-04, IN-01..IN-03, SFH-F3 (closed by the new gate), SFH-F4.

## Fix round 1

Fixes MD-01 + SFH-F1 (one defect) and SFH-F2 (docblock). LOW/INFO untouched.

**Change.** In `scheduleAnonReadCapture` (`src/lib/queries.ts`) and `holdSocialProofCapture` (`src/app/(marketing)/page.tsx`) the `after()` callback now awaits the capture, then awaits `flush(2000)` from a dynamic `import("@sentry/nextjs")`, and the whole chain ends in `.catch(() => {})` so it never rejects. `src/lib/sentry-capture.ts` is untouched (`git diff --quiet 7f022c6a4 -- src/lib/sentry-capture.ts` exits 0). The `queueMicrotask` fallback is unchanged. Both docblocks say the hold now covers delivery via flush; the page docblock binds "the first event of a window is sent" to that flushed capture (SFH-F2).

**New gates** (one per site, plus a rejecting-flush arm each): "the held work does not settle until Sentry's flush(2000) resolves, and flush starts only after the capture settles (MD-01 / SFH-F1)" in `src/lib/queries.anon-read-errors.test.ts` and in `src/app/(marketing)/page.stat-errors.test.tsx`. `@sentry/nextjs` is mocked with a `flush` whose promise the test controls.

**PROOF-01** (neuter = `.then((Sentry) => Sentry.flush(2000))` replaced by `.then(() => undefined)` in both source files; backups in the fix1 scratchpad directory):

RED (neutered, verbatim):
```
     × the held work does not settle until Sentry's flush(2000) resolves, and flush starts only after the capture settles (MD-01 / SFH-F1) 1012ms
     × a rejecting flush never rejects the held work 2ms
     × the held work does not settle until Sentry's flush(2000) resolves, and flush starts only after the capture settles (MD-01 / SFH-F1) 1014ms
     × a rejecting flush never rejects the held work 4ms
 FAIL  |jsdom| src/lib/queries.anon-read-errors.test.ts > ... > the held work does not settle until Sentry's flush(2000) resolves, ...
AssertionError: expected [] to have a length of 1 but got +0
 FAIL  |jsdom| src/app/(marketing)/page.stat-errors.test.tsx > ... > the held work does not settle until Sentry's flush(2000) resolves, ...
AssertionError: expected [] to have a length of 1 but got +0
 Test Files  2 failed (2)
      Tests  4 failed | 26 passed (30)
```
Restore: `cmp=0` (queries.ts) and `cmp=0` (page.tsx).

GREEN after restore (verbatim):
```
 Test Files  2 passed (2)
      Tests  30 passed (30)
```

**Gates.** `npx tsc --noEmit`: no output. `npx eslint --no-cache` on the four files: no output. Pin run (page.signed-in, public-truth-copy, public-truth-census, role-home-call-sites, anon-strategies-projection, copy-census, queries.my-allocation): `Test Files  7 passed (7)`, `Tests  338 passed (338)`.


## Re-review round 2

**Reviewed:** 2026-12-01T14:05:00Z
**Reviewer:** Claude (gsd-code-reviewer)
**Scope:** fix commit `d7bf5f172` (`git diff 4bcbf47ca..HEAD -- src`: `src/lib/queries.ts`, `src/app/(marketing)/page.tsx`, `src/lib/queries.anon-read-errors.test.ts`, `src/app/(marketing)/page.stat-errors.test.tsx`), re-read against the whole-phase diff `7f022c6a4..HEAD -- src` (the same four files).

**New findings:** critical 0 · high 0 · medium 0 · low 0 · info 1 (IN-04). No new MEDIUM+.

### Verdicts on round-1 MEDIUM+

| Finding | Verdict | Basis |
|---|---|---|
| MD-01 (MEDIUM) | **closed** | See "Flush semantics" below. The hold now covers event processing and the transport send, within a bound. |
| SFH-F1 (HIGH) | **closed** | Same defect as MD-01, same fix. |
| SFH-F2 (MEDIUM) | **closed** (per the recorded docblock-only disposition) | The `holdSocialProofCapture` docblock now ties "the first event of a window is sent" to the flushed capture and says the window is stamped on the attempt. What is left: if the first event is lost in flight (flush times out, network error), the rest of that 60 s window stays suppressed. This is now written down and accepted, not hidden. |

### Flush semantics (read in `node_modules`, all packages 11.11.0)

- **The function is real.** `import("@sentry/nextjs")` resolves to `build/cjs/index.server.js` under the `node` condition (`esm/index.server.js` under `import`). Its `flush` is `@sentry/core` `exports.js:53`: `getClient()?.flush(timeout)`, or `false` when there is no client. `typeof require("@sentry/nextjs").flush` is `function`. When `SENTRY_DSN` is unset, `register()` does no `init`, so `flush` resolves `false` at once.
- **The server client.** `src/instrumentation.ts` `register()` calls `Sentry.init`, which creates `NodeClient` (`@sentry/node` `sdk/client.js:68-73`).
  - Its `flush` override first awaits `traceProvider?.forceFlush()`. That provider is `SentryTracerProvider` (`@sentry/opentelemetry`), and its `forceFlush()` is `Promise.resolve()`, so this step has no unbounded wait. The override then runs `_flushOutcomes()` and `super.flush(timeout)`.
  - Base `Client.flush` (`@sentry/core` `client.js:271-279`) emits `"flush"`, awaits `_isClientDoneProcessing(timeout)`, and then awaits `transport.flush(timeout)`.
- **Event processing is covered.** `captureException` (`client.js:158-172`) calls `_process`, and `_process` raises `_numProcessing` *synchronously*, before it returns (`client.js:706-720`). So once `capture` settles, the counter already includes this event. `_isClientDoneProcessing` (`client.js:510-519`) polls until the counter is 0. The counter drops only when the task `eventFromException → _captureEvent` settles, and that task runs `beforeSend` (`scrubSentryEvent`) and then `sendEvent` (`client.js:681`).
- **The transport send is covered.**
  - `sendEvent` calls `async sendEnvelope`. That function calls `_transport.send` synchronously, before its first `await` (`client.js:432-436`).
  - `send` puts the request on the transport's promise buffer synchronously: `promisebuffer.js` `add` calls `taskProducer()` and then `buffer.add(task)` (`transports/base.js:44-76`).
  - So by the time the processing counter reaches 0, the HTTP request is already in the buffer, and `transport.flush` is `buffer.drain(timeout)`, which waits on `Promise.allSettled` of the in-flight requests.
- **Order is right at the call site.** Each held callback is `capture.catch(() => {}).then(() => import("@sentry/nextjs")).then((Sentry) => Sentry.flush(2000)).catch(() => {})`.
  - `flush` starts only after `captureException` has returned, so the counter is already raised. A `flush` that ran first could see the counter at 0 and resolve before the event was queued.
  - Neither link can reject. A `flush` that times out resolves `false`, and the chain swallows it. "Closed" means the hold covers delivery up to the bound; it does not mean delivery is guaranteed.
- **Bound (worst case per held callback).** The two waits run one after the other. `_isClientDoneProcessing(2000)` counts 2000 `setTimeout(1)` *ticks*, not milliseconds, so it waits at least 2 s and longer when the event loop is loaded. `transport.flush(2000)` then adds up to 2 s more. So the bound is about 4 s or more, not a flat 2000 ms. All of it runs after the response is sent, under `after()`, so the platform's `maxDuration` applies (`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md`, "Duration"). Nothing a user sees waits on it.
- **Import cost.** It is negligible. `captureToSentry` has already imported `@sentry/nextjs` for the same capture, so the second `import()` comes from the module cache. Both modules are server-only already: `queries.ts` and `page.tsx` import `after` from `next/server`.

### The new gates can fail

- **Recorded by the fixer (PROOF-01, both files).** Removing the flush makes the gate and the rejecting-flush arm go RED in both test files.
- **Run in this round, `queries.ts` only.** I applied each neuter in a throwaway detached worktree at `HEAD`, which has since been removed. The phase worktree was not touched.
  1. **Order swap.** `Promise.all([capture, import().then(S => S.flush(2000))])` fails with `expected [ [ 2000 ] ] to have a length of +0 but got 1`. So the "flush starts only after the capture settles" half bites.
  2. **Fire-and-forget.** `.then((Sentry) => { void Sentry.flush(2000); })` fails with `expected true to be false`. So the "held work does not settle until flush resolves" half bites.
- **`page.tsx`.** I did not neuter it in this round. Its gate has the same shape line for line, and PROOF-01 covers it.
- **Current run.** Both files pass, 30/30 (`npx vitest run` on the two test files).
- **SFH-F3 (LOW).** The round-1 record said the new gate would close it, and these neuters confirm it: the gates now measure the flush boundary, not just the `captureToSentry` call.

### Info

#### IN-04: `flush` is client-wide, and its bound is about 4 s or more, not 2 s

**File:** `src/lib/queries.ts` (`scheduleAnonReadCapture`), `src/app/(marketing)/page.tsx` (`holdSocialProofCapture`)
**Issue:**
- **It waits on other requests.** `Sentry.flush` drains the whole server client. On an instance serving many requests at once, the held callback also waits for other requests' queued events and sampled transactions. It polls until the *global* `_numProcessing` reaches 0, so under steady capture traffic it can run to the full tick bound.
- **It flushes other buffers.** It emits `"flush"`, which force-drains deferred segment-span captures (`tracing/deferSegmentSpanCapture.js`) and the log and metric buffers. All of this is harmless, and it is the same pattern as the SDK's own `captureRequestError` `flush(2000)`.
- **The docblocks name `flush(2000)` but not the bound.** As derived above, it is about 4 s or more after the response.

**Fix:** None needed. If `maxDuration` is ever lowered toward a few seconds, keep this bound in mind.

### Not re-reported

The round-1 LOW and INFO items still stand as recorded: LO-01 to LO-04, IN-01 to IN-03 and SFH-F4. Two of them carry a note:

- **LO-04's dead microtask body.** The fix left it unchanged, and the new `queries.ts` docblock now says the fallback "extends nothing".
- **IN-01 (four copies).** It now also means `scheduleDerivedRowCapture` (`queries.ts`), `scheduleLimiterCapture` (`ratelimit.ts`) and `resilient-fetch.ts` still hold only to the `captureException` call, and `sentry-capture.ts`'s SEAMRIM-04 docblock still states that premise. Those sites are outside this phase's write scope. Round 1 already recorded the gap as inherited.

**Status after round 2:** clean (no open MEDIUM+).

_Reviewed: 2026-12-01T14:05:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure re-check, round 2

- SFH-F1 (HIGH): CLOSED. SFH-F2 (MEDIUM): CLOSED, residual stated in the `holdSocialProofCapture` docblock (a first event lost in flight mutes the rest of that window).
- NEW-1 (MEDIUM, borderline): a timed-out (`flush` resolves `false`) or failed flush is swallowed with no log at `scheduleAnonReadCapture` and `holdSocialProofCapture`. Observability only, not user-facing, not data integrity, so per the review rule it is booked, not fixed: `TODOS.md` `247-FLUSH-OUTCOME-SILENT`, which also carries the inherited no-flush gap in `scheduleDerivedRowCapture`, `scheduleLimiterCapture` and `resilient-fetch.ts` (IN-01 above).
- No other MEDIUM+. Review loop closed: status clean for fixable scope.
