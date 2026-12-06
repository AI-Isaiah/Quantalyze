---
phase: 221-sentryscrub2-no-sentry-event-carries-postgrest-details-or-hi
plan: 05
subsystem: observability
tags: [sentry, next-build, csp, runbook, todos, SCRB-01, SCRB-02, SCRB-03]
requires:
  - phase: 221
    provides: "plans 01-04: the shared scrub, the callback gate, the DSN inline plus CSP origin, the browser init"
provides:
  - "build-smoke proof that a real next build with a DSN ships the browser init and the shared scrub, not the server boot module, and admits the ingest origin in the global CSP with no key"
  - "dated Phase 221 corrections beside every claim that the browser has no Sentry"
  - "runbook rows for the browser DSN, browser environment and the shared scrub"
  - "the three phase-owned TODOS entries deleted"
affects: [gsd-ship CHANGELOG entry for Phase 221]
tech-stack:
  added: []
  patterns: ["dated CORRECTED note beside the stale claim, old text kept as lineage"]
key-files:
  created: []
  modified:
    - src/app/error.tsx
    - src/app/global-error.tsx
    - src/app/api/keys/feeds/route.ts
    - src/app/api/keys/feeds/route.test.ts
    - src/instrumentation-client.ts
    - src/instrumentation-client.test.ts
    - docs/runbooks/sentry-triage.md
    - TODOS.md
key-decisions:
  - "[Pointer sweep] the two plan-04 files that cite [167.2.1-CLIENT-SENTRY-NOOP] as lineage got a comment-only dated note; the id no longer exists in TODOS.md"
  - "[analytics-schemas.ts] no note added: its 'only Sentry init in the repo' sentence is about the server console integration, which is still true; see Notes"
requirements-completed: [SCRB-01, SCRB-02, SCRB-03]
status: complete
metrics:
  duration: "~45 min"
  completed: 2026-11-27
commits: 2
plan_head_before: 6339270e58d6568e0d9368b70af015d8890c285d
plan_head_after: b5f8e81b0
actuals:
  tokens: 5200
  tasks: 3
  commits: 2
---

# Phase 221 Plan 05: build smoke, pointer fixes, TODOS deletion and the phase gate Summary

A production `next build` with a DSN compiles the browser Sentry init and the shared scrub into the client assets (and keeps the server boot module out), the global CSP admits the DSN's ingest origin and no key, every stale "no browser Sentry" comment is dated and corrected, and the three TODOS entries Phase 221 owns are deleted.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 (tracer) | real `next build` with a DSN, static-asset and header-table checks | none (read-only; writes only the gitignored `.next/`) |
| 2 | dated corrections in four source files, runbook rows | d60aa8303 |
| 3 | three TODOS entries deleted, lineage pointers dated, phase gate | b5f8e81b0 |

## Build-smoke record (Task 1)

`node scripts/verify-plan-anchors.mjs <this plan>` first: `claims: 3 checked`, `OK: 1 plan file(s), no stale claims.`, exit 0.

Command (CI `frontend-build` env values verbatim, plus a fake `.invalid` DSN so nothing can leave the machine):

```
NEXT_PUBLIC_SUPABASE_URL=https://placeholder.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=placeholder SUPABASE_SERVICE_ROLE_KEY=placeholder_service_role ADMIN_EMAIL=test@example.com PLATFORM_NAME=Quantalyze PLATFORM_EMAIL=test@example.com SHARE_TOKEN_SECRET=placeholder_share_token_secret_not_a_real_secret SENTRY_DSN=https://publickey@o0.ingest.sentry.invalid/1 npm run build
```

Build facts: Next.js 16.4.2 (Turbopack). `Compiled successfully in 51s`, `Finished TypeScript in 2.0min`, `Generating static pages using 9 workers (63/63)`, route table printed. Logs are under `<scratchpad>/221-05/` (`build-attempt1.log`, `build-attempt2.log`, `build3.log`).

### Exit status: 1, 1, then 0 (an environment notice, not this phase's code)

