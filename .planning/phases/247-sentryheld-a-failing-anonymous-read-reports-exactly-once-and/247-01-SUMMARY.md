---
phase: 247-sentryheld-a-failing-anonymous-read-reports-exactly-once-and
plan: 01
subsystem: observability
tags: [sentry, after, throttle, next-server, anonymous-reads, landing]
status: complete
requires:
  - phase: 170.6.1.1 ANONKEYID
    provides: failAnonRead contract and the landing social-proof stats this plan hardens
provides:
  - failAnonRead holds its one tagged capture through after() before the throw (HELD-01)
  - one aggregated, throttled, held Sentry event per landing view (HELD-02)
affects: [Phase 248 SQLGATES2 (shares the 170.6.1.1 TODOS section)]
actuals:
  tokens: 22000
  tasks: 3
  commits: 3
plan_head_before: 7f022c6a4107aa46089585246dc719bb7a2cafb7
plan_head_after: d50312e02e6cee75c6dd1958f994c9f8e3a71f3e
verified_at_sha: d50312e02e6cee75c6dd1958f994c9f8e3a71f3e
drift_subjects:
  - src/lib/queries.ts
  - "src/app/(marketing)/page.tsx"
  - src/lib/queries.anon-read-errors.test.ts
  - "src/app/(marketing)/page.stat-errors.test.tsx"
tech-stack:
  added: []
  patterns:
    - "private after() hold helper with a warn + queueMicrotask fallback, one per call-site module"
    - "one page-level throttle key; failed-stat check BEFORE shouldCaptureNow so a healthy view never burns the window"
key-files:
  created: []
  modified:
    - src/lib/queries.ts
    - src/lib/queries.anon-read-errors.test.ts
    - "src/app/(marketing)/page.tsx"
    - "src/app/(marketing)/page.stat-errors.test.tsx"
    - TODOS.md
key-decisions:
  - "Sibling helper scheduleAnonReadCapture rather than reusing scheduleDerivedRowCapture (its warn line names the dashboard read)."
  - "One page-level throttle key marketing:social-proof; the captured error is the first failed stat's error; tags name every failed stat in read order and every distinct code in first-seen order."
  - "shouldCaptureNow default 60 s window, per server instance; the real throttle is kept in tests (importActual partial mock)."
requirements-completed: [HELD-01, HELD-02]
---

# Phase 247 Plan 01: SENTRYHELD Summary

A failing anonymous read now hands its one tagged `{op, code}` capture to `after()` before it throws, and a landing view with failed stats sends one aggregated, held Sentry event, at most one per 60 s window per server instance, with the first event of a window always sent.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | `bc974bd55` | fix(247-01): hold the failing anonymous read's capture before the throw |
| 2 | `7ad28666d` | fix(247-01): one held landing capture per view naming every failed stat |
| 3 | `d50312e02` | fix(247-01): at most one landing capture per window, first always sent |

`commits: 3` is MEASURED: `git rev-list --count 7f022c6a4..HEAD` printed 3 (ledger base `7f022c6a4107aa46089585246dc719bb7a2cafb7`).

## What changed

- `src/lib/queries.ts`: `failAnonRead` replaces its bare capture with `scheduleAnonReadCapture(op, captureToSentry(...))`. The `console.error` and the `throw` are byte-identical. New module-private `scheduleAnonReadCapture` directly after it (after() hold; on a synchronous throw, an op-named `console.warn` then `queueMicrotask`). `scheduleDerivedRowCapture`, the readers and `src/lib/sentry-capture.ts` are untouched.
- `src/app/(marketing)/page.tsx`: `after` import, `shouldCaptureNow` import, private `SOCIAL_PROOF_CAPTURE_KEY` and `holdSocialProofCapture`. `getSocialProofStats` collects failures into `failed`, keeps the per-stat `console.error` unconditional, and sends one aggregated capture gated on `failed.length > 0 && shouldCaptureNow(KEY)`. The catch arm shares the key and is held too.
- `TODOS.md`: deleted `170.6.1.1-LANDING-CAPTURE-THROTTLE` and `170.6.1.1-FAILANONREAD-CAPTURE-HELD`. **The ship's CHANGELOG must name both ids.** The section heading and its other entries stay.
- Tests: 14 new arms (T1, T2 x3, T3, L1 to L9) plus mock rewrites; 12 existing arms keep their bodies unchanged.

## RED first (before any production code)

Task 1, `queries.anon-read-errors.test.ts` at HEAD (no `Errors` line):

