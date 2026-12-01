# Phase 247: SENTRYHELD - Pattern Map

**Mapped:** 2026-12-01
**Files analyzed:** 4 (all modified, none created)
**Analogs found:** 4 / 4 (all in-repo, all git-tracked)

## File Classification

| Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/lib/queries.ts` (`failAnonRead` + new private `scheduleAnonReadCapture`) | service / data helper | request-response (error path, held side effect) | `scheduleDerivedRowCapture` in the same file (lines 4391-4402); `scheduleLimiterCapture` in `src/lib/ratelimit.ts:523-533` | exact |
| `src/app/(marketing)/page.tsx` (`getSocialProofStats`) | server component data helper | request-response, aggregate + throttle + hold | throttle: `shouldCaptureNow` (`src/lib/sentry-capture.ts:355-372`), call-site precedent `src/lib/ratelimit.ts:603-613`; hold: same shape as above | role-match |
| `src/lib/queries.anon-read-errors.test.ts` | test | unit, mocked `after` | `src/lib/queries.my-allocation.test.ts:538-544` (recording `after` mock), `:3898` (`Date.now` spy) | exact |
| `src/app/(marketing)/page.stat-errors.test.tsx` | test | unit, real throttle | `src/app/api/og/factsheet/[id]/route.test.tsx:118-130, 255-258` (importActual partial mock + throttle reset) | exact |

## Pattern Assignments

### `src/lib/queries.ts` (service, request-response)

**Current body to change** (lines 674-678):
```typescript
function failAnonRead(op: string, subject: string, error: { code?: string; message?: string }): never {
  console.error(`[queries.${op}] supabase error:`, error.message ?? error);
  captureToSentry(error, { tags: { op, code: error.code ?? "none" }, level: "error" });
  throw new Error(`${op}(${subject}) failed: ${error.message ?? "unknown error"}`);
}
```
Change only line 676: wrap the `captureToSentry(...)` in `scheduleAnonReadCapture(op, ...)`. Lines 675 and 677 stay byte-identical (thrown message/type contract).

**Hold shape to copy** (lines 4391-4402, `scheduleDerivedRowCapture`; do NOT edit it or its warn text):
```typescript
function scheduleDerivedRowCapture(capture: Promise<void>): void {
  try {
    after(() => capture.catch(() => {}));
  } catch {
    console.warn(
      "[queries.getMyAllocationDashboard] scheduling capture via queueMicrotask fallback (non-request scope)",
    );
    queueMicrotask(() => {
      void capture.catch(() => {});
    });
  }
}
```
New sibling: module-private `scheduleAnonReadCapture(op: string, capture: Promise<void>)`, identical body, warn text `` `[queries.${op}] scheduling capture via queueMicrotask fallback (non-request scope)` ``. `after` is already imported at `queries.ts:2`. Place it next to `failAnonRead` with a short docblock in the house style (cite `scheduleDerivedRowCapture` / `ratelimit.ts` `scheduleLimiterCapture` as the shape).

---

### `src/app/(marketing)/page.tsx` (server component helper, aggregate/throttle/hold)

**Imports today** (lines 1-12): add `import { after } from "next/server";` and extend line 7 to `import { captureToSentry, shouldCaptureNow } from "@/lib/sentry-capture";`.

**Per-stat capture to replace** (lines 35-46):
```typescript
const reported = (stat: string, error: { code?: string; message?: string } | null) => {
  if (!error) return false;
  console.error(`[marketing.getSocialProofStats] ${stat} read failed:`, error.message ?? error);
  captureToSentry(error, {
    tags: { op: "getSocialProofStats", stat, code: error.code ?? "none" },
    level: "error",
  });
  return true;
};
```
Keep the `console.error` line; replace the capture with `failed.push({ stat, error })`. After the three `reported(...)` calls (lines 44-46), one gated capture:
`if (failed.length > 0 && shouldCaptureNow(KEY)) hold(captureToSentry(failed[0].error, { tags: { op: "getSocialProofStats", stat: <joined>, code: <distinct joined> }, level: "error" }))`. Short-circuit order is load-bearing: `shouldCaptureNow` records `now` on every true return (`sentry-capture.ts:365`), so it must never run on a healthy view.

**Catch arm** (lines 52-56): keep `console.error`, gate the capture on the SAME key, hold it.

**Throttle API** (`src/lib/sentry-capture.ts:355-372`):
```typescript
const CAPTURE_WINDOW_MS = 60_000;
export function shouldCaptureNow(key: string, now: number = Date.now(), windowMs: number = CAPTURE_WINDOW_MS): boolean
export function __resetCaptureThrottleForTests(): void
```
Key must be distinct from existing keys (`benchmark-btc-prices:*`, `og-factsheet:*`, `ratelimit:fail_open_timeout`, `seam-breaker:*`); research proposes `"marketing:social-proof"`.

**Hold:** module-private copy of the `scheduleLimiterCapture` shape (`ratelimit.ts:523-533`) with warn `"[marketing.getSocialProofStats] scheduling capture via queueMicrotask fallback (non-request scope)"`. Helper and key stay unexported (page module).

**Docblock** at lines 20-27 says "An errored stat is reported to Sentry" — update to describe one aggregated, throttled, held event per view.

---

### `src/lib/queries.anon-read-errors.test.ts` (test)

**Current mock to change** (lines 30-34) — returns `undefined`, which turns the hold into an unhandled `TypeError` (research Pitfall 1, measured):
```typescript
vi.mock("@/lib/sentry-capture", () => ({
  captureToSentry: (err: unknown, opts: unknown) => {
    seeded.sentry.push({ err, opts });
  },
}));
```
Make it `return seeded.capture;` (a `Promise<void>`, default `Promise.resolve()`, pending in the hold arm) and add `capture` to the `seeded` hoisted object (lines 24-28).

**`after` mock to copy** (`src/lib/queries.my-allocation.test.ts:538-544`):
```typescript
const afterCallbacks = vi.hoisted(() => [] as Array<() => unknown>);
vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: (cb: () => unknown) => {
    afterCallbacks.push(cb);
  },
}));
```
Add an `afterThrows` flag to exercise the microtask fallback + warn arm. New arms (research Code Examples, lines 362-385): capture once, `afterCallbacks.length === 1` after the reject (neuter (a) target), scheduled callback stays unsettled until the pending capture resolves; fallback arm asserts the op-named warn. Keep the file's existing header voice (WHY block, hand-typed 42501 fixture).

---

### `src/app/(marketing)/page.stat-errors.test.tsx` (test)

**Current mock to change** (lines 26-30): whole-module mock without `shouldCaptureNow` (fails 4/5 once the page imports it). Replace with the OG-route idiom.

**Analog** (`src/app/api/og/factsheet/[id]/route.test.tsx:118-130, 255-258`):
```typescript
vi.mock("@/lib/sentry-capture", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/sentry-capture")>()),
  captureToSentry: vi.fn(async () => undefined),
}));
vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: afterSpy,
}));