Attempts 1 and 2 did all the compile, typecheck and page generation, then exited 1 with `Error [SecurityFatalError]: Your version of Next.js is affected by a known security vulnerability.` and `Retry the same command to continue the original task.` This is `node_modules/next/dist/lib/upgrade/nudge.js`: it writes a retry receipt under `.next/cache/next-agentic-upgrade-retries` and lets the identical command through on the next run, within a 5-minute window (`RETRY_TTL`). Attempt 3, started 1 minute after attempt 2's receipt, printed `Your version of Next.js is affected by a known security vulnerability. This command is continuing after the upgrade reminder.` and exited 0 in 11 s (Turbopack cache). `grep -a -c "Failed to compile\|Build error" build3.log` printed 0. The plan's `fails_when` ("non-zero exit, or Failed to compile / Build error") is therefore met only by attempt 3. This is a real build, not the substitute path; esbuild was NOT used. What attempt 3 does NOT prove is a cold compile: its compile step came from the cache that attempts 1-2 populated with the same env and sources, so the compile evidence is attempt 1's (`Compiled successfully in 51s`). See "For the founder" below: this nudge can fail a cold CI build once.

### Checks (run on the attempt-3 `.next/`, quoted)

```
grep -a -rl "o0.ingest.sentry.invalid" .next/static | wc -l            -> 1   (.next/static/chunks/342fbo93t3rrc.js)
grep -a -rl "event content withheld" .next/static | wc -l              -> 1
grep -a -rl "soft-skip features DISABLED" .next/static | wc -l         -> 0
grep -a -c "https://o0.ingest.sentry.invalid" .next/routes-manifest.json -> 1
grep -a -c "publickey@" .next/routes-manifest.json                      -> 0
```

The header table is `.next/routes-manifest.json`, so the plan's fallback search was not needed. Its `/(.*)` header's `Content-Security-Policy` directive reads `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://plausible.io https://o0.ingest.sentry.invalid`: the ingest origin and no key. The DSN's public key is inlined into the browser chunk by design (`next.config.ts` comment: a DSN authorises sending, never reading); `publickey@` appears in `.next/static` once, never in the header table.

Chunk size, for the ship notes: the DSN-carrying chunk `342fbo93t3rrc.js` is 237,252 bytes raw and **74,579 bytes gzip (about 72.8 KiB)** (`gzip -c <chunk> | wc -c`), against RESEARCH A3's esbuild-proxy estimate of about 60 KiB. The chunk may carry other modules besides the SDK, so this is an upper bound on the SDK's own cost.

## Task 2: dated corrections

Comment-only in `src/app/error.tsx`, `src/app/global-error.tsx`, `src/app/api/keys/feeds/route.ts`, `src/app/api/keys/feeds/route.test.ts`. `grep -c captureToSentry src/lib/key-feeds.ts` printed 0 first, so the keys/feeds notes say the reader still does not capture the deny. Runbook: three Config-table rows (Browser DSN, Browser environment, Scrub) and one dated Phase 221 line.

- Diff guard: `git diff -U0 9c5603300 -- <the four files> | grep '^[-+]' | grep -v '^[-+][-+]' | grep -v '^+$' | grep -vc '^+[[:space:]]*//'` printed `0`.
- `grep -c "Phase 221"`: error.tsx 2, global-error.tsx 2, route.ts 1, route.test.ts 1; `grep -c "instrumentation-client" docs/runbooks/sentry-triage.md` 1.
- `npx vitest run src/app/error.test.tsx src/app/global-error.test.tsx src/__tests__/error-boundaries-retry.test.tsx src/app/api/keys/feeds/route.test.ts`: `Test Files  4 passed (4)`, `Tests  37 passed (37)`. `npx eslint` on the four files: exit 0.

## Task 3: TODOS deletion, pointer sweep, phase gate

