---
phase: 290-fxrates-the-ecb-euro-fixing-is-stored-every-day-by-its-own-j
plan: 03
subsystem: api
tags: [fx, ecb, vercel-cron, seam, sentry, rate-limit, proof-01]

requires:
  - phase: 290-01
    provides: POST /api/fx-refresh (200 {symbol, through, points, source}, 500 FX_REFRESH_FAILED, _FX_REFRESH_DEADLINE_S = 85.0)
provides:
  - "Vercel cron route GET/POST /api/cron/refresh-fx at 20 0 * * * (its own file, its own Sentry tag cron.refresh-fx, its own limiter identifier fx-refresh:cron)"
  - "refreshFx wrapper and FxRefreshResponseSchema through the ONE analytics seam under budget key fx-refresh (timeoutMs 100000, retries 0, dependencies [])"
  - "every seam, route, limiter, cron and emitted-code roster names the new key, route and schedule; MAX_CRONS_ALLOWED stays 10 and is now exactly reached"
  - "analytics-service/tests/test_fx_refresh_seam_margin.py: the service deadline sits at least 10 s below the seam budget, read from resilient-fetch.ts by symbol"
affects: [290-02, 290-04, 291-FXCONVERT]

plan_head_before: e4eff92f16fdda512c0f85f463292581ef2e63d4
plan_head_after: b7576712e

actuals:
  tokens: 31000
  tasks: 2
  commits: 2

tech-stack:
  added: []
  patterns:
    - "A cron route whose failure arms are ONE catch (scrubbed console line, awaited capture, static 502) and whose freshness rule lives in the service, not in the route"
    - "A cross-language deadline pin that reads the TypeScript budget by regex and refuses a duplicated row"

key-files:
  created:
    - src/app/api/cron/refresh-fx/route.ts
    - src/app/api/cron/refresh-fx/route.test.ts
    - analytics-service/tests/test_fx_refresh_seam_margin.py
  modified:
    - src/lib/analytics-client.ts
    - src/lib/analytics-schemas.ts
    - src/lib/resilient-fetch.ts
    - src/lib/seam-retry-registry.ts
    - src/lib/seam-retry-registry.test.ts
    - src/lib/seam-constants.pin.test.ts
    - src/lib/resilient-fetch.wiring.test.ts
    - src/lib/seam-budgets.invariant.test.ts
    - src/lib/seam-log-coverage.test.ts
    - src/lib/seam-ratelimit-posture.invariant.test.ts
    - src/lib/api/limiter-ordering.test.ts
    - src/__tests__/vercel-cron-limits.test.ts
    - src/lib/wizardErrors.ts
    - src/lib/seam-venue-vocabulary.invariant.test.ts
    - vercel.json

key-decisions:
  - "The route has NO calendar freshness check (the BTC route's `yesterday` throw is deleted): FX `through` is the newest fixing date and is legitimately 1 to 4 days old on a weekend or holiday run; the 4-day rule is the service's"
  - "SEAM_BUDGETS fx-refresh is timeoutMs 100000 with timeoutMs as the FIRST key of the row, because the Python margin pin reads it by regex"
  - "FX_REFRESH_FAILED's reachability statement in wizardErrors.ts and the vocabulary roster was rewritten to the measured truth now that a caller exists"

patterns-established:
  - "A new analytics wrapper moves nine rosters in one commit; each roster's own failure message gave the true count"

requirements-completed: [FX-01]

coverage:
  - id: D1
    description: "Vercel Cron's daily GET /api/cron/refresh-fx reaches POST /api/fx-refresh through the seam under fx-refresh and answers 200 {ok, through, points} from a valid service 200"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "src/app/api/cron/refresh-fx/route.test.ts (tracer arm, real-seam arm)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every refresh failure answers a static 502 with exactly one Sentry capture tagged cron.refresh-fx (never the BTC tag); 401, 429 and 503 gates hold; a 3 or 4 day old through is a 200"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "src/app/api/cron/refresh-fx/route.test.ts (29 tests)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The service deadline (85 s) sits at least 10 s below SEAM_BUDGETS fx-refresh timeoutMs (100000) and the route fits the 120 s ceiling"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_fx_refresh_seam_margin.py; src/lib/seam-budgets.invariant.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "Every roster (retry registry, constants pin, wiring B-17, route budgets, log coverage, limiter posture, limiter ordering, cron inventory, emitted codes) names the new key, route and schedule"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "the eleven files of the Task 1 automated verify"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-12-20
status: complete
---

# Phase 290 Plan 03: FX refresh cron route Summary

**A daily Vercel cron route `/api/cron/refresh-fx` (00:20 UTC) calls the service's `POST /api/fx-refresh` through the one analytics seam under its own budget key `fx-refresh`; every failure answers a static 502 with one Sentry capture tagged `cron.refresh-fx`, so an FX failure pages as FX and never as the BTC refresh, and a 3 or 4 day old weekend fixing is a 200.**

## Performance

