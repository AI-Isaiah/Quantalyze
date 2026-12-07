---
phase: 221-sentryscrub2-no-sentry-event-carries-postgrest-details-or-hi
plan: 02
subsystem: auth
tags: [auth-callback, logging, gate, SCRB-03, PROOF-01]
requires: []
provides:
  - "SCRB-03: a gate that a failed email-change verify (marker in next) logs error_code and error, never error_description, before the marker redirect"
  - "the 64-character cut of the logged error_code is pinned"
affects: [src/app/auth/callback/route.test.ts]
tech-stack:
  added: []
  patterns: ["spy on console.error in try/finally, filter calls to the one log line, anti-vacuity on the redirect location first"]
key-files:
  created: []
  modified: [src/app/auth/callback/route.test.ts]
key-decisions:
  - "[SCRB-03] route.ts unchanged: it already logs on the marker path since 701e4d9ca; only the missing gate was added"
  - "[Claude's Discretion] sliced length pinned at 64, the value the code already uses"
status: complete
metrics:
  duration: "~15 min"
  completed: 2026-11-27
commits: 2
plan_head_before: 22967922676b4f4e4741a2e5a7c0e9483eebbd63
plan_head_after: 50d33974c6a079e66b06d41281c79b0de7bd109f
actuals:
  tokens: 1000
  tasks: 2
  commits: 2
---

# Phase 221 Plan 02: SCRB-03 marker-path verify-error log gate Summary

A new describe `GET /auth/callback — SCRB-03 the marker-path verify error is logged` pins, on the email-change marker path, that the GoTrue verify-error log fires once with `otp_expired` and `access_denied`, never carries `error_description`, and cuts `error_code` to 64 characters. `src/app/auth/callback/route.ts` was not changed.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 (tracer) | Case S: marker-path verify error logs code and error, never the description | f51c2ee82 |
| 2 | Case T: the logged error_code is cut to 64 characters; RED on the pre-701e4d9ca route | 50d33974c |

Plan anchors: `node scripts/verify-plan-anchors.mjs <this plan>` printed `OK: 1 plan file(s), no stale claims.` (exit 0).

## PROOF-01 record

Backups: `<scratchpad>/221-02/` (outside the worktree, never committed): `route.ts.bak` (HEAD route), `route.prefix.ts` (`git show 701e4d9ca^:src/app/auth/callback/route.ts`), `route.test.full.bak`.

Baseline GREEN at HEAD with both cases in place: `Test Files  1 passed (1)`, `Tests  43 passed (43)`.

### RED 1: log block deleted (byte-backup copy of route.ts)

Neutered by deleting only the `if (verifyError || verifyErrorCode) { console.error(...) }` block.
Command: `npx vitest run src/app/auth/callback/route.test.ts`

```
 × S: a failed email-change verify logs the code and error, never the description 6ms
 × T: the logged error_code is cut to 64 characters 1ms
 × Q: the verify-error branch logs error_code and error, never error_description 1ms
AssertionError: expected [] to have a length of 1 but got +0        (S and T)
AssertionError: expected "error" to be called with arguments: [ …(3) ]   (Q)
 Test Files  1 failed (1)
      Tests  3 failed | 40 passed (43)
```

Restore: `cp .../221-02/route.ts.bak src/app/auth/callback/route.ts` then `cmp .../route.ts.bak src/app/auth/callback/route.ts` printed `cmp exit=0`. GREEN rerun: `Test Files  1 passed (1)`, `Tests  43 passed (43)`. `git diff --quiet -- src/app/auth/callback/route.ts` printed `route-diff=0`.

### RED 2: the route from before 701e4d9ca

`git show 701e4d9ca^:src/app/auth/callback/route.ts` contains 0 occurrences of `verify redirected` (`grep -ac` printed 0). It copied over route.ts imports cleanly (assertion failures, not an import failure).
Command: `npx vitest run src/app/auth/callback/route.test.ts -t "SCRB-03"`

```
 × S: a failed email-change verify logs the code and error, never the description 32ms
 × T: the logged error_code is cut to 64 characters 2ms
AssertionError: expected [] to have a length of 1 but got +0        (both)
 Test Files  1 failed (1)
      Tests  2 failed | 41 skipped (43)
```

Restore: `cp route.ts.bak2 src/app/auth/callback/route.ts` (a second byte copy of the HEAD route), `cmp` exit 0 (`restore cmp=0`), and `cmp route.ts.bak src/app/auth/callback/route.ts` clean. `route-diff=0`.

### RED 3: error_code slice removed (byte-backup copy)

Neutered by changing `(verifyErrorCode ?? "none").slice(0, 64),` to `(verifyErrorCode ?? "none"),` only.
Command: `npx vitest run src/app/auth/callback/route.test.ts -t "SCRB-03"`

```
 × T: the logged error_code is cut to 64 characters 6ms
AssertionError: expected 'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE…' to be 'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE…' // Object.is equality
 Test Files  1 failed (1)
      Tests  1 failed | 1 passed | 41 skipped (43)
```

S stayed GREEN (`1 passed`), so T pins the slice and nothing else. Restore: `cp route.ts.bak src/app/auth/callback/route.ts`, `cmp` printed `restore cmp=0`.

### Final GREEN

`npx vitest run src/app/auth/callback/route.test.ts`: `Test Files  1 passed (1)`, `Tests  43 passed (43)`. `git diff --quiet -- src/app/auth/callback/route.ts` printed `route-diff=0`; `git diff --quiet 9c5603300 -- src/app/auth/callback/route.ts` printed `route-vs-9c56=0`. `npm run typecheck` exits 0.

Acceptance greps: `grep -ac "SCRB-03 the marker-path verify error is logged"` = 1, `grep -ac "email_change%3Dconfirmed"` = 9, `grep -ac 'repeat(200)'` = 1.

## Deviations from Plan

None - plan executed exactly as written. The two cases were written in one edit; to keep per-task commits, case T was held back from the Task 1 commit (test file backed up to `route.test.full.bak`, T removed, committed, then restored by `cp` and `cmp` exit 0).

## Known Stubs

None.

## Threat Flags

None. No production code changed; T-221-05, T-221-06 and T-221-07 dispositions are carried out by the cases.

## Self-Check: PASSED

- src/app/auth/callback/route.test.ts contains the SCRB-03 describe: FOUND
- Commits f51c2ee82 and 50d33974c are on the branch.
- src/app/auth/callback/route.ts byte-identical to HEAD and to 9c5603300.