Deleted whole, by marker (byte backup `<scratchpad>/221-05/TODOS.md.bak` taken and `cmp`-checked first): `[219-CALLBACK-VERIFY-ERROR-LOG]`, `[209-SENTRY-DIRECT-CAPTURE-DETAILS]`, `[167.2.1-CLIENT-SENTRY-NOOP]` (with its Interim rule paragraph). `git diff --numstat -- TODOS.md` prints `0	46	TODOS.md` (0 added, 46 removed, two hunks). Counts after: the three ids 0; `167.2.1-LOCAL-STACK-NO-CROSS-WORKTREE-LOCK]` 1, `225-SWAP-LOCKSET-PIN]` 1, `198-FD3-SIDEBAR-ADD-A-STRATEGY]` 1.

Pointer sweep (lineage excluded):

```
.planning/REQUIREMENTS.md:202-204   the three covers: ids (closing workflow owns)
.planning/ROADMAP.md:1067           the goal text (closing workflow owns)
src/instrumentation-client.test.ts:91
src/instrumentation-client.ts:7
```

The last two are plan 04's own lineage mentions ("was a silent no-op ([id])"), a new hit since the plan was written. Fixed with a comment-only dated note each (closed and deleted from TODOS.md by Phase 221, 2026-11-27, lineage only) in b5f8e81b0.

Tests that read TODOS.md plus `src/instrumentation-client.test.ts`: `Test Files  8 passed (8)`, `Tests  290 passed (290)`.

### Phase gate totals (at b5f8e81b0)

- `npm run typecheck`: `tsc --noEmit`, `TC_EXIT=0`.
- `npm run lint`: `✖ 4 problems (0 errors, 4 warnings)` (the pre-existing unused-var warnings in `queries.stale-analytics-detail.test.ts` and others), all `check-*` scripts OK incl. `check-planning-hygiene`, `LINT_EXIT=0`.
- `npm test` (`vitest run`, full): **`Test Files  6 failed | 1287 passed | 20 skipped (1313)`, `Tests  8 failed | 28248 passed | 306 skipped (28562)`, Duration 543.05s. NOT GREEN as run.** Breakdown of the 8:
  - 6 are `Error: Test timed out in 5000ms` under full-suite load (seam-venue-vocabulary invariant, FactsheetView.headline-coverage Test E, strategies page.merged allocator case, two page.key-pill cases, ci-docs-path-filter derivation). Re-run in isolation, those five files pass (`Test Files  1 failed | 5 passed (6)` for the six-file isolation run, the one failure being the file below).
  - 2 are deterministic and not caused by this phase: `src/lib/factsheet/compute.conventions.test.ts` fixtures B and C, inline snapshots of `skew` differing in the last digit (`-0.11360716852722537` vs `-0.11360716852722538`; `0.036844507138639` vs `0.036844507138638946`). That is a host floating-point last-ULP difference. Phase 221 touches nothing under `src/lib/factsheet` (`git diff 87246b2338a HEAD --name-only` lists no factsheet file). I did not verify them against a pristine checkout (no stash or checkout of uncommitted work is allowed, and the tree here has no pre-221 build), so "pre-existing" rests on the empty diff, not on a before/after run.
  - Skipped: 20 files and 306 tests were skipped by their own `skip` conditions, as in any run of this suite; none were skipped by this plan.

## Deviations from Plan

**1. [Rule 3 - Blocking, environment] The first two builds exited 1 on Next's security-upgrade retry nudge.** Described above. The third identical run exited 0 with the nudge's retry path. I did not run `next upgrade` and changed no dependency: that instruction came from the build's output, not from the plan, and an upgrade changes package.json and lockfile, outside this plan's write scope. Recorded for the founder below.

**2. [Rule 1 - pointer] Two extra comment-only notes in `src/instrumentation-client.ts` and `src/instrumentation-client.test.ts`**, because the sweep found plan 04's lineage mentions of a now-deleted id (CLAUDE.md TODOS rule b: fix pointers to the id the ship closes in the same PR). Files are outside this plan's `files_modified`, comment lines only.

## For the founder

