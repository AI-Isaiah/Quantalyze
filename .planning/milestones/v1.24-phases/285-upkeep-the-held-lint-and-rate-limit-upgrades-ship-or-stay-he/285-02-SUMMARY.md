---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
plan: 02
subsystem: infra
tags: [upstash, ratelimit, redis, dependency-upgrade, wire-pin, proof-01]

requires:
  - phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
    provides: CONTEXT founder read of the real-Upstash probe and the package-legitimacy ruling (2026-12-07)
provides:
  - "@upstash/ratelimit 2.2.4 and @upstash/redis 1.41.1 locked, npm ci clean, no peer error"
  - "src/lib/upstash-ratelimit.pin.test.ts: wire-form pin for the host-gated key-locking flag, plus timeout / cacheBlock / reset behaviour pins, all against the real libraries"
  - "the redis lane run unchanged on 2.2.4 and recorded as NOT exercising the flag"
affects: [285-03 (re-read the 2.0.8-measured citations, remove the dependabot ignore, delete the TODOS entry), ship notes for PR-B]

actuals:
  tokens: 3500
  tasks: 3
  commits: 2

tech-stack:
  added: ["@upstash/ratelimit 2.2.4 (was 2.0.8)", "@upstash/redis 1.41.1 (was 1.39.0 resolved)"]
  patterns:
    - "real-library pin over a stubbed global fetch, with an unconditional afterEach cleanup that first drains deliberately late answers"
    - "PROOF-01 on a dependency: neuter the installed dist file one line at a time, restore from a byte backup, cmp"

key-files:
  created: [src/lib/upstash-ratelimit.pin.test.ts]
  modified: [package.json, package-lock.json]

key-decisions:
  - "Task 1's blocking-human legitimacy checkpoint was answered by the founder's 2026-12-07 ruling; read-only evidence was still gathered and is recorded below"
  - "The lockfile carries ONLY the two @upstash entries and their root ranges. npm 11.11's unrelated re-flagging of 59 entries and removal of 14 optional-peer entries was not committed (see Deviations)"
  - "The pin test lives in src/ (main suite, default jsdom project); no node-env docblock was needed"

requirements-completed: [UPKP-03]

duration: ~75min
completed: 2026-12-09
status: complete
commits: 2
plan_head_before: 417a270bc006b45716d1f7d33258a15654a376ea
plan_head_after: 193a24c8221f046d509cda5f10d3106385110d43
---

# Phase 285 Plan 02: UPKP-03 part 1 (the bump and the pins) Summary

**@upstash/ratelimit 2.2.4 with its @upstash/redis 1.41.1 peer is locked, and a real-library pin proves the host-gated `allow-key-locking` wire form plus the timeout, cacheBlock and reset answers the limiter code relies on; the redis lane is green on 2.2.4 and recorded as not exercising the flag.**

## Performance

- **Duration:** about 75 minutes, of which about 2 minutes of lane run time and one registry-timeout retry
- **Commits:** 2 task commits (`3830e91ad`, `193a24c82`), measured from the plan commit ledger
- **Files:** 3 (2 modified, 1 created)
- **Docs-only follow-up:** this SUMMARY commit

UPKP-03 ship reading (orchestrator decision 1): SHIP branch. The closing evidence is (a) the founder's real-Upstash read with its caveat, (b) the pin test, (c) the lane green on 2.2.4 recorded as NOT exercising the flag. Neither a skip nor a relaxation of the lane occurred.

## Task 1: package legitimacy gate (answered by founder ruling)

The checkpoint is `gate="blocking-human"`. It was already answered: the founder approved `@upstash/ratelimit@2.2.4`, `@upstash/redis@1.41.1` and `eslint-config-next@16.5.0` on 2026-12-07 via AskUserQuestion ("Approve all three (Recommended)"), recorded in CONTEXT under "Package-legitimacy ruling". Exactly those versions were installed; no other version was touched.

**Precondition for "no install before approval":** before any install, `node -p` on the installed packages printed `v2.0.8 1.39.0` (the pre-bump versions).

Read-only evidence, gathered before the install (no install and no package script executed; `npm pack` ran in a fresh empty scratch directory and each tarball was extracted to its own empty subdirectory):

