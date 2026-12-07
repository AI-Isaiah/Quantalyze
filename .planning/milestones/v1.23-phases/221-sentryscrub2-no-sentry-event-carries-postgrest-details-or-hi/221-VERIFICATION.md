---
phase: 221-sentryscrub2-no-sentry-event-carries-postgrest-details-or-hi
verified: 2026-11-27T12:00:00Z
post_deploy_check: 2026-12-06T08:26:37Z
status: passed
score: 6/6 must-haves verified
verified_at_sha: 5ecef6ba2d28551556b6f23f70bec9723fe0b783
drift_subjects:
  - src/lib/sentry-scrub.ts
  - src/instrumentation.ts
  - src/instrumentation-client.ts
  - src/lib/sentry-capture.ts
  - next.config.ts
  - src/app/auth/callback/route.ts
  - src/instrumentation.test.ts
  - src/instrumentation-client.test.ts
  - src/app/auth/callback/route.test.ts
  - src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "After deploy, load a page on the Vercel preview and on production, trigger a client capture (for example an error-boundary render), then watch the network panel for the ingest request and Sentry for the event."
    expected: "An ingest request goes to the DSN's ingest origin, and the event appears in Sentry with `environment` set (preview vs production) and no query string. `details` and `hint` are absent from any captured PostgREST object."
    why_human: "The browser init is gated on `process.env.NEXT_PUBLIC_SENTRY_DSN`, which `next.config.ts` inlines from `NEXT_PUBLIC_SENTRY_DSN` or `SENTRY_DSN` at BUILD time. Whether Vercel's build sees `SENTRY_DSN` is a deployment setting no repo check can read. If it does not, the init is a silent no-op and the goal's second half (a browser capture actually reaches Sentry) is false in production even though every code path is correct. RESEARCH A1."
---

# Phase 221: SENTRYSCRUB2 Verification Report

**Phase Goal:** No Sentry event, from any capture site, server or browser, carries a PostgREST error's `details` or `hint`, and a capture made in browser code actually reaches Sentry.
**Verified:** 2026-11-27 at HEAD `5ecef6ba2` (worktree `quantalyze-wt-221`, branch `gsd/phase-221-sentryscrub2`)
**Status:** passed (2026-12-06, after the post-deploy browser check below; `human_needed` from 2026-11-27 to 2026-12-06)
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths (ROADMAP success criteria 1-6, the contract)