- **Duration:** about 25 min
- **Tasks:** 2 of 2 (Task 1 tracer, Task 2 auto/tdd)
- **Commits (2 measured with `git rev-list --count e4eff92f1..b7576712e`, before this SUMMARY's own docs commit):** `3449224ab` (Task 1, feat), `b7576712e` (Task 2, test)
- **Files:** 3 created, 15 modified, all inside the plan's `files_modified`; `analytics-service/routers/cron.py` and `services/fx_rates.py` carry no diff against the plan start

## Accomplishments

- The route (GET and POST): `CRON_SECRET` Bearer gate (401, limiter and service not consulted), `adminActionLimiter` under the fixed identifier `fx-refresh:cron` (429 on deny; 503 plus one Sentry capture tagged stage `limiter` when the limiter is misconfigured), then `refreshFx`. The ONE catch arm logs through `scrubSeamError`, awaits `captureToSentry` with tags `{route: "cron.refresh-fx", stage: "refresh"}` and answers `{ok: false}` 502. The BTC route and its test are untouched (diff gate exit 0).
- No calendar check in the route. Pinned by the `old_but_valid_through` arms (through 2026-12-18, 3 days old, and 2026-12-17, 4 days old, on a pinned Monday 2026-12-21 run: 200, no capture) and proven able to fail by neuter T2-E.
- `refreshFx` and `FxRefreshResponseSchema` (symbol literal EUR, ISO through, positive integer points, source `ecb` or `frankfurter`). The real-seam arms drive the REAL wrapper through the REAL `resilientFetch` with only `fetch` mocked: exactly one core call on budget key `fx-refresh` to `/api/fx-refresh`; five malformed 200 bodies are refused; a 200 with `symbol: "BTC"` makes the route answer 502 and capture.
- Seam rows: `SeamBudgetKey` `fx-refresh`, `SEAM_BUDGETS["fx-refresh"]` (`timeoutMs: 100_000` first key, comment sized from the service chain, `dependencies: []`, `retries: SEAM_RETRIES`), `SEAM_ROUTE_BUDGETS` for the route (120 s ceiling, 100 000 + 12 750 = 112 750 ms), the NO verdict in `RETRY_AUDIT_NO_ANALYTICS` and the `vercel.json` cron `20 0 * * *`.
- Rosters moved in the same commit, each by what its own failure reported (not the plan's estimates): retry registry (12 analytics wrappers, NO verdicts 7 to 8, evidence strings 15 to 16, key list sorted position after `encrypt-key`), constants pin (key set 16 to 17 with timeout, dependency and retry maps), wiring (B-17, 16 to 17 bindings, bound keys 16 to 17), route budgets (16 to 17 routes), log coverage (20 to 21 seam files), limiter posture (16 to 17 limiter routes, adminActionLimiter), limiter ordering (`NO_INPUT`), cron inventory (nine to ten; `MAX_CRONS_ALLOWED` untouched and exactly reached).
- The two plan 290-01 reachability statements are now true of this commit: `FX_REFRESH_FAILED`'s reason in `VENUE_WIRE_CODES_WITHOUT_VERDICT` names `refreshFx` and `src/app/api/cron/refresh-fx/route.ts` (one catch arm, never reads `seamCode`, static 502) and the `EXPECTED_EMITTED_CODES` member comment names the cron route.
- `test_fx_refresh_seam_margin.py`: reads the `fx-refresh` row's first key by regex, requires `0 < deadline_ms <= budget_ms - 10_000`, and a second arm requires exactly one row.

## Baselines

| Gate | Before (untouched tree, HEAD `e4eff92f1`, Step 0) | After |
|---|---|---|
| Task 1 quick run (the verify command with `src/app/api/cron/refresh-benchmark` standing in for the not-yet-existing refresh-fx path) | `Test Files  11 passed (11)`, `Tests  805 passed (805)` | Task 1 verify, 11 files incl. refresh-fx: `Test Files  11 passed (11)`, `Tests  798 passed (798)` (at the Task 1 commit; the BTC route's own tests are not in this later list) |
| BROAD BASELINE (`npx vitest run src/lib/seam src/lib/resilient-fetch src/lib/analytics-client src/lib/wizardErrors src/lib/api src/app/api/cron src/__tests__`) | `Test Files  259 passed \| 18 skipped (277)`, `Tests  7652 passed \| 273 skipped (7925)`; failing tests: none | second run: `Test Files  1 failed \| 259 passed \| 18 skipped (278)`, `Tests  1 failed \| 7691 passed \| 273 skipped (7965)` (see below) |
| `npx vitest run src/app/api/cron/refresh-fx src/app/api/cron/refresh-benchmark` | n/a | `Test Files  2 passed (2)`, `Tests  56 passed (56)` |
| `cd analytics-service && python3 -m pytest tests/test_fx_refresh_seam_margin.py tests/test_fx_refresh.py tests/test_benchmark_refresh.py -q -p no:cacheprovider` | n/a | `48 passed, 16 warnings in 7.55s` |
| `npx tsc --noEmit` | n/a | exit 0, empty output (run after Task 1 and after Task 2) |
| `npx eslint --no-cache` over the new and edited source files and `src/app/api/cron/refresh-fx` | n/a | exit 0 |

**The one broad-run failure is environmental, not this plan's.** The failing test was `src/__tests__/drift-check-scripts.test.ts > IN-04 ... MEASURED: a failing VAC-08 run leaves no new mktemp directory behind` (`expected [ 'tmp.GVPYL1nXtA' ] to deeply equal []`). It counts new `tmp.*` directories in the machine's shared temp directory, and two sibling executors were running the same suites at the same time. Re-run alone: `npx vitest run src/__tests__/drift-check-scripts.test.ts -t "leaves no new mktemp directory"` gave `Tests  1 passed | 1001 skipped (1002)`. The test-file count rose 277 to 278 (the new refresh-fx test file); passed tests rose 7652 to 7691.

**A first broad run crashed on `No space left on device`** (the disk was at 100 percent with 243 MB free, three executors each running the suites that create full checkouts; it recovered to 2.3 GB on its own). That run's output is not used for any claim here; the second run above is.

`npm ci` was skipped on purpose (node_modules is a symlink to the phase worktree's installed copy, lockfile identical, per the dispatch). Dependency gate `git diff --quiet "$(git merge-base HEAD origin/main)" -- package.json package-lock.json` exits 0.

## Task Commits

1. **Task 1 (tracer): the nightly cron reaches the service through the seam, every roster names it** - `3449224ab` (feat)
2. **Task 2: failed FX refresh pages as FX, weekend-old fixing does not, deadline margin pinned** - `b7576712e` (test)

Task 2 needed no production-code change (Task 1's route was written to the Task 2 contract, so every Task 2 arm passed at its first run). Each arm was therefore proven able to fail by the nine neuters below, as the plan allows.

## PROOF-01 records

Method for every record: byte backup of the file under `/private/tmp/claude-501/s/552213121432/scratchpad/proof-290-03/backups/`, one literal edit, the command, the first RED lines, `cp` of the backup back, `cmp` (silent means byte-identical), the command again. No neuter is in any commit (`git status` clean after each batch; the cron.py neuter T2-A was restored byte-identically and the Step 0 gate `git diff --quiet e4eff92f1 HEAD -- analytics-service/routers/cron.py analytics-service/services/fx_rates.py` exits 0). Verbatim helper output follows. The `RED line:` rows list the first failing tests the helper saw; `first assertion` is the first assertion or error line in the RED run.

### Task 1 (T1-A to T1-D)

```
=== T1-A ===
file: vercel.json
edit: ',\n    { "path": "/api/cron/refresh-fx", "schedule": "20 0 * * *" }' -> ''
command: npx vitest run src/__tests__/vercel-cron-limits.test.ts
RED rc=1
RED line: × schedules every cron route handler that exists on disk 3ms
RED line: FAIL  |node| src/__tests__/vercel-cron-limits.test.ts > vercel.json crons cover every production cron handler (H-1155) > schedules every cron route handler that exists on disk
  first assertion: AssertionError: expected [ '/api/cron/refresh-fx' ] to deeply equal []
RED summary: ❯ |node| src/__tests__/vercel-cron-limits.test.ts (25 tests | 1 failed) 10ms
RED summary: Test Files  1 failed (1)
RED summary: Tests  1 failed | 24 passed (25)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  1 passed (1)
GREEN summary: Tests  25 passed (25)

=== T1-B ===
file: src/lib/resilient-fetch.ts
edit: '"fx-refresh": {\n    timeoutMs: 100_000,' -> '"fx-refresh": {\n    timeoutMs: 120_000,'
command: npx vitest run src/lib/seam-budgets.invariant.test.ts
RED rc=1
RED line: × src/app/api/cron/refresh-fx/route.ts — closed state: request budget + store round trips < maxDuration x 1000 2ms
RED line: × src/app/api/cron/refresh-fx/route.ts — failing state: request budget + store round trips < maxDuration x 1000 0ms
RED line: FAIL  |jsdom| src/lib/seam-budgets.invariant.test.ts > SEAM-02 — seam budget invariant (SC-4) > SC-4b — summed budget PLUS store round trips fits inside the on-disk ceiling > src/app/api/cron/refresh-fx/route.ts — closed state: re
RED line: FAIL  |jsdom| src/lib/seam-budgets.invariant.test.ts > SEAM-02 — seam budget invariant (SC-4) > SC-4b — summed budget PLUS store round trips fits inside the on-disk ceiling > src/app/api/cron/refresh-fx/route.ts — failing state: r
  first assertion: AssertionError: "src/app/api/cron/refresh-fx/route.ts" can spend 124250ms in the closed state on its worst branch [(single path)] (request: 120000ms = fx-refreshx1@120000msx(1+0)+0x1x500ms backoff; store: 4250ms = 1 command(s)/attempt x 4250ms x 1 seam call(s), charged per leg at (1+retries)) agains
RED summary: ❯ |jsdom| src/lib/seam-budgets.invariant.test.ts (92 tests | 2 failed) 66ms
RED summary: Test Files  1 failed (1)
RED summary: Tests  2 failed | 90 passed (92)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  1 passed (1)
GREEN summary: Tests  92 passed (92)

=== T1-C ===
file: src/lib/analytics-client.ts
edit: '{ budgetKey: "fx-refresh", tenantId: "cron-refresh-fx" }' -> '{ budgetKey: "benchmark-refresh", tenantId: "cron-refresh-fx" }'
command: npx vitest run src/app/api/cron/refresh-fx src/lib/resilient-fetch.wiring.test.ts
RED rc=1
RED line: × issues exactly one core call on the fx-refresh budget to /api/fx-refresh 5ms
RED line: × B-17 refreshFx binds the fx-refresh budget to /api/fx-refresh 4ms
RED line: × every discovered binding is classified in the roster (an 18th binding FAILS) 1ms
RED line: × the roster covers exactly the 17 budget keys (no orphan key, no unbound key) 0ms
RED line: FAIL  |jsdom| src/lib/resilient-fetch.wiring.test.ts > SC-1c — both seam clients invoke the ONE resilience core > SC6 / SEAMCORE-08 — every budget key pinned to a hand-typed literal > B-17 refreshFx binds the fx-refresh budget to 
RED line: FAIL  |jsdom| src/lib/resilient-fetch.wiring.test.ts > SC6 / SEAMCORE-08 — the budget-key binding class stays closed > every discovered binding is classified in the roster (an 18th binding FAILS)
RED line: FAIL  |jsdom| src/lib/resilient-fetch.wiring.test.ts > SC6 / SEAMCORE-08 — the budget-key binding class stays closed > the roster covers exactly the 17 budget keys (no orphan key, no unbound key)
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > refreshFx — through the REAL seam core, transport mocked > issues exactly one core call on the fx-refresh budget to /api/fx-refresh
  first assertion: AssertionError: refreshFx() now crosses the seam on the "benchmark-refresh" budget, not "fx-refresh". A wrapper on the wrong row inherits the wrong deadline — silently, because every other test still passes. Retuning is legitimate; make the change HERE in the same commit.: expected 'benchmark-refres
RED summary: ❯ |jsdom| src/app/api/cron/refresh-fx/route.test.ts (9 tests | 1 failed) 18ms
RED summary: ❯ |jsdom| src/lib/resilient-fetch.wiring.test.ts (27 tests | 3 failed) 80ms
RED summary: Test Files  2 failed (2)
RED summary: Tests  4 failed | 32 passed (36)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 4 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  2 passed (2)
GREEN summary: Tests  36 passed (36)

=== T1-D ===
file: src/lib/analytics-schemas.ts
edit: 'symbol: z.literal("EUR"),' -> 'symbol: z.string(),'
command: npx vitest run src/app/api/cron/refresh-fx
RED rc=1
RED line: × refuses a 200 carrying a symbol other than EUR (the contract parse bites) 4ms
RED line: × answers 502 from the ROUTE, and captures, when the service's 200 carries symbol BTC 1ms
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > refreshFx — through the REAL seam core, transport mocked > refuses a 200 carrying a symbol other than EUR (the contract parse bites)
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > refreshFx — through the REAL seam core, transport mocked > answers 502 from the ROUTE, and captures, when the service's 200 carries symbol BTC
  first assertion: AssertionError: promise resolved "{ symbol: 'BTC', …(3) }" instead of rejecting
RED summary: ❯ |jsdom| src/app/api/cron/refresh-fx/route.test.ts (9 tests | 2 failed) 18ms
RED summary: Test Files  1 failed (1)
RED summary: Tests  2 failed | 7 passed (9)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  1 passed (1)
GREEN summary: Tests  9 passed (9)
```

### Task 2 (T2-A to T2-I, plus T2-G2)

T2-G removes only `|| !safeCompare(auth, expected)`. Its RED set is two arms, not three: the "CRON_SECRET unset" arm stays green because the separate `!process.env.CRON_SECRET` clause still refuses it (a deliberate belt on the same gate). T2-G2 neuters the whole gate (`if (false)`) and shows all three 401 arms RED, so the third arm is proven able to fail too. The plan's "three 401 arms" expectation holds for T2-G2, not for T2-G alone.

```
=== T2-A ===
file: analytics-service/routers/cron.py
edit: '_FX_REFRESH_DEADLINE_S = 85.0' -> '_FX_REFRESH_DEADLINE_S = 95.0'
command: python3 -m pytest tests/test_fx_refresh_seam_margin.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh_seam_margin.py::test_fx_refresh_deadline_sits_at_least_ten_seconds_below_the_seam_budget
  first assertion: E       AssertionError: (95000.0, 100000)
RED summary: 1 failed, 1 passed in 6.37s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 2 passed in 6.74s

=== T2-B ===
file: src/app/api/cron/refresh-fx/route.ts
edit: '  const rl = await checkLimit(adminActionLimiter, "fx-refresh:cron");\n  if (!rl.success) {\n    // The chokepoint decides 429 (throttled) vs 503 (limiter unavailable);\n    // both are non-2xx, so Vercel Cron alarms on either. A 503 means the day\'s\n    // refresh was SKIPPED because the limiter could not be consulted, so it\n    // also goes to Sentry, awaited like the failure arm below. A 429 is the\n    // limiter working and is not captured. Once a day, so no throttle is\n    // needed.\n    if (isRateLimitMisconfigured(rl)) {\n      console.error(\n        "[api/cron/refresh-fx] limiter unavailable; refresh skipped",\n      );\n      await captureToSentry(\n        new Error("refresh-fx: limiter unavailable, refresh skipped"),\n        {\n          tags: { route: "cron.refresh-fx", stage: "limiter" },\n          level: "error",\n        },\n      );\n    }\n    return rateLimitDenyJson(rl, { headers: NO_STORE_HEADERS });\n  }\n' -> ''
command: npx vitest run src/app/api/cron/refresh-fx src/lib/seam-ratelimit-posture.invariant.test.ts
RED rc=1
RED line: × the derived limiter population matches the hand-typed roster (a new seam route fails BY NAME) 4ms
RED line: × [163 SEC-04] every arm consumes the limiter it was PINNED to (a swap fails BY NAME) 1ms
RED line: × the no-limiter set EQUALS the quarantine (a repair must shrink it in the same commit) 1ms
RED line: × answers 200 with the through-date and point count when the service stored the fixings, under the fx-refresh:cron limiter identifier (tracer) 6ms
RED line: × answers 429 through rateLimitDenyJson when the limiter denies, and never calls the service 2ms
RED line: × answers 503 (never 429, never 200) when the limiter is misconfigured, never calls the service, and captures once at stage limiter 1ms
RED line: × consumes adminActionLimiter under exactly the one fixed cron identifier 0ms
RED line: × answers 200 with the through-date and point count when the service stored the fixings, under the fx-refresh:cron limiter identifier (tracer) 0ms
  first assertion: [api/cron/refresh-fx] refresh failed: TypeError: Cannot read properties of undefined (reading 'through')
RED summary: ❯ |node| src/lib/seam-ratelimit-posture.invariant.test.ts (26 tests | 3 failed) 53ms
RED summary: ❯ |jsdom| src/app/api/cron/refresh-fx/route.test.ts (29 tests | 8 failed) 25ms
RED summary: Test Files  2 failed (2)
RED summary: Tests  11 failed | 44 passed (55)
RED summary: ⎯⎯⎯⎯⎯⎯ Failed Tests 11 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  2 passed (2)
GREEN summary: Tests  55 passed (55)

=== T2-C ===
file: src/app/api/cron/refresh-fx/route.ts
edit: '    await captureToSentry(err, {\n      tags: { route: "cron.refresh-fx", stage: "refresh" },\n      level: "error",\n    });\n' -> ''
command: npx vitest run src/app/api/cron/refresh-fx
RED rc=1
RED line: × captures the failure to Sentry exactly once, with the caught error and the FX route tag, never the BTC tag 25ms
RED line: × captures the failure to Sentry exactly once, with the caught error and the FX route tag, never the BTC tag 4ms
RED line: × answers 502 from the ROUTE, and captures, when the service's 200 carries symbol BTC 2ms
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > GET /api/cron/refresh-fx > captures the failure to Sentry exactly once, with the caught error and the FX route tag, never the BTC tag
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > POST /api/cron/refresh-fx > captures the failure to Sentry exactly once, with the caught error and the FX route tag, never the BTC tag
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > refreshFx — through the REAL seam core, transport mocked > answers 502 from the ROUTE, and captures, when the service's 200 carries symbol BTC
  first assertion: AssertionError: expected [] to have a length of 1 but got +0
RED summary: ❯ |jsdom| src/app/api/cron/refresh-fx/route.test.ts (29 tests | 3 failed) 124ms
RED summary: Test Files  1 failed (1)
RED summary: Tests  3 failed | 26 passed (29)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  1 passed (1)
GREEN summary: Tests  29 passed (29)

=== T2-D ===
file: src/app/api/cron/refresh-fx/route.ts
edit: '      scrubSeamError(err),\n    );\n    await captureToSentry(err' -> '      err,\n    );\n    await captureToSentry(err'
command: npx vitest run src/app/api/cron/refresh-fx src/lib/seam-log-coverage.test.ts
RED rc=1
RED line: × answers 502 (never 200) when the service failed, and logs the error through the seam scrubber 9ms
RED line: × answers 502 (never 200) when the service failed, and logs the error through the seam scrubber 1ms
RED line: × src/app/api/cron/refresh-fx/route.ts scrubs every caught value it logs 5ms
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > GET /api/cron/refresh-fx > answers 502 (never 200) when the service failed, and logs the error through the seam scrubber
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > POST /api/cron/refresh-fx > answers 502 (never 200) when the service failed, and logs the error through the seam scrubber
RED line: FAIL  |node| src/lib/seam-log-coverage.test.ts > [SEAMCORE-06 / SC6] no seam log site passes a raw caught error > src/app/api/cron/refresh-fx/route.ts scrubs every caught value it logs
  first assertion: AssertionError: expected '[api/cron/refresh-fx] refresh failed:…' not to contain 'fx-refresh-service-key'
RED summary: ❯ |jsdom| src/app/api/cron/refresh-fx/route.test.ts (29 tests | 2 failed) 92ms
RED summary: ❯ |node| src/lib/seam-log-coverage.test.ts (85 tests | 1 failed) 658ms
RED summary: Test Files  2 failed (2)
RED summary: Tests  3 failed | 111 passed (114)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  2 passed (2)
GREEN summary: Tests  114 passed (114)

=== T2-E ===
file: src/app/api/cron/refresh-fx/route.ts
edit: '    const result = await refreshFx();\n' -> '    const result = await refreshFx();\n    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);\n    if (result.through < yesterday) {\n      throw new Error(`stale ${result.through}`);\n    }\n'
command: npx vitest run src/app/api/cron/refresh-fx
RED rc=1
RED line: × answers 200 with the through-date and point count when the service stored the fixings, under the fx-refresh:cron limiter identifier (tracer) 16ms
RED line: × answers 200 and does not page when the service's newest fixing is Friday, 3 days old (old_but_valid_through) 2ms
RED line: × answers 200 and does not page when the service's newest fixing is Thursday, 4 days old (the service's limit) (old_but_valid_through) 2ms
RED line: × answers 200 with the through-date and point count when the service stored the fixings, under the fx-refresh:cron limiter identifier (tracer) 2ms
RED line: × answers 200 and does not page when the service's newest fixing is Thursday, 4 days old (the service's limit) (old_but_valid_through) 1ms
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > GET /api/cron/refresh-fx > answers 200 with the through-date and point count when the service stored the fixings, under the fx-refresh:cron limiter identifier (tracer)
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > POST /api/cron/refresh-fx > answers 200 with the through-date and point count when the service stored the fixings, under the fx-refresh:cron limiter identifier (tracer)
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > GET /api/cron/refresh-fx > answers 200 and does not page when the service's newest fixing is Friday, 3 days old (old_but_valid_through)
  first assertion: [api/cron/refresh-fx] refresh failed: Error: stale 2026-04-02
RED summary: ❯ |jsdom| src/app/api/cron/refresh-fx/route.test.ts (29 tests | 6 failed) 75ms
RED summary: Test Files  1 failed (1)
RED summary: Tests  6 failed | 23 passed (29)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 6 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  1 passed (1)
GREEN summary: Tests  29 passed (29)

=== T2-F ===
file: src/app/api/cron/refresh-fx/route.ts
edit: '{ status: 502, headers: NO_STORE_HEADERS }' -> '{ status: 200, headers: NO_STORE_HEADERS }'
command: npx vitest run src/app/api/cron/refresh-fx
RED rc=1
RED line: × answers 502 (never 200) when the service failed, and logs the error through the seam scrubber 7ms
RED line: × captures the failure to Sentry exactly once, with the caught error and the FX route tag, never the BTC tag 3ms
RED line: × answers 502 (never 200) when the service failed, and logs the error through the seam scrubber 2ms
RED line: × captures the failure to Sentry exactly once, with the caught error and the FX route tag, never the BTC tag 1ms
RED line: × answers 502 from the ROUTE, and captures, when the service's 200 carries symbol BTC 4ms
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > GET /api/cron/refresh-fx > answers 502 (never 200) when the service failed, and logs the error through the seam scrubber
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > POST /api/cron/refresh-fx > answers 502 (never 200) when the service failed, and logs the error through the seam scrubber
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > GET /api/cron/refresh-fx > captures the failure to Sentry exactly once, with the caught error and the FX route tag, never the BTC tag
  first assertion: AssertionError: expected 200 to be 502 // Object.is equality
RED summary: ❯ |jsdom| src/app/api/cron/refresh-fx/route.test.ts (29 tests | 5 failed) 94ms
RED summary: Test Files  1 failed (1)
RED summary: Tests  5 failed | 24 passed (29)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 5 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  1 passed (1)
GREEN summary: Tests  29 passed (29)

=== T2-G ===
file: src/app/api/cron/refresh-fx/route.ts
edit: ' || !safeCompare(auth, expected)' -> ''
command: npx vitest run src/app/api/cron/refresh-fx
RED rc=1
RED line: × refuses 401 without an Authorization header and never calls the service or the limiter 5ms
RED line: × refuses 401 on a wrong Bearer and never consults the limiter 1ms
RED line: × refuses 401 without an Authorization header and never calls the service or the limiter 1ms
RED line: × refuses 401 on a wrong Bearer and never consults the limiter 0ms
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > GET /api/cron/refresh-fx > refuses 401 without an Authorization header and never calls the service or the limiter
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > POST /api/cron/refresh-fx > refuses 401 without an Authorization header and never calls the service or the limiter
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > GET /api/cron/refresh-fx > refuses 401 on a wrong Bearer and never consults the limiter
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > POST /api/cron/refresh-fx > refuses 401 on a wrong Bearer and never consults the limiter
  first assertion: [api/cron/refresh-fx] refresh failed: TypeError: Cannot read properties of undefined (reading 'through')
RED summary: ❯ |jsdom| src/app/api/cron/refresh-fx/route.test.ts (29 tests | 4 failed) 33ms
RED summary: Test Files  1 failed (1)
RED summary: Tests  4 failed | 25 passed (29)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 4 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  1 passed (1)
GREEN summary: Tests  29 passed (29)

=== T2-G2 ===
file: src/app/api/cron/refresh-fx/route.ts
edit: 'if (!process.env.CRON_SECRET || !safeCompare(auth, expected)) {' -> 'if (false) {'
command: npx vitest run src/app/api/cron/refresh-fx
RED rc=1
RED line: × refuses 401 without an Authorization header and never calls the service or the limiter 4ms
RED line: × refuses 401 on a wrong Bearer and never consults the limiter 1ms
RED line: × refuses 401 when CRON_SECRET is unset, so the route is never open 1ms
RED line: × refuses 401 without an Authorization header and never calls the service or the limiter 1ms
RED line: × refuses 401 on a wrong Bearer and never consults the limiter 0ms
RED line: × refuses 401 when CRON_SECRET is unset, so the route is never open 0ms
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > GET /api/cron/refresh-fx > refuses 401 without an Authorization header and never calls the service or the limiter
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > POST /api/cron/refresh-fx > refuses 401 without an Authorization header and never calls the service or the limiter
  first assertion: [api/cron/refresh-fx] refresh failed: TypeError: Cannot read properties of undefined (reading 'through')
RED summary: ❯ |jsdom| src/app/api/cron/refresh-fx/route.test.ts (29 tests | 6 failed) 28ms
RED summary: Test Files  1 failed (1)
RED summary: Tests  6 failed | 23 passed (29)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 6 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  1 passed (1)
GREEN summary: Tests  29 passed (29)

=== T2-H ===
file: src/app/api/cron/refresh-fx/route.ts
edit: '      await captureToSentry(\n        new Error("refresh-fx: limiter unavailable, refresh skipped"),\n        {\n          tags: { route: "cron.refresh-fx", stage: "limiter" },\n          level: "error",\n        },\n      );\n' -> ''
command: npx vitest run src/app/api/cron/refresh-fx
RED rc=1
RED line: × answers 503 (never 429, never 200) when the limiter is misconfigured, never calls the service, and captures once at stage limiter 3ms
RED line: × answers 503 (never 429, never 200) when the limiter is misconfigured, never calls the service, and captures once at stage limiter 0ms
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > GET /api/cron/refresh-fx > answers 503 (never 429, never 200) when the limiter is misconfigured, never calls the service, and captures once at stage limiter
RED line: FAIL  |jsdom| src/app/api/cron/refresh-fx/route.test.ts > POST /api/cron/refresh-fx > answers 503 (never 429, never 200) when the limiter is misconfigured, never calls the service, and captures once at stage limiter
  first assertion: AssertionError: expected [] to have a length of 1 but got +0
RED summary: ❯ |jsdom| src/app/api/cron/refresh-fx/route.test.ts (29 tests | 2 failed) 25ms
RED summary: Test Files  1 failed (1)
RED summary: Tests  2 failed | 27 passed (29)
RED summary: ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: Test Files  1 passed (1)
GREEN summary: Tests  29 passed (29)

=== T2-I ===
file: src/lib/resilient-fetch.ts
edit: '  "fx-refresh": {\n    timeoutMs: 100_000,' -> '  "fx-refresh": {\n    timeoutMs: 100_000, dependencies: [], retries: SEAM_RETRIES, notes: "dup" },\n  "fx-refresh": {\n    timeoutMs: 100_000,'
command: python3 -m pytest tests/test_fx_refresh_seam_margin.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh_seam_margin.py::test_fx_refresh_deadline_sits_at_least_ten_seconds_below_the_seam_budget
RED line: FAILED tests/test_fx_refresh_seam_margin.py::test_exactly_one_fx_refresh_budget_row_is_declared
  first assertion: E       AssertionError: SEAM_BUDGETS["fx-refresh"] must be read from exactly one row with timeoutMs as its first key; found 2
RED summary: 2 failed in 6.69s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 2 passed in 6.87s
```

## Decisions Made

- No freshness comparison in the route; the service owns the 4-day rule (plan 290-01 alarm b). Pinned by two `old_but_valid_through` arms, proven by T2-E.
- `timeoutMs` is the first key of the `fx-refresh` row and the explanatory comment follows it, because the margin pin's regex is `"fx-refresh":\s*\{\s*timeoutMs:\s*([\d_]+)`; a comment between the brace and the key would make the first margin arm fail loudly (it requires exactly one match), not pass silently.
- The route's success log carries the through date, the point count and the source name only (no rate, no error value).

## Deviations from Plan

### Auto-fixed Issues

None. No bug, missing critical functionality or blocker was found in the plan's own scope.

### Notes that are not Rule 1 to 4 deviations

- **Task 2 RED-first.** The plan asked to record which Task 2 arms went RED before any code. None did: the route and the Python constant already existed from Task 1 and plan 290-01, so every new arm passed at once. The nine neuters are the proof each can fail.
- **T2-G needed a second record** (T2-G2), explained above.
- **Docblock and title prose moved with the counts** in files already in `files_modified`: `seam-retry-registry.ts` ("Exactly EIGHT", "all twelve analytics wrappers"), `seam-retry-registry.test.ts` (title "twelve wrappers", "8 of the 14", "scans 16 non-empty evidence strings"), `seam-constants.pin.test.ts` (titles and messages "17 pinned budget keys", "8 refusals", "12-wrapper"), `seam-budgets.invariant.test.ts` and `seam-log-coverage.test.ts` ("17 routes").
- **Branch name.** The task commit protocol's allow-list expects `agent-*` branches; this per-plan worktree is on `wt/290-p03`, made by the phase orchestrator, which told me to commit normally. HEAD was never on a protected or default branch.
- **Pre-existing, left alone (out of scope):** `resilient-fetch.wiring.test.ts` line 99 still says "the fourteen bindings" in a historical docblock that was already stale before this plan.

## Known limits and gates not run

- The full vitest suite and the full Python suite (about 24k tests) were NOT run; they are CI's `frontend` and `python` jobs. This plan claims only the runs named in Baselines. Python: the 48-test group; no analytics-service source file changed in this plan (only `analytics-service/tests/test_fx_refresh_seam_margin.py` was added), so CI's mypy step (`services/ routers/ models/ main.py ...`, which excludes `tests/`) has nothing new to check; mypy was not run.
- Nothing was run against Supabase, Railway, Vercel, Sentry or the ECB or Frankfurter hosts (no network in tests, no PROD access, no migration). The cron entry has never fired.
- No test was skipped by this plan.
- Whether `vercel.json`'s tenth cron is accepted by the Vercel plan's cron limit is the existing `MAX_CRONS_ALLOWED = 10` ceiling, which this plan now reaches exactly; it was not checked against the Vercel dashboard.

## Operator notes

These are hand-offs for the main session. None is claimed as done.

1. **The alert that names FX.** In-repo, what names FX is the non-2xx Vercel Cron failure on `/api/cron/refresh-fx` plus the Sentry event tagged `route: cron.refresh-fx` (stage `refresh`, or stage `limiter` when the limiter was unavailable). Whether a Sentry alert rule or a Vercel cron-failure notification actually pages a human on it is external configuration the main session must check (RESEARCH assumption A1). The BTC tag `cron.refresh-benchmark` has no in-repo rule either.
2. **`MAX_CRONS_ALLOWED` is now exactly reached (10 of 10).** The next cron needs a reviewed bump of the constant in `src/__tests__/vercel-cron-limits.test.ts`.
3. **Deploy skew.** Vercel may ship this cron before Railway ships `POST /api/fx-refresh`, giving one false FX page near 00:20Z (404 from the service, then 502 here). Land the Railway deploy first, or accept the one page.
4. **First-run and backfill.** The first nightly run on an empty table fetches `today - 14 d` (plan 290-01) and is harmless before or after the backfill (insert-only); the backfill itself is plan 290-04's script and a PROD write for the main session.

## Threat Flags

None. The one new surface, `/api/cron/refresh-fx`, is the plan's own threat model (T-290-10 to T-290-14): Bearer gate first (three 401 arms, T2-G and T2-G2), fixed-identifier limiter (T2-B), scrubbed log and awaited capture (T2-C, T2-D), own tag and non-2xx on failure (T2-C, T2-F), no dependency on the shared breaker (budget row `dependencies: []`), and no package change (dependency gate exit 0).

## Self-Check: PASSED

- FOUND: `src/app/api/cron/refresh-fx/route.ts`, `src/app/api/cron/refresh-fx/route.test.ts`, `analytics-service/tests/test_fx_refresh_seam_margin.py`
- FOUND commits: `3449224ab`, `b7576712e` (both ancestors of HEAD)
- Acceptance greps all at or above their thresholds; BTC route diff gate exit 0; dependency gate exit 0; Step 0 gate (`routers/cron.py`, `services/fx_rates.py`) exit 0.
- `STATE.md`, `state.json` and `ROADMAP.md` untouched (the phase orchestrator owns them).