```
$ npm view @upstash/ratelimit@2.2.4 name version repository.url maintainers time.2.2.4 scripts dependencies peerDependencies
name = '@upstash/ratelimit'
version = '2.2.4'
repository.url = 'git+https://github.com/upstash/ratelimit-js.git'
maintainers: mdogan, buggyhunter, cahidarda, fahreddin.ozcan, upstashnpm, joshtc, burak-ups, shannonr   (usernames only, addresses omitted)
scripts = { fmt, lint, test: 'bun test src --coverage', build: 'tsup', prepack: 'giget gh:upstash/docs/redis/sdks/ratelimit-ts docs --force-clean 1>&2' }
dependencies = { '@upstash/core-analytics': '^0.0.10' }
peerDependencies = { '@upstash/redis': '^1.41.1' }

$ npm view @upstash/redis@1.41.1 name version repository.url maintainers time.1.41.1 scripts dependencies
name = '@upstash/redis'
version = '1.41.1'
repository.url = 'git+ssh://git@github.com/upstash/redis-js.git'
maintainers: the same eight accounts
scripts = { test, build, 'check-exports', prepack: 'giget gh:upstash/docs/redis/sdks/ts docs --force-clean 1>&2' }
dependencies = { uncrypto: '^0.1.3' }
```

The `time.*` keys do not print through `npm view` on this npm, so they were read from `npm view <pkg> time --json`:

```
@upstash/ratelimit   2.0.8 "2026-01-12T13:30:54.186Z"   2.2.4 "2026-11-30T15:13:50.653Z"
@upstash/redis       1.39.0 "2026-09-21T08:01:15.152Z"  1.41.1 "2026-11-24T09:01:51.139Z"
```

The dates match the plan (2026-11-30 and 2026-11-24).

Extracted `package/package.json` scripts keys: ratelimit `build, test, fmt, lint, prepack`; redis `build, test, check-exports, prepack`. A grep for `preinstall`, `install` or `postinstall` keys returned 0 in each. (`prepack` runs only on pack and publish, never on a consumer install.)

The two lines in the extracted ratelimit `package/dist/index.js`:

```
517:var KEY_LOCKING_SHEBANG = "#!lua flags=allow-key-locking";
605:var UPSTASH_HOST_SUFFIXES = [".upstash.io", ".kv.vercel-storage.com"];
```

## A2 probe findings (RESEARCH Assumption A2, probed on the 2.0.8 install before writing assertions)

A throwaway probe in the session scratchpad (not in the repo) drove a real `Redis` built with explicit `url` and `token` (never `fromEnv`) under a real `Ratelimit`, over a stubbed global `fetch`. Findings that changed the test shape from RESEARCH's sketch:

- **`Ratelimit` uses the client's auto-pipeline.** The first probe, written as one-command-per-request, crashed inside the client (`res.map is not a function`). The real wire form is: one POST to `<base>/pipeline`, header `authorization: Bearer <token>`, a JSON body that is an ARRAY of command arrays, and an answer that is an ARRAY of `{ result }` or `{ error }` items at HTTP 200.
- **Command names go out lower-case** (`evalsha`, `eval`). The pin compares case-insensitively against hand-typed lower-case literals.
- **A NOSCRIPT answer** is an item `{ "error": "NOSCRIPT No matching script. Please use EVAL." }` inside a 200 pipeline answer. The client throws an error whose string form is `Command failed: NOSCRIPT ...`, which satisfies the helper's `` `${error}`.includes("NOSCRIPT") `` test. (A non-2xx status with a `{error}` body is a different path, `UpstashError`, and is not what the limiter uses.)
- **Sliding-window result shape:** the script answer is `[remainingTokens, effectiveLimit]`; `[4, 5]` yields `{ success: true, limit: 5, remaining: 4 }` and `[-1, 5]` yields a denial.
- **On the pre-fix 2.0.8 install** every host, localhost included, sent EVALSHA then a plain EVAL with no flag. There is no host gate in 2.0.8, so the localhost arm also goes RED there.

The client DOES surface a NOSCRIPT error through a stubbed fetch, so RESEARCH's test shape holds with the pipeline correction above.

## Resolved versions and the lockfile change