| # | Truth | Status | Evidence |
| - | ----- | ------ | -------- |
| 1 | A real-SDK envelope test captures a plain object with `details`/`hint` sentinels through a direct `Sentry.captureException`; neither reaches the envelope; RED before the fix | VERIFIED | `src/instrumentation.test.ts` case "SCRB-01: a direct captureException of a plain PostgREST object ships neither details nor hint" runs through the in-memory transport. The arm is `dropPostgrestFields` in `src/lib/sentry-scrub.ts`, called from `scrubSentryEvent` before the walk. I neutered the call (`const armClean = true;`) in a scratch worktree: 9 tests went RED, the SCRB-01 real-SDK case and the WR-02 nested case among them (`Tests 9 failed \| 85 passed`). Restored; HEAD run is green. |
| 2 | The scrub lands before or with the browser `Sentry.init`; no build ships a client init without the scrub in its `beforeSend` | VERIFIED | Only two `Sentry.init(` sites exist in non-test source: `src/instrumentation.ts` and `src/instrumentation-client.ts`. Both set `beforeSend` and `beforeSendTransaction` to `scrubSentryEvent` from the one shared module `src/lib/sentry-scrub.ts`. Test "beforeSend and beforeSendTransaction ARE scrubSentryEvent, and no extra channel is configured" pins it. Plan 01 (scrub) is wave 1 and the client init is wave 2. Plan 04's recorded neuter (`beforeSend: (e) => e`) went RED on 4 cases. |
| 3 | A `captureToSentry` call in a `"use client"` module produces an event (proved by a test against the client init), and the client event passes the same scrub | VERIFIED | `src/instrumentation-client.test.ts`: "setStorageRecoveryFlag in a use-client module produces one tagged warning event" and "a captured plain PostgREST object ships neither details nor hint" run against the real browser SDK. In my neuter run the client file also went RED (2 cases). The real-bundler smoke recorded in 221-05-SUMMARY (`next build` with a fake DSN) found the DSN and the scrub string in `.next/static/chunks/342fbo93t3rrc.js`, and no server-boot string; I confirmed that chunk and the string are present in the worktree's `.next/`. Declared limit: vitest aliases `@sentry/nextjs` to `@sentry/browser`, so the build smoke is the only check that the client graph takes the browser export. |
| 4 | The auth callback's GoTrue error branch logs `error_code` sliced short and never `error_description`; test sends `error_code=otp_expired` with the email-change marker; RED before the fix | VERIFIED | `route.ts:207-217` logs `(verifyErrorCode ?? "none").slice(0, 64)` and the error value, before the marker redirect at `:225`; `error_description` is never read. `route.test.ts` cases S and T (marker-path, anti-vacuity on the redirect location, `not.toContain("secret-desc")`). The route fix itself shipped earlier in RESETFAILLOUD (701e4d9ca), so this phase adds the gate. I copied `git show 701e4d9ca^:.../route.ts` over the route in a scratch worktree: S and T both RED (13 failures in the file in total, from the pre-fix route also missing the recovery paths). Restored. |
| 5 | The three TODOS entries are deleted in the ship PR and named in its CHANGELOG entry | VERIFIED (deletion); CHANGELOG half handed to ship | `grep -c` of the three ids in `TODOS.md` is 0; `git diff --stat` shows `TODOS.md \| 46 --` (deletions only). The CHANGELOG entry is written by `/gsd-ship` in the release commit; 221-05-SUMMARY "For the CHANGELOG" carries the hand-off text, which names all three ids. Ship must write it. |
| 6 | PROOF-01: each gate goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp`, `cmp`), goes GREEN, recorded verbatim in the plan SUMMARY | VERIFIED | Each plan SUMMARY records RED names, `cp` restore, `cmp exit=0` and a GREEN rerun: 01 (unmodified source plus a neutered copy), 02 (three neuters including the pre-701e4d9ca route), 03 (RED at HEAD plus two neuters), 04 (five neuters). I independently reproduced the SCRB-01 neuter and the SCRB-03 pre-fix RED. |

**Score:** 6/6 truths verified, 0 behavior-unverified.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `src/lib/sentry-scrub.ts` | shared scrub with details/hint arm, browser-safe | VERIFIED | 585 lines; only import is `scrubSharePath`; exports `scrubSentryEvent`; arm walks nested objects to depth 3 (SDK normalise depth) and fails closed to a rebuild |
| `src/instrumentation.ts` | server init importing the shared scrub | VERIFIED | imports and re-exports `scrubSentryEvent`; no copy of the function remains |
| `src/instrumentation-client.ts` | browser init, DSN-gated, same scrub | VERIFIED | literal `process.env.NEXT_PUBLIC_SENTRY_*` reads, BrowserTracing/BrowserSession filtered, console breadcrumbs dropped, `dataCollection.urlQueryParams: false` |
| `next.config.ts` | DSN and environment inline, DSN-derived CSP connect-src origin | VERIFIED | `usableSentryDsn()` shared by the `env` inline and `withConfiguredSentryOrigin`; origin only, never the key; routes-manifest from the build smoke shows the origin and no key |
| `src/app/auth/callback/route.ts` | error_code log, unchanged this phase | VERIFIED | already carried the log; gate added |
| TODOS.md | three entries deleted | VERIFIED | see truth 5 |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `scrubSentryEvent` | `dropPostgrestFields` | direct call before `scrubRecordStrings` | WIRED | neutering it reds 9 tests |
| `instrumentation.ts` / `instrumentation-client.ts` | `sentry-scrub.ts` | `beforeSend` and `beforeSendTransaction` | WIRED | one function, two inits, pinned by test |
| `next.config.ts` `env` | `instrumentation-client.ts` | `NEXT_PUBLIC_SENTRY_DSN` literal read | WIRED | inlined into the built chunk (build smoke) |
| `next.config.ts` CSP | DSN ingest origin | `withConfiguredSentryOrigin` | WIRED | origin present in `.next/routes-manifest.json`, key absent |

### Data-Flow Trace (Level 4)

Not applicable to rendered data. The flow traced is event to scrub to transport: the real-SDK envelope tests read the bytes the in-memory transport receives, so the scrubbed event is what is asserted, not the hook's return alone.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Phase gates at HEAD | `npx vitest run src/instrumentation.test.ts src/instrumentation-client.test.ts src/app/auth/callback/route.test.ts src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts` | 4 files, 167 tests passed | PASS |
| SCRB-01 neuter bites | arm call replaced by `true`, scratch worktree | 9 failed, named SCRB-01 and WR-02 arms | PASS (RED as required) |
| SCRB-03 pre-fix bites | route from `701e4d9ca^` | S and T RED | PASS (RED as required) |
| Full `npm test` failures not this phase's | `src/lib/factsheet/compute.conventions.test.ts` on a detached `origin/main` worktree | same 2 failures (fixtures B and C, `skew` last-digit float difference) | PASS (pre-existing, identical on main) |

The scratch worktrees were removed afterwards and the phase worktree is clean.

The six load-timeout failures plan 05 recorded under full-suite load were not re-run by me; plan 05 reports them passing in isolation. A separate full run is in progress at the caller's end.

### Probe Execution

SKIPPED: the phase declares no `probe-*.sh` scripts.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ----------- | ----------- | ------ | -------- |
| SCRB-01 | 221-01, 221-05 | direct `captureException` of a PostgREST object ships neither field, real-SDK envelope test | SATISFIED | truth 1 |
| SCRB-02 | 221-03, 221-04, 221-05 | `captureToSentry` in `"use client"` produces an event through the same scrub; no client init without the scrub | SATISFIED in code; production delivery needs the human check | truths 2, 3 |
| SCRB-03 | 221-02, 221-05 | callback logs sliced `error_code`, never `error_description` | SATISFIED | truth 4 |

All three IDs declared in plan frontmatter appear in REQUIREMENTS.md (lines 202-204), and no other ID in REQUIREMENTS.md maps to Phase 221, so there are no orphans. The traceability table still reads Pending; the closing workflow owns flipping it.

### Anti-Patterns Found

None blocking. A `TBD`/`FIXME`/`XXX` scan is not applicable to a deletion-and-test phase beyond the files listed; the code review (`221-REVIEW.md`, 3 rounds, `status: clean`, 0 critical, 0 warning) fixed WR-01 (server query string), WR-02 (nested `details`/`hint`), WR-03 (span URL attributes), SFH-M1 and SFH-M2. Ten LOW/INFO items are recorded only in the review, per repo rule.

### Residuals recorded, not gaps

- `details` or `hint` passed in a caller's own `extra` (not under `__serialized__`) is not scrubbed. This is documented in the arm's docblock and in `sentry-capture.ts`. It is not "a PostgREST error captured as an object", which is what SC-1 and SCRB-01 define, so it does not fail the criteria.
- URL fragments survive both `urlQueryParams: false` and the scrub (accepted, app is PKCE-only, RESEARCH A5).
- A cold `next build` on 16.4.2 can exit 1 once on Next's security-upgrade retry nudge (221-05 "For the founder"). A decision for the founder, not for this phase.
- `src/lib/analytics-schemas.ts:55` still says `instrumentation.ts` is "the only Sentry init in the repo". Its point (the server registers no console integration) still holds; flagged for cleanup.

### Human Verification Required

#### 1. Browser events reach Sentry from a real deployment

**Test:** After the deploy, load a page on the Vercel preview and on production, trigger a client capture, open the browser's network panel for the ingest request and Sentry for the event.
**Expected:** The ingest request succeeds (the CSP admits its origin), the event shows the right `environment` and no query string, and no `details`/`hint` on any captured PostgREST object.
**Why human:** `SENTRY_DSN` visibility at Vercel build time is a project setting no repo check can read. If absent, set `NEXT_PUBLIC_SENTRY_DSN` or expose the variable to builds and redeploy; the code is correct either way and the production-delivery half of the goal depends on it. The init warns once in production when the build carries no browser DSN (SFH-M1).

### Post-deploy browser check (2026-12-06), closes human verification item 1

Run against production `https://quantalyze.xyz` on the deploy of `main` at 2026-12-06, which carries the Phase 221 ship (v0.133.103.0, #1392, merge `8875e9c0b`).