`next build` on this checkout prints `Your version of Next.js is affected by a known security vulnerability` for 16.4.2 and, the first time a given command runs, exits 1 after finishing the build; the identical command within 5 minutes then passes. A cold CI `frontend-build` job runs the command once, so it may red once on this notice. I did not act on its "run the security upgrade" instruction. Whether to bump Next is your call.

## For the CHANGELOG (hand-off to /gsd-ship)

Section vocabulary below follows the repo's own (`### Removed`, `### Notes`, `### Added`, `### Changed`).

- `### Removed`: `TODOS.md` entries `[209-SENTRY-DIRECT-CAPTURE-DETAILS]` (SCRB-01), `[167.2.1-CLIENT-SENTRY-NOOP]` (SCRB-02, with its Interim rule) and `[219-CALLBACK-VERIFY-ERROR-LOG]` (SCRB-03) are closed and deleted. Pointer fixes: dated notes in `src/instrumentation-client.ts` and its test.
- `### Notes` (SCRB-03 history): `[219-CALLBACK-VERIFY-ERROR-LOG]`'s code half had already shipped in RESETFAILLOUD (#1375, commit 701e4d9ca); this phase closed the entry with the missing gate (plan 02, a callback test red on the route from before 701e4d9ca).
- `### Changed` (behaviour on first deploy): browser events start flowing from Sentry's `GlobalHandlers` plus the "use client" capture files, including SignupForm's `captureMessage` and both error boundaries (`error.tsx`, `global-error.tsx`). Sentry quota use and new-issue alerts rise; existing alert rules are founder-side.
- `### Notes` (accepted residual): URL fragments survive both `urlQueryParams: false` and the scrub, in `request.url` and navigation breadcrumbs. Accepted: the app is PKCE-only (RESEARCH A5, an absence reading), so no fragment carries an auth secret.
- `### Notes` (bundle cost): the DSN-carrying client chunk measured by a real `next build` is 74,579 bytes gzip (about 72.8 KiB), against RESEARCH A3's proxy estimate of about 60 KiB.
- `### Notes` (declared test limit, from plan 04): `@sentry/nextjs`'s own client wrapper is outside the vitest loop, which aliases it to `@sentry/browser`; this plan's real-bundler smoke is the only check that the client graph takes the browser export.
- `### Notes` (docs): `docs/runbooks/sentry-triage.md` gains the Browser DSN, Browser environment and Scrub rows and a dated Phase 221 line (browser events exist from this phase on and are told apart by the event's platform and SDK).

### Manual post-deploy check (RESEARCH A1, VALIDATION manual-only row)

Load a page on the deployed preview and on production, trigger a client capture, then see the ingest request in the browser's network panel and the event in Sentry with `environment` set and no query string. If no event arrives, the Vercel build did not see `SENTRY_DSN`: set `NEXT_PUBLIC_SENTRY_DSN` or expose the variable to builds, then redeploy (the build inlines it; a runtime-only variable is invisible to the browser init).

## Notes

- `src/lib/analytics-schemas.ts:55` calls `src/instrumentation.ts` "the only Sentry init in the repo". Literally false now, but the sentence's point is that the server setup registers no console integration, so `console.error` lines do not reach Sentry; that seam runs server-side and the server init is unchanged. No note added (outside this plan's write scope and true in the sense used). Flag for cleanup if a later reader trips on it.
- `.next/` is gitignored and was never staged. Docker was not used.

## Known Stubs

None.

## Threat Flags

None. No new network surface; the CSP origin and public DSN inline were plans 03 and 04.

## Self-Check: PASSED

- FOUND: `.planning/phases/221-sentryscrub2-no-sentry-event-carries-postgrest-details-or-hi/221-05-SUMMARY.md`.
- FOUND in history: d60aa8303, b5f8e81b0 (`git merge-base --is-ancestor` both succeed at HEAD).
- `commits: 2` measured from `plan_head_before` (6339270e5) with `git rev-list --count` before this SUMMARY's docs commit.
- The `npm test` run is NOT green (8 failures, explained above); typecheck and lint are green. That is reported, not rounded to a pass.