- `npm ci --no-audit --no-fund` exit 0, `added 1002 packages`, no peer-dependency error.
- `npm ls @upstash/ratelimit @upstash/redis`: `@upstash/ratelimit@2.2.4` (with `@upstash/core-analytics@0.0.10`), `@upstash/redis@1.41.1` deduped under both.
- `node -p` on the installed packages prints `2.2.4` and `1.41.1`.
- `package.json` diff, checked from `git show --format= 3830e91ad -- package.json` (exit 0): the only changed lines are `"@upstash/ratelimit": "^2.0.8"` to `"^2.2.4"` and `"@upstash/redis": "^1.38.0"` to `"^1.41.1"`. Filtering the changed lines for anything without `@upstash/` prints nothing.
- **Lockfile packages whose resolved version changed (committed): exactly three entries.** `node_modules/@upstash/ratelimit` 2.0.8 to 2.2.4, `node_modules/@upstash/redis` 1.39.0 to 1.41.1, and the root `packages[""]` dependency ranges for both. Committed diff: 11 insertions, 11 deletions. No package outside `@upstash/*` changed version, was added, or was removed.
- `@upstash/ratelimit` 2.2.4's peer is `@upstash/redis ^1.41.1`; the resolved 1.41.1 satisfies it.
- **Lockfile root `version`:** the lockfile's root `version` (`0.133.137.4`) differs from `package.json`'s (`0.133.141.1`) at HEAD already; a raw `npm install` re-syncs it. That re-sync is npm's doing, not a version bump, and was NOT committed (see Deviations). `VERSION`, `CHANGELOG.md` and the `version` field of `package.json` are untouched.

**EBADENGINE lines (25 in the `npm ci` log), attributed per RESEARCH Pitfall 6:** the local Node is v25.8.1, and the packages that complained are the already-locked `@asamuzakjp/css-color@7.1.7`, `@asamuzakjp/dom-selector@10.0.4`, `jsdom@30.1.3`, `vitest@5.0.5` and `w3c-xmlserializer@6.0.0`. None is an `@upstash` package; it is the local Node version against already-locked test tooling.

## PROOF-01 transcripts (verbatim)

Every neuter below was applied to a copy-backed-up file, run, then restored with `cp` from a byte backup (`<session-scratchpad>/p285-02/ratelimit-index.js.orig`) and checked with `cmp` (silent, exit 0), then re-run GREEN. The neuter script asserts the exact replacement count and refuses otherwise. At the end both `dist/index.js` and `dist/index.mjs` were compared with the pristine extracted tarball: `cmp` exit 0 for each.

### N1: the pin on the pre-fix 2.0.8 install (RED, arm named)

Command: `npx vitest run src/lib/upstash-ratelimit.pin.test.ts` (installed: `v2.0.8` / redis `1.39.0`)

```
 ❯ |jsdom| src/lib/upstash-ratelimit.pin.test.ts (3 tests | 3 failed) 9ms
     × [upstash host] sends EVALSHA, then EVAL carrying the key-locking flag on NOSCRIPT 6ms
     × [vercel-storage host] sends EVALSHA, then EVAL carrying the key-locking flag on NOSCRIPT 1ms
     × [localhost] sends plain EVAL with no flag and never sends EVALSHA 1ms
AssertionError: [upstash host] the NOSCRIPT fallback EVAL did not carry the key-locking flag: expected false to be true // Object.is equality
AssertionError: [vercel-storage host] the NOSCRIPT fallback EVAL did not carry the key-locking flag: expected false to be true // Object.is equality
AssertionError: [localhost] an EVALSHA was sent to a non-Upstash host: expected true to be false // Object.is equality
 Test Files  1 failed (1)
      Tests  3 failed (3)
```

First failing arm: `[upstash host] the NOSCRIPT fallback EVAL did not carry the key-locking flag`. The red state was not committed. After the bump: `Test Files  1 passed (1)`, `Tests  3 passed (3)`.

### Probe: vitest loads `dist/index.js`

A temporary `throw new Error("P285_PROBE_INDEX_JS")` was inserted before the shebang constant in the backed-up `dist/index.js`:

```
 FAIL  |jsdom| src/lib/upstash-ratelimit.pin.test.ts [ src/lib/upstash-ratelimit.pin.test.ts ]
Error: P285_PROBE_INDEX_JS
 Test Files  1 failed (1)
      Tests  no tests
```

Restored (`RESTORED cmp exit 0`) and `Tests  6 passed (6)`. The package's `main` is `dist/index.js`; `dist/index.mjs` also exists but is not what is loaded.

### N2: host suffix changed so `.upstash.io` no longer matches

Neuter: `[".upstash.io", ".kv.vercel-storage.com"]` to `[".upstash.invalid", ".kv.vercel-storage.com"]` (1 occurrence). Command: `npx vitest run src/lib/upstash-ratelimit.pin.test.ts`