- **The build saw the DSN (RESEARCH A1 cleared).** The production response's `content-security-policy` `connect-src` carries the DSN's ingest origin (`*.ingest.de.sentry.io` under the org host). That origin is appended only when `usableSentryDsn()` found a DSN at build. A served client chunk under `/_next/static/immutable/chunks/` carries the ingest host and the scrub's `__serialized__` handling.
- **The browser client exists and is configured.** In a fresh tab on production, `window.__SENTRY__` holds a client (SDK `sentry.javascript.nextjs` 11.11.0) with `environment: "production"`, the ingest DSN host and no `tunnel`.
- **A capture is scrubbed on the wire.** `client.captureException` of a plain object `{ message, code: "P0221", details: "SENTINEL_DETAILS_221", hint: "SENTINEL_HINT_221" }`, read through a `beforeEnvelope` hook (which fires after `beforeSend`): the envelope's `extra.__serialized__` holds only `message` and `code`. Neither sentinel appears anywhere in the serialized envelope. The page was loaded as `/login?probe=221`, and `probe=221` appears nowhere in it either. The SDK's synthetic exception value names the object's keys (`code, details, hint, message`), not their values, which is the SDK's own wording and carries no data.
- **The envelope reached Sentry.** The resource timing shows one `fetch` to the ingest origin's envelope endpoint with HTTP status 200, so the CSP admitted it and Sentry accepted it. Event id `2cb449ee738a4930a137acc3827c9bec`.
- A second, identical-shaped probe sent no request. That is the SDK's default Dedupe integration dropping a repeat of the same synthetic exception, not a delivery failure.

**Declared limits.** (1) The event was not read back in the Sentry UI: the Sentry MCP needed a re-authentication at check time. Accepted-by-ingest (HTTP 200) is the reading. (2) The Vercel preview half was not exercised. Preview builds run the same `next.config.ts` code, which sets the environment from `VERCEL_ENV`; only the value differs.

### Gaps Summary

No gaps. All six success criteria hold against the code, and the RED proofs reproduce independently. The status was `human_needed` solely for the post-deploy delivery check, which passed on 2026-12-06 (section above). The CHANGELOG entry of v0.133.103.0 names all three TODOS ids (SC-5, second half; checked 2026-12-06).

---

_Verified: 2026-11-27_
_Verifier: Claude (gsd-verifier)_
