---
phase: 221-sentryscrub2-no-sentry-event-carries-postgrest-details-or-hi
plan: 01
subsystem: observability
tags: [sentry, scrub, postgrest, beforeSend, SCRB-01]
requires: []
provides:
  - "src/lib/sentry-scrub.ts: scrubSentryEvent (share-token walk plus the details/hint arm), browser-safe, one import"
  - "SCRB-01: a direct Sentry.captureException of a plain PostgREST object ships neither details nor hint"
affects: [221-04 browser Sentry.init (imports the same function), Phase 247 SENTRYHELD (owns the direct-site callers)]
tech-stack:
  added: []
  patterns: ["one scrub function for every runtime, re-exported from the server entry", "guarded read, verified write, rebuild at nearest writable parent"]
key-files:
  created: [src/lib/sentry-scrub.ts]
  modified: [src/instrumentation.ts, src/instrumentation.test.ts, src/lib/sentry-capture.ts]
key-decisions:
  - "[Scrub placement] one arm in scrubSentryEvent on extra.__serialized__ only; the 12 direct sites are not re-routed"
  - "[Code layout] scrub moved byte-for-byte into src/lib/sentry-scrub.ts; instrumentation.ts imports and re-exports it"
status: complete
metrics:
  duration: "~25 min"
  completed: 2026-11-27
commits: 2
plan_head_before: 87246b2338a18c8acdab5da0452e3228a159b215
plan_head_after: 82539862e9f28c3fd0612c05181fb955e92d9fd0
actuals:
  tokens: 8200
  tasks: 2
  commits: 2
---

# Phase 221 Plan 01: SCRB-01 details/hint arm and the shared scrub module Summary

A PostgREST error object captured directly with `Sentry.captureException` now loses `details` and `hint` at the last hop, and `scrubSentryEvent` lives in `src/lib/sentry-scrub.ts` (one import, `scrubSharePath`) so plan 04's browser init can import the very same function.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 (tracer) | SCRB-01 real-SDK envelope case RED, then the `dropPostgrestFields` arm in place | 497af0e00 |
| 2 | Move the scrub to `src/lib/sentry-scrub.ts`, re-export, dated notes, five guarded-edge cases, identity pin | 82539862e |

## What was built

- `POSTGREST_DROP_KEYS`, `dropDetailsAndHint(target)`, `dropPostgrestFields(event, ctx)` inside the scrub. The arm runs before the share-token walk, so the walk scrubs whatever the arm rebuilt. `cleanOrWithhold` cleans `__serialized__` in place or rebuilds it at `extra`; if `extra` is not writable it is rebuilt at the event; a settle read then drops the two keys again from any rebuilt copy (RESEARCH Pitfall 2). `rootClean` is the walk AND the arm. `ctx.channel` is reset in a `finally`.
- The moved region is byte-identical to the 519 lines extracted from `src/instrumentation.ts` (checked with `diff`, exit 0), under a module header stating why it must stay browser-safe. `register()` is byte-unchanged against `87246b233` (diff exit 0).
- Dated corrections (2026-11-27): the "WHY STRUCTURAL" paragraph of the moved docblock, and the "WHAT THIS DOES NOT CLOSE" paragraph in `src/lib/sentry-capture.ts` (comment only). The "SENTRY IS SERVER-ONLY" paragraph is untouched; plan 04 corrects it.

## PROOF-01 record

Backups: `<scratchpad>/221-01/` (outside the worktree, never committed).

### RED 1: unmodified source (before the arm existed)

Command: `npx vitest run src/instrumentation.test.ts -t "SCRB-01"`

```
 ❯ |node| src/instrumentation.test.ts (67 tests | 1 failed | 66 skipped) 394ms
   ❯ [209 CR-01/CR-02] the registered Sentry options, through the real SDK envelope (5)
     × SCRB-01: a direct captureException of a plain PostgREST object ships neither details nor hint 392ms
AssertionError: expected '[[{"event_id":"db0df030a7fd4a23843f6c…' not to contain 'DETAILS-SENTINEL'
Expected: "DETAILS-SENTINEL"
...  "extra":{"__serialized__":{"code":"23505","message":"duplicate key value","details":"DETAILS-SENTINEL Key (email)=(victim@example.com) already exists","hint":"HINT-SENTINEL ask the founder"}} ...
 ❯ src/instrumentation.test.ts:1272:28
    1272|     expect(serialized).not.toContain("DETAILS-SENTINEL");
 Test Files  1 failed (1)
      Tests  1 failed | 66 skipped (67)
```