```
     × failAnonRead hands its one capture to after() before the throw, and the held work waits until the capture settles 6ms
     × getStrategiesByCategory: one capture, one held after() callback, and the same Error as before 1ms
     × getPopulatedCategorySlugs: one capture, one held after() callback, and the same Error as before 1ms
     × getFactsheetDetail: one capture, one held after() callback, and the same Error as before 1ms
     × outside a request scope the read still throws its own error, captures once, and warns through the microtask fallback 1ms
AssertionError: expected [] to have a length of 1 but got +0        (T1 and the three T2 arms)
AssertionError: expected "warn" to be called with arguments: [ StringContaining{…} ]   (T3)
      Tests  5 failed | 7 passed (12)
```

Task 2, `page.stat-errors.test.tsx` at the Task 1 head (five existing tests stayed GREEN under the new mocks, no `Errors` line):

```
     × one view with three failing stats sends ONE event naming every stat, and logs each stat 12ms
     × the aggregated capture is handed to after(), and the held work waits until the capture settles 2ms
     × distinct codes are all named: strategies 42501 plus aum 57014 tag code 42501,57014 2ms
     × outside a request scope the capture falls back to a microtask, warns, and the stats that read fine still render 9ms
     × a thrown read hands its one capture to after() too 2ms
AssertionError: expected [ { …(2) }, { …(2) }, …(1) ] to have a length of 1 but got 3     (L1)
AssertionError: expected [] to have a length of 1 but got +0                               (L2)
AssertionError: expected [ { …(2) }, { …(2) } ] to have a length of 1 but got 2            (L3)
AssertionError: expected "warn" to be called with arguments: [ StringContaining{…} ]       (L4)
AssertionError: expected [] to have a length of 1 but got +0                               (L9)
      Tests  5 failed | 5 passed (10)
```

Task 3, before the gate existed (L7 is GREEN pre-gate, as the plan predicted: no throttle means nothing to consume; neuter (d2) is what proves it can fail):

```
     × a second failing view inside the window sends nothing remote, and still logs every failed stat 8ms     (L5: got 2, expected 1)
     × the first failing view in a window is always sent, and the window re-arms at 60 s 2ms                   (L6: got 2, expected 1)
     × a failing stat and a thrown read in one view still send only one event 4ms                              (L8: got 2, expected 1)
      Tests  3 failed | 11 passed (14)
```

## PROOF-01: neuters, verbatim (each restored with `cp` from `${SCRATCH}/247/01/*.bak`, `cmp`, then GREEN)

### Task 1 (`queries.ts`, backup `queries.ts.bak`)

- (a) `failAnonRead` calls `captureToSentry(...)` bare:
  ```
       × failAnonRead hands its one capture to after() before the throw, and the held work waits until the capture settles 6ms
       × getStrategiesByCategory: one capture, one held after() callback, and the same Error as before 1ms
       × getPopulatedCategorySlugs: one capture, one held after() callback, and the same Error as before 1ms
       × getFactsheetDetail: one capture, one held after() callback, and the same Error as before 1ms
       × outside a request scope the read still throws its own error, captures once, and warns through the microtask fallback 1ms
  AssertionError: expected [] to have a length of 1 but got +0
        Tests  5 failed | 7 passed (12)
  cmp=0
  ```
- (a2) the `after` callback returns nothing:
  ```
       × failAnonRead hands its one capture to after() before the throw, and the held work waits until the capture settles 7ms
  AssertionError: expected true to be false // Object.is equality
        Tests  1 failed | 11 passed (12)
  cmp=0
  ```
- (a3) `after()` called bare (no try/catch):
  ```
       × outside a request scope the read still throws its own error, captures once, and warns through the microtask fallback 8ms
  AssertionError: expected [Function] to throw error including 'getStrategiesByCategory(crypto-sma) f…' but got 'after was called outside a request sc…'
        Tests  1 failed | 11 passed (12)
  cmp=0
  ```
- GREEN after the last restore: `      Tests  12 passed (12)`

### Task 2 (`page.tsx`, backup `page.tsx.task2.bak`)

- (c) per-stat capture restored inside `reported`, aggregated block disabled:
  ```
       × one view with three failing stats sends ONE event naming every stat, and logs each stat 9ms
       × the aggregated capture is handed to after(), and the held work waits until the capture settles 1ms
       × distinct codes are all named: strategies 42501 plus aum 57014 tag code 42501,57014 1ms
       × outside a request scope the capture falls back to a microtask, warns, and the stats that read fine still render 6ms
  AssertionError: expected [ { …(2) }, { …(2) }, …(1) ] to have a length of 1 but got 3
        Tests  4 failed | 6 passed (10)
  cmp=0
  ```