```
     × [upstash host] sends EVALSHA, then EVAL carrying the key-locking flag on NOSCRIPT 9ms
AssertionError: [upstash host] the first request was not EVALSHA: expected 'eval' to be 'evalsha' // Object.is equality
 Test Files  1 failed (1)
      Tests  1 failed | 5 passed (6)
=== N2: restore ===
cmp exit: 0
 Test Files  1 passed (1)
      Tests  6 passed (6)
```

The vercel-storage arm stays green, so the second suffix is pinned independently.

### N3: one letter of the flag name changed

Neuter: `"#!lua flags=allow-key-locking"` to `"#!lua flags=allow-key-lockinx"` (1 occurrence).

```
     × [upstash host] sends EVALSHA, then EVAL carrying the key-locking flag on NOSCRIPT 13ms
     × [vercel-storage host] sends EVALSHA, then EVAL carrying the key-locking flag on NOSCRIPT 4ms
AssertionError: [upstash host] the NOSCRIPT fallback EVAL did not carry the key-locking flag: expected false to be true // Object.is equality
AssertionError: [vercel-storage host] the NOSCRIPT fallback EVAL did not carry the key-locking flag: expected false to be true // Object.is equality
 Test Files  1 failed (1)
      Tests  2 failed | 4 passed (6)
=== N3: restore ===
cmp exit: 0
 Test Files  1 passed (1)
      Tests  6 passed (6)
```

### N4: the timeout reason changed

Neuter: `reason: "timeout"` to `reason: "timedout"` (1 occurrence).

```
     × [timeout] a store slower than the limiter timeout answers the fail-open sentinel 253ms
AssertionError: [timeout] the limiter did not answer the hand-typed fail-open sentinel: expected { success: true, limit: +0, …(4) } to match object { success: true, limit: +0, …(3) }
 Test Files  1 failed (1)
      Tests  1 failed | 5 passed (6)
=== N4: restore ===
cmp exit: 0
 Test Files  1 passed (1)
      Tests  6 passed (6)
```

### N5: every cacheBlock reason changed

Neuter: `reason: "cacheBlock"` to `reason: "cacheBlocked"` (5 occurrences, one per algorithm).

```
     × [cacheBlock] a second call for an already-denied identifier is answered in memory 7ms
AssertionError: [cacheBlock] the second call was not answered from the in-memory block: expected 'cacheBlocked' to be 'cacheBlock' // Object.is equality
 Test Files  1 failed (1)
      Tests  1 failed | 5 passed (6)
=== N5: restore ===
cmp exit: 0
 Test Files  1 passed (1)
      Tests  6 passed (6)
```

### N6 (added beyond the plan, so the reset pin also carries a RED): wildcard changed

The plan listed N2 to N5 only; the reset arm backs the never-refund clause, so it was neutered too. Neuter: `[escapePattern(identifier), "*"].join(":")` to `[escapePattern(identifier), "0"].join(":")` (5 occurrences).

```
     × [reset] resetUsedTokens sends a wildcard pattern covering the identifier's whole window 8ms
AssertionError: [reset] the key argument was not the wildcard over the identifier's whole window: expected 'pin:reset-id:0' to be 'pin:reset-id:*' // Object.is equality
 Test Files  1 failed (1)
      Tests  1 failed | 5 passed (6)
=== N6: restore ===
cmp exit: 0
 Test Files  1 passed (1)
      Tests  6 passed (6)
```

## The redis lane on 2.2.4 (evidence (c))

Docker was running, so the lane ran locally, unchanged: no edit to `docker-compose.redis-test.yml`, the lane job in `.github/workflows/ci.yml`, or `tests/redis/**`. `git status --porcelain` over those paths prints nothing, and `git log 417a270bc..HEAD` over them lists 0 commits.

- `docker compose -f docker-compose.redis-test.yml up -d --wait`: the first attempt failed pulling the `serverless-redis-http` image (`net/http: timeout awaiting response headers` from the registry). After `down -v` the second attempt pulled and both services reported Healthy.
- `UPSTASH_REDIS_REST_URL=http://localhost:8079 UPSTASH_REDIS_REST_TOKEN=ci-seam-breaker-token npm run test:redis`:

```
 Test Files  1 passed (1)
      Tests  7 passed (7)
   Duration  122.84s (tests 100%)
```

- `docker compose -f docker-compose.redis-test.yml down -v` ran (containers and network removed), and `docker ps` listed no container afterwards; `docker ps -a` shows no redis image either.