beforeEach(async () => {
  const { __resetCaptureThrottleForTests } = await import("@/lib/sentry-capture");
  __resetCaptureThrottleForTests();
```
Use a pushing `captureToSentry` that returns `Promise.resolve()` (keep `seeded.sentry`), and a recording `after` (push, do not run) so the hold is assertable. Do NOT stub `shouldCaptureNow` to `() => true` (makes neuters (b)/(d) vacuous). Time control: `vi.spyOn(Date, "now").mockReturnValue(t0)` (house style, `queries.my-allocation.test.ts:3898`), with `60_000` typed by hand. Keep the existing Supabase thenable builder (lines 38-56) and `next/navigation` mock unchanged.

## Shared Patterns

### Held capture (eager capture + `after` + microtask fallback)
**Source:** `src/lib/queries.ts:4391-4402`, `src/lib/ratelimit.ts:523-533`
**Apply to:** both source files. Per-module private copy with a module-named warn line (house convention; do not extract a shared helper, do not touch `sentry-capture.ts`, which client components import).

### Unconditional log, throttled remote
**Source:** `shouldCaptureNow` docblock (`sentry-capture.ts`) — the `console.error` stays on every failure; only the remote capture is gated.
**Apply to:** `page.tsx` both arms.

### Test reset of module-level throttle
**Source:** `route.test.tsx:255-258`
**Apply to:** `page.stat-errors.test.tsx` `beforeEach`.

## No Analog Found

None. Aggregating several failures into one tagged event has no direct precedent; build it per research Pattern 2 (tags `stat` joined in call order, `code` as distinct joined; single-stat case stays byte-identical to today's tags).

## Metadata

**Analog search scope:** `src/lib/`, `src/app/(marketing)/`, `src/app/api/og/`
**Files scanned:** 7
**Pattern extraction date:** 2026-12-01