(The Received envelope string is several KB of stack frames and modules; elided above except the `extra.__serialized__` fragment. The `toMatchObject` anti-vacuity assertion on `code`/`message` passed before the absence assertion failed, so the failure is the arm's absence.)

### RED 2: neutered byte-backup copy

```
cp src/lib/sentry-scrub.ts <scratchpad>/221-01/sentry-scrub.ts.bak
sed: const armClean = dropPostgrestFields(event, ctx);  ->  const armClean = true;
npx vitest run src/instrumentation.test.ts
```

```
 ❯ |node| src/instrumentation.test.ts (73 tests | 5 failed) 321ms
       × SCRB-01: a frozen __serialized__ holding details/hint is rebuilt at extra without them 7ms
       × SCRB-01: a frozen extra holding a frozen __serialized__ is rebuilt at the event without details/hint 1ms
       × SCRB-01: a throwing non-configurable details getter is omitted by the rebuild and never thrown out of the hook 1ms
       × SCRB-01: a deep-frozen event carrying details/hint comes back as the root-withheld replacement 2ms
     × SCRB-01: a direct captureException of a plain PostgREST object ships neither details nor hint 16ms
 Test Files  1 failed (1)
      Tests  5 failed | 68 passed (73)
```

The two cases that stay green under the neuter are the two that must (frozen `__serialized__` with neither key; identity pin), plus all 66 pre-existing cases.

### Restore and GREEN

```
cp <scratchpad>/221-01/sentry-scrub.ts.bak src/lib/sentry-scrub.ts
cmp <scratchpad>/221-01/sentry-scrub.ts.bak src/lib/sentry-scrub.ts   -> cmp=0
npx vitest run src/instrumentation.test.ts tests/integration/sentry-environment.test.ts src/lib/sentry-capture.test.ts
 Test Files  3 passed (3)
      Tests  103 passed (103)
npm run typecheck   -> tsc --noEmit, no errors
npx eslint src/lib/sentry-scrub.ts src/instrumentation.ts src/instrumentation.test.ts src/lib/sentry-capture.ts   -> exit 0
```

## Acceptance greps (at HEAD 82539862e)

- `export function scrubSentryEvent`: 1 in `src/lib/sentry-scrub.ts`, 0 in `src/instrumentation.ts`
- `^import ` in `src/lib/sentry-scrub.ts`: 1 (`scrubSharePath`)
- `from "@/lib/sentry-scrub"` in `src/instrumentation.ts`: 2
- `Phase 221` in `src/lib/sentry-capture.ts`: 2
- `function dropPostgrestFields`: 1 (in `src/lib/sentry-scrub.ts`)
- `register()` diff against `87246b233`: exit 0
- `npx knip` reports nothing for `sentry-scrub` or `instrumentation`

## Deviations from Plan

None - plan executed exactly as written, with two notes:

- The identity-pin case sits in the enclosing `[164 SHARE-01]` describe, next to the `[209 SC2]` describe rather than inside it, because it needs the env save/restore and `vi.clearAllMocks` that describe owns and uses no `deliver()`/`registeredInitOptions` helpers.
- The plan's anchors name base `9c5603300`; the worktree base was `87246b233`. The `register()` diff gate was run against `87246b233` (the actual plan base). Same result: the function is untouched.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or trust-boundary file access. T-221-04 (a wrapped PostgREST object, or details in a caller's own `extra`) stays accepted and is recorded in the `dropPostgrestFields` docblock; Phase 247 SENTRYHELD owns it.

## Self-Check: PASSED

- FOUND: src/lib/sentry-scrub.ts
- FOUND: commit 497af0e00 (ancestor of HEAD)
- FOUND: commit 82539862e (ancestor of HEAD)
- `commits: 2` measured from `git rev-list --count 87246b233..HEAD`