The lane's client URL is http://localhost:8079, which fails 2.2.4's `.upstash.io` / `.kv.vercel-storage.com` host gate, so on 2.2.4 the lane sends plain EVAL with no shebang and never exercises `allow-key-locking`; the localhost arm of `src/lib/upstash-ratelimit.pin.test.ts` proves it.

The lane being green is therefore NOT evidence that Upstash accepts the flag. Because the lane ran locally here, the PR's `frontend-seam-redis` check is not a substitute for this run, but it still runs on the PR as normal; the ship should confirm it green, bound to the head SHA, as it does for every PR.

## Founder read (evidence (a)), with its caveat

On 2026-12-07 the founder ran these two read-only, keyless probes (CONTEXT `<specifics>`):

```
curl -s -X POST "$UPSTASH_REDIS_REST_URL" -H "Authorization: Bearer $UPSTASH_REDIS_REST_TOKEN" -d '["EVAL","#!lua flags=allow-key-locking\nreturn 1","0"]'
curl -s -X POST "$UPSTASH_REDIS_REST_URL" -H "Authorization: Bearer $UPSTASH_REDIS_REST_TOKEN" -d '["EVAL","return 1","0"]'
```

Outputs, relayed verbatim:

```
flagged:
{"result":1}
control:
{"result":1}
```

The service accepted `#!lua flags=allow-key-locking`. **Caveat, carried verbatim from CONTEXT:** the probes used `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` taken from the repo's local env file, not values read from the production environment. The host is a real `*.upstash.io` instance. A real Upstash instance (the local env's) accepts the flag; that it is PROD's exact instance is not independently confirmed.

## Task commits

1. **Task 1** (checkpoint, answered by the founder ruling): no commit.
2. **Task 2** (tracer): `3830e91ad` feat(285-02): adopt `@upstash/ratelimit` 2.2.4 and `@upstash/redis` 1.41.1, pin the host-gated key-locking wire form. RED on 2.0.8 first (N1), then GREEN after the bump.
3. **Task 3**: `193a24c82` test(285-02): pin the 2.2.4 timeout, cacheBlock and reset answers the limiter code relies on.

Verification at the final state: `npx vitest run src/lib/upstash-ratelimit.pin.test.ts src/lib/ratelimit.test.ts src/lib/resilient-fetch.test.ts` gives 3 files, 166 tests passed. The Task 2 suite (`ratelimit`, both `resilient-fetch` files, the failopen regression, the posture invariant, the portfolio-optimizer route, the four seam route tests, `check-banned-packages`, `critical-regressions`, the contracts registry) gave 13 files, 586 tests passed on 2.2.4. `seam-citations` (the guard that bans `file.ext:NN` coordinates) gives 47 passed. `npx tsc --noEmit` exit 0 with no `error TS`. `npx eslint --no-cache src/lib/upstash-ratelimit.pin.test.ts` exit 0.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Committed a surgical lockfile instead of the raw `npm install` output**
- **Found during:** Task 2, step 3 (the bump).
- **Issue:** The raw `npm install --no-audit --no-fund @upstash/ratelimit@2.2.4 @upstash/redis@1.41.1` rewrote far more than `@upstash/*`: `removed 14 packages` (puppeteer-core's optional-peer proxy-agent subtree, `quickjs-wasi`, `proxy-agent-negotiate`), 59 `dev` / `devOptional` / `optional` flag rewrites, and the root `version` sync. No other package changed version. The plan says to explain anything outside `@upstash/*` or stop.
- **Explanation, measured:** this churn is independent of the bump. In a fresh scratch directory, the UNMODIFIED HEAD `package.json` and lockfile, run through `npm install --package-lock-only --ignore-scripts` with npm 11.11.0, produced the identical result: 14 removed, 59 flag changes, 1 root-version change. The HEAD lockfile was written by a different npm than this machine's.
- **Fix:** built the committed lockfile as HEAD's lockfile plus ONLY the two root range lines and the two npm-generated `@upstash` entries (a script that first proved `JSON.stringify(…, null, 2) + "\n"` reproduces HEAD byte for byte). The committed lockfile diff is 11 insertions and 11 deletions. `npm ci` on it exits 0. The npm-generated lockfile is kept in the scratchpad for reference.
- **Consequence for the reader:** a future raw `npm install` will bring the unrelated 14-removal and 59-flag churn regardless of this bump; that is a separate lockfile-hygiene matter and was not mixed into this PR.
- **Files modified:** `package-lock.json`. **Commit:** `3830e91ad`.

**2. [Rule 2 - Missing critical functionality] Added a sixth neuter (N6) for the reset arm**
- **Found during:** Task 3, step 3.
- **Issue:** The plan's neuter list (N2 to N5) leaves the reset pin without a demonstrated RED, while that pin backs the never-refund clause (threat T-285-03).
- **Fix:** N6 on the wildcard pattern, RED and GREEN transcripts above. No code change.

**3. [Observation, not a code deviation] The test shape in RESEARCH was refined**
- The request is a pipeline (see "A2 probe findings"); the plan expected a per-command request. The pin asserts on the commands inside the pipeline body. The behaviours pinned are exactly the plan's.

### Finding handed to plan 285-03 (not a stop: no fail-open decision differs)

The 2.2.4 answers match the repo comments on every fail-open decision (the timeout sentinel and `cacheBlock`). One reset detail is narrower than the repo comments say: 2.2.4's wildcard is `<prefix>:<identifier>:*` (the whole window of that identifier), where the `src/lib/ratelimit.ts` never-refund clause and the `src/app/api/portfolio-optimizer/route.ts` note describe `<prefix>:<identifier>*`. The conclusion in both is unchanged (reset wipes the identifier's whole window, so it cannot refund one token). Plan 285-03 re-reads those 2.0.8-measured citations, including the out-of-repo `dist/index.mjs` line coordinates in the `breakerLimiter` docblock in `src/lib/resilient-fetch.ts`, which point at a file layout that is wrong for 2.2.4.

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None. The pin test adds no network endpoint, auth path or schema; its token and hosts are obviously fake and `fetch` is stubbed before each client is built.