- (e) aggregated capture called without `holdSocialProofCapture` (first attempt failed to transform because of a malformed neuter, `Error: Transform failed with 1 error`, `Tests  no tests`, which is NOT a RED; redone with a valid neuter):
  ```
       × the aggregated capture is handed to after(), and the held work waits until the capture settles 8ms
       × outside a request scope the capture falls back to a microtask, warns, and the stats that read fine still render 9ms
  AssertionError: expected [] to have a length of 1 but got +0
        Tests  2 failed | 8 passed (10)
  cmp=0
  ```
- (e2) `after` callback returns nothing in `holdSocialProofCapture`:
  ```
       × the aggregated capture is handed to after(), and the held work waits until the capture settles 8ms
  AssertionError: expected true to be false // Object.is equality
        Tests  1 failed | 9 passed (10)
  cmp=0
  ```
- (h) code tag from `failed[0].error.code` alone:
  ```
       × distinct codes are all named: strategies 42501 plus aum 57014 tag code 42501,57014 9ms
  AssertionError: expected { tags: { …(3) }, level: 'error' } to deeply equal { tags: { …(3) }, level: 'error' }
        Tests  1 failed | 9 passed (10)
  cmp=0
  ```
- (i) try/catch removed from `holdSocialProofCapture`:
  ```
       × outside a request scope the capture falls back to a microtask, warns, and the stats that read fine still render 5ms
  Error: after was called outside a request scope
        Tests  1 failed | 9 passed (10)
  cmp=0
  ```
- (j) catch arm calls `captureToSentry` without the hold:
  ```
       × a thrown read hands its one capture to after() too 7ms
  AssertionError: expected [] to have a length of 1 but got +0
        Tests  1 failed | 9 passed (10)
  cmp=0
  ```
- GREEN after the last restore: `      Tests  10 passed (10)`

### Task 3 (`page.tsx`, backup `page.tsx.task3.bak`)

- (b) `shouldCaptureNow` operand dropped from the aggregated gate:
  ```
       × a second failing view inside the window sends nothing remote, and still logs every failed stat 10ms
       × the first failing view in a window is always sent, and the window re-arms at 60 s 3ms
       × a failing stat and a thrown read in one view still send only one event 6ms
  AssertionError: expected [ { …(2) }, { …(2) } ] to have a length of 1 but got 2
        Tests  3 failed | 11 passed (14)
  cmp=0
  ```
- (d) throttle operand inverted: 11 of 14 tests RED, including L6 `the first failing view in a window is always sent, and the window re-arms at 60 s` (first view gives 0) and L7:
  ```
       × the first failing view in a window is always sent, and the window re-arms at 60 s 2ms
       × a healthy view does not consume the window: the next failing view is still sent 3ms
  AssertionError: expected [] to have a length of 1 but got +0
        Tests  11 failed | 3 passed (14)
  cmp=0
  ```
- (d2) operands swapped so `shouldCaptureNow` runs first:
  ```
       × captures a thrown read once and still renders the page with dashes 13ms
       × a thrown read hands its one capture to after() too 3ms
       × a healthy view does not consume the window: the next failing view is still sent 3ms
  AssertionError: expected [] to have a length of 1 but got +0
        Tests  3 failed | 11 passed (14)
  cmp=0
  ```
  The swap burns the window on a healthy view, and the catch arm shares that key, so the thrown-read arms go RED as well as L7.
- (f) catch arm gate dropped:
  ```
       × a failing stat and a thrown read in one view still send only one event 10ms
  AssertionError: expected [ Array(2) ] to have a length of 1 but got 2
        Tests  1 failed | 13 passed (14)
  cmp=0
  ```
- (g) per-stat `console.error` guarded by `shouldCaptureNow` keyed on the stat:
  ```
       × a second failing view inside the window sends nothing remote, and still logs every failed stat 8ms
  AssertionError: expected 1 to be 2 // Object.is equality
        Tests  1 failed | 13 passed (14)
  cmp=0
  ```
- GREEN after the last restore: `      Tests  14 passed (14)`

All fourteen plan neuters (a, a2, a3, c, e, e2, h, i, j, b, d, d2, f, g) were seen RED with the named arm first, restored by `cp` with `cmp` exit 0, and seen GREEN.

## Phase gate (every run: no `Errors` line, no `failed`)

| Gate | Result |
|------|--------|
| Two target files | `Test Files  2 passed (2)` / `Tests  26 passed (26)` |
| Pin run (7 files) | `Test Files  7 passed (7)` / `Tests  338 passed (338)` |
| Reader blast radius | `Test Files  36 passed (36)` / `Tests  703 passed \| 17 skipped (720)` |
| TODOS-mentioning tests | `Test Files  13 passed (13)` / `Tests  576 passed (576)` |
| `npx tsc --noEmit` | no output, clean |
| `npx eslint --no-cache` on the four files | exit 0, no warnings |
| `npm run lint` | `lint=0`; check-planning-hygiene, route-contract, admin-route-manifest, canonical-domain, demo-credential-digests all OK |

The 17 skipped tests in the blast radius are in files this plan did not touch (my two test files have none; the 26-test run shows 0 skipped). `npm run lint` printed four pre-existing unused-variable warnings in `MetricsColumn.tsx`, `composite-read-path.ts` and `queries.stale-analytics-detail.test.ts`, none from this plan's files; out of scope, not fixed.

Guards: `git diff --quiet <merge-base> -- src/lib/sentry-capture.ts CHANGELOG.md VERSION package.json` exit 0; the nothing-outside-`files_modified` guard exit 0; `src/lib/sentry-capture.ts` byte-identical. Grep acceptance counts: `scheduleAnonReadCapture` 2 non-comment, `scheduleAnonReadCapture(op, captureToSentry(` 1, `holdSocialProofCapture(` 3, `shouldCaptureNow(SOCIAL_PROOF_CAPTURE_KEY)` 2, `^export ` 1, `failed.push({ stat, error })` 1, per-stat log line 1, `60_000` in the landing test 1.

## Render-mode evidence (CONTEXT [Holding])

- Latest green `main` CI run read with `gh`: run `46626462539`, job `142569642144` (`frontend-build`), head `90f5c9ce`, which is this branch's merge-base. (A newer green main run `46631911209` exists at `8cd82c29`; the plan's run is the merge-base's own.)
  ```
  frontend-build	Run npm run build	2026-12-01T10:26:57.2527955Z ┌ ƒ /
  frontend-build	Run npm run build	2026-12-01T10:26:57.2665265Z ƒ  (Dynamic)  server-rendered on demand
  ```
- `git diff --quiet <merge-base> -- src/app/layout.tsx "src/app/(marketing)/layout.tsx" next.config.ts src/lib/supabase/server.ts; echo "diff=$?"` printed `diff=0`.
- `grep -a -c 'export const dynamic = "force-dynamic"' src/app/layout.tsx` printed `1`.
- Ship-time item (open): re-read the PR head's own `frontend-build` for `┌ ƒ /` before verify. This branch has no CI run yet.

## Flagged assumptions, restated for the verifier

1. HELD-01 counts per READ, not per request: `getFactsheetDetail` is not `cache()`-wrapped and the tearsheet page calls it from `generateMetadata` and the page body, so one failing tearsheet request can yield two tagged events.
2. The `onRequestError` event is separate: the route-level capture of the thrown error exists, is not tagged by op, and is not counted by HELD-01.
3. HELD-02's window is per server instance: `shouldCaptureNow` keeps an in-memory Map, so N instances can send up to N events per window.
4. Window boundary: suppression holds while the time since the last capture is below 60_000 ms; at exactly 60_000 the next failing view sends. L6 pins both sides (59_999 suppressed, 60_000 sent).
5. `/` is dynamic, so `after()` runs per request (evidence above); the PR head's own build line is re-read at ship and verify time.

## Deviations from Plan

None. The plan was executed as written. One execution slip, not a deviation: neuter (e) first ran with a malformed edit that failed to transform (not a RED); it was redone with a valid neuter and recorded above. The backup restore after the malformed attempt was `cmp=0`.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema; event tags add only fixed stat names and PostgREST code strings through the unchanged `captureToSentry` chokepoint.

## Self-Check: PASSED

- Commits `bc974bd55`, `7ad28666d`, `d50312e02` are ancestors of HEAD.
- The four source and test files and `TODOS.md` carry the changes recorded above; `STATE.md` and `ROADMAP.md` were not touched.

## Ship addendum (2026-12-01)

- Shipped as v0.133.131.0, PR #1446, squash merge `39016556c`. The PR was rebased once onto Phase 252's v0.133.130.0, and its VERSION file lost a trailing newline that the baseline-redump self-test refuses.
- Render mode on the PR head's own build: CI run `46649032596`, `frontend-build` job `142648405428`, head `36969c9a8`, printed `┌ ƒ /` and `ƒ  (Dynamic)  server-rendered on demand`. So `after()` runs per request on `/`.
- Review round 1 added an awaited `flush(2000)` to both hold helpers (MD-01 / SFH-F1). The record is in `247-REVIEW.md`.