## Ship notes (for the orchestrator's CHANGELOG entry, PR-B)

- UPKP-03 shipped on the SHIP branch: `@upstash/ratelimit` ^2.0.8 to ^2.2.4 (resolves 2.2.4), `@upstash/redis` ^1.38.0 to ^1.41.1 (resolves 1.41.1; moved for the new `^1.41.1` peer). The `^` ranges the repo uses are kept, and `--legacy-peer-deps` was not used.
- Caveat to carry: a real Upstash instance (the local env's) accepts the flag; that it is PROD's exact instance is not independently confirmed.
- The `frontend-seam-redis` lane is green on 2.2.4 (7 tests) WITHOUT exercising the flag: its client is `http://localhost:8079`, which fails 2.2.4's host gate, so it sends plain EVAL. The lane was neither skipped nor relaxed.
- The requirement's first branch ("the lane moves to a Redis that accepts the flag") was answered by a different mechanism, the pin test in `src/lib/upstash-ratelimit.pin.test.ts`, because 2.2.4 host-gates the flag: a real `Ratelimit` over a stubbed `fetch` proves an `*.upstash.io` or `*.kv.vercel-storage.com` client sends EVALSHA and then the flagged EVAL on NOSCRIPT, and a localhost client never sends the flag.
- The pin also pins the timeout sentinel, the in-memory `cacheBlock` denial and the reset wildcard against the real 2.2.4, because removing the dependabot ignore (plan 285-03) lets future minor bumps arrive on their own. Each pin was shown RED on a neutered library and GREEN after a byte restore (N1 to N6).
- The lockfile change is limited to the two `@upstash` entries; raw `npm install` with npm 11.11 also rewrites 59 unrelated flags and drops 14 optional-peer entries, a pre-existing lockfile-writer difference that was deliberately not committed here.
- Known limits recorded, not fixed: the host-gate boundary is not pinned (a hostname containing `upstash.io` without ending in `.upstash.io`, or a custom domain fronting Upstash, gets plain EVAL); PROD's `UPSTASH_REDIS_REST_URL` is assumed to be a `*.upstash.io` host, which the founder's read supports for the local env's instance only.
- PR must show `frontend-seam-redis` green bound to its head SHA like any other check; it is also the CI re-run of this plan's local lane result.

## Self-Check: PASSED

- `src/lib/upstash-ratelimit.pin.test.ts`: FOUND
- `package.json`, `package-lock.json`: FOUND, modified in `3830e91ad`
- commits `3830e91ad` and `193a24c82`: both ancestors of HEAD
- `docker ps`: no lane container
- `docker-compose.redis-test.yml`, `.github/workflows/ci.yml`, `tests/redis`: no diff, no commit by this plan
