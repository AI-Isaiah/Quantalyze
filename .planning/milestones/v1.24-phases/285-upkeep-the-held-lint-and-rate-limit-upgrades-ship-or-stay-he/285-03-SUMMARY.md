---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
plan: 03
subsystem: infra
tags: [upstash, ratelimit, redis, citations, dependabot, todos, proof-01]

requires:
  - phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
    provides: "plan 02: @upstash/ratelimit 2.2.4, @upstash/redis 1.41.1, src/lib/upstash-ratelimit.pin.test.ts"
provides:
  - "the 2.0.8-measured claims in the code re-read against installed 2.2.4 / 1.41.1 (table below), every citation naming 2.2.4"
  - "the false 'no decrement primitive' claim corrected in four comments (R4)"
  - ".github/dependabot.yml with no @upstash/ratelimit ignore; the pip rpyc ignore intact"
  - "TODOS.md without the key-locking entry"
affects: [ship notes for PR-B (CHANGELOG entry must name the closed entry and carry the caveat)]

actuals:
  tokens: 5200
  tasks: 3
  commits: 3

key-files:
  modified:
    - src/lib/resilient-fetch.ts
    - src/lib/resilient-fetch.test.ts
    - src/lib/seam-citations.invariant.test.ts
    - src/lib/ratelimit.ts
    - src/app/api/portfolio-optimizer/route.ts
    - src/lib/ratelimit.test.ts
    - src/app/api/portfolio-optimizer/route.test.ts
    - tests/redis/seam-breaker.redis.test.ts
    - .github/dependabot.yml
    - TODOS.md

key-decisions:
  - "R4 read 'no' (a negative-rate decrement exists), the run stopped at a checkpoint, and the orchestrator chose to correct the comments and proceed; the no-refund posture is kept as a decision"
  - "The seam citation allowlist was not grown and its length pin was not touched; only the version in its reason string and docblock changed"

requirements-completed: [UPKP-03]

duration: ~90min (including the checkpoint round trip)
completed: 2026-12-09
status: complete
commits: 3
plan_head_before: 6748a5d585e73ec1e7ae64583854a51bc3fecbff
plan_head_after: ab7d952f8b037d5266028e6f53279b8b230a1415
---

# Phase 285 Plan 03: UPKP-03 part 2 (re-read, close the hold) Summary

**Every claim the code made about `@upstash/ratelimit` was re-read against the installed 2.2.4 and `@upstash/redis` 1.41.1 and its citations now name them; one claim (no decrement primitive) was already false on 2.0.8 and was corrected in four comments; the dependabot ignore is removed and the held-upgrade TODOS entry is deleted.**

## Performance

- **Commits:** 3 task commits, measured from the plan commit ledger: `b1a1a6e3d`, `a6cd5bba4`, `ab7d952f8`
- **Files:** 10, all comments or config except the allowlist reason string (data text, no logic) and the two deletions in `.github/dependabot.yml` and `TODOS.md`
- **Docs-only follow-up:** this SUMMARY commit

## The R1 to R6 re-read (Task 1, recorded before any edit)

Installed: `@upstash/ratelimit` 2.2.4 (`dist/index.mjs`), `@upstash/redis` 1.41.1. The 2.0.8 tarball was fetched with `npm pack --ignore-scripts` into a scratch directory, read only, for the history column.

| Row | Claim | Where the code states it | 2.2.4 reading (`dist/index.mjs` line) | Holds |
|---|---|---|---|---|
| R1 | An `ephemeralCache` Map is built when the option is omitted | `breakerLimiter` docblock in `src/lib/resilient-fetch.ts`; `tests/redis/seam-breaker.redis.test.ts` | `Ratelimit` constructor `:836-840` (`else if (config.ephemeralCache === void 0) this.ctx.cache = new Cache(new Map())` at `:838-839`). 2.0.8: `:757-761`. | yes |
| R2 | A denied `limit()` calls `blockUntil`; later calls return `reason: "cacheBlock"` without reaching Redis | same docblock; "LIMITER MAY NOT REACH REDIS" docblock | `Cache.isBlocked` `:75-84`, `Cache.blockUntil` `:86`. Single-region slidingWindow `limit`: short-circuit `:1688-1700` (`reason: "cacheBlock"` at `:1697`), `ctx.cache.blockUntil(identifier, reset)` at `:1712` inside `:1710-1716`. The short-circuit only runs when the request rate is positive (`incrementBy > 0`, `:1688`). 2.0.8 cited `:1580-1585` and `:1560-1569`. | yes |
| R3 | The timeout race resolves `success: true, limit: 0, remaining: 0, reset: 0, reason: "timeout"`; default 5000 ms | `LIMITER_TIMEOUT_REASON` docblock in `src/lib/ratelimit.ts`; `recordSeamFailure`; SEAMRIM-04 arms | default `this.timeout = config.timeout ?? 5e3` at `:822`; `limit()` race `:880-893`; `applyTimeout` `:995-1018`, sentinel `:1002-1008`, `reason: "timeout"` at `:1007` | yes |
| R4 | Public surface `limit`, `blockUntilReady`, `getRemaining`, `resetUsedTokens`; no decrement or refund primitive | `src/lib/ratelimit.ts` clause (d); WR-03 block in `src/app/api/portfolio-optimizer/route.ts`; two comments in its `route.test.ts` | Class methods `limit :880`, `blockUntilReady :919`, `resetUsedTokens :947`, `getRemaining :962`, plus `setDynamicLimit :1100` and `getDynamicLimit :1121`; none is new in 2.2.4 (same on 2.0.8). **A decrement primitive exists: `limit(identifier, { rate: -N })`.** The public type is `LimitOptions.rate?: number`; the sliding-window Lua says "Only check limit if not refunding (negative rate)" (`:222`) and then runs `INCRBY`; the JS pops the cache entry when `incrementBy < 0` (`:1713-1714` region). `makeLimiter` builds `Ratelimit.slidingWindow`, so it applies to the repo's limiters. Identical on 2.0.8 (Lua `:237`, guard `:1100`, pop `:1185`). | **no** (on both versions; see Deviations) |
| R5 | `resetUsedTokens` delegates to `resetTokens`, a wildcard delete over the identifier's keys | clause (d); WR-03 block; `route.test.ts` | `resetUsedTokens` `:947-951` calls `assertResetIsFree` (`:641-645`, throws for reserved identifiers), `getKey` (`:1061`, `prefix:identifier`) and `limiter().resetTokens`. Single-region slidingWindow `resetTokens` `:1744-1756`: `pattern = [escapePattern(identifier), "*"].join(":")` at `:1745`, then `cache.pop`, then `RESET_SCRIPT`. `escapePattern` `:647-650` escapes `* ? [ \ ]`. Pattern is `<prefix>:<identifier>:*`. 2.0.8 built the same shape (`[identifier, "*"].join(":")`), so the comments' `<prefix>:<identifier>*` was imprecise on 2.0.8 as well; the conclusion (a reset wipes the whole window) is unchanged. | yes (wording corrected) |
| R6 | `@upstash/redis` invokes a function-valued `signal` per request | `Redis.fromEnv({ signal: () => AbortSignal.timeout(...) })` and its docblocks in `src/lib/resilient-fetch.ts` | `node_modules/@upstash/redis/chunk-HJPPKKDO.mjs:164-173` (`isSignalFunction`, `signal: isSignalFunction ? signal() : signal`); the catch arm rethrows for the factory form at `:194-195`. Retry defaults (`retries ?? 5`, `Math.exp(i) * 50`, no default signal) are unchanged at `:146-147` and `:124`. | yes |

Cross-check against the passing 285-02 pin arms: R2 (cacheBlock), R3 (timeout sentinel and default) and R5 (`pin:reset-id:*`) are pinned by `src/lib/upstash-ratelimit.pin.test.ts` and the file passes (97 tests across the three verify files in Task 3).

Two further small drifts found while re-reading R6 and fixed in comments: the redis chunk file is now `chunk-HJPPKKDO.mjs` (it was `chunk-2X4SLXT7.mjs`), and the fabricated 200 on a plain aborted signal now carries `{ result: <reason or null> }` instead of `reason ?? "Aborted"`; its status stays 200, so the doctrine in the docblock is unchanged.

## Edits

- **Task 1 (`b1a1a6e3d`):** `src/lib/resilient-fetch.ts`: the out-of-repo citation names `@upstash/ratelimit@2.2.4` with coordinates `dist/index.mjs:836-840`, `1710-1716`, `1688-1700`, a dated re-read sentence pointing at the pin test, and still carries "If the pin moves, RE-READ the artefact"; "LIMITER MAY NOT REACH REDIS" names 2.2.4; the three `chunk-2X4SLXT7.mjs` mentions name `chunk-HJPPKKDO.mjs`. `src/lib/resilient-fetch.test.ts`: the one chunk mention. `src/lib/seam-citations.invariant.test.ts`: the allowlist row's reason and its docblock name 2.2.4; `file`, `target: "dist/index.mjs"`, the length pin of 1 and the `-4` case are untouched.
- **Task 2 (`a6cd5bba4`):** `src/lib/ratelimit.ts` (clause (d) and the `LIMITER_TIMEOUT_REASON` docblock), `src/app/api/portfolio-optimizer/route.ts` (WR-03 block), `src/lib/ratelimit.test.ts` (SEAMRIM-04 comment), `src/app/api/portfolio-optimizer/route.test.ts` (two comments; the `dist/index.js:881-884` coordinate there became a symbol reference), `tests/redis/seam-breaker.redis.test.ts` (comment only, coordinates re-read to 2.2.4; no behaviour or assertion changed). The hand-typed sentinel objects in `src/lib/ratelimit.test.ts` are byte-identical.
- **Task 3 (`ab7d952f8`):** `.github/dependabot.yml` npm ecosystem lost its whole `ignore:` key (key line, four comment lines, one item); `groups:` and its comment follow unchanged; the pip block, including `rpyc`, is untouched. `TODOS.md` lost the entry from its heading through its "Not a close" line and the blank after it.

Remaining `2.0.8` mentions in the touched files, each with its reason:

- `src/app/api/portfolio-optimizer/route.test.ts` (two) and `src/app/api/portfolio-optimizer/route.ts`, `src/lib/ratelimit.ts`, `src/lib/ratelimit.test.ts`: history ("read on 2.0.8, re-read on 2.2.4 in Phase 285, answers unchanged"), not a present-tense claim.
- `src/lib/resilient-fetch.ts` and `tests/redis/seam-breaker.redis.test.ts`: the old 2.0.8 coordinates, kept inside the "re-read in Phase 285" sentence as history.
- `src/lib/seam-citations.invariant.test.ts` (two): the `-4` case title and its input string, which are test INPUT and not a claim; deliberately not edited.

Comment-only proof: the combined diffs of Tasks 1 and 2 contain exactly one added or removed line whose first non-space characters are not `*`, `//` or `/**`: the allowlist row's `reason` string in `src/lib/seam-citations.invariant.test.ts` (a data string naming the version the plan asked to change, no logic).

## Deletion record (TODOS.md)

Deleted: the entry headed `UPSTASH-RATELIMIT-KEY-LOCKING-01` ("@upstash/ratelimit is held at 2.0.8; 2.2.0's scripts are refused by the CI Redis", booked 2026-10-05, Dependabot #951). Reason: the entry's own "What closing it means" is met. The package is adopted at 2.2.4 (plan 02), the Dependabot ignore is removed in the same PR (this plan), the real-Upstash read was taken by the founder (CONTEXT, 2026-12-07), and the "Not a close" clause is respected: the lane was neither skipped nor relaxed and it ran green on 2.2.4 (7 of 7), recorded as NOT exercising the flag. TODOS.md keeps no note, per its open-work-only rule. The count of lines starting `- [ ]` is 111 before and after, and the bullet that follows (`164.9.3.2.1-OQ1`) is byte-identical.

Caveat, carried verbatim from the founder-read record: a real Upstash instance (the local env's) accepts the flag; that it is PROD's exact instance is not independently confirmed. The probes used `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` taken from the repo's local env file, not values read from the production environment; the host is a real `*.upstash.io` instance.

Negative gates: `git grep -n 'UPSTASH-RATELIMIT-KEY-LOCKING-01' -- . ':!.planning' ':!CHANGELOG.md'` prints nothing, exit 1 (the dependabot comment was its only other citation and is gone).

## Ship notes (for the orchestrator's CHANGELOG entry, PR-B; append to plan 02's)

- The CHANGELOG entry must name `UPSTASH-RATELIMIT-KEY-LOCKING-01` as closed (deleted from `TODOS.md`, CLAUDE.md TODOS rule (b)) and carry the caveat above in the same words.
- The Dependabot ignore for `@upstash/ratelimit` is removed in the same PR as the bump, so future `@upstash/ratelimit` bumps arrive as automatic PRs; the pin test (plan 02) and the citations' re-read instruction are what stand between a bump and the fail-open timeout, `cacheBlock` and reset answers.
- Code comments now say a negative `rate` on `limit` is a one-token decrement on both 2.0.8 and 2.2.4; the earlier "no decrement" statements were wrong. No behaviour changed.
- Open, not a defect and not booked in TODOS: whether `/api/portfolio-optimizer` should refund a failed attempt through `limit(key, { rate: -1 })` is a question for whoever owns that route's posture. The no-refund posture is a deliberate choice that stands.

## PROOF-01 (verbatim)

Backups are in `<session-scratchpad>/p285-03/`. Each neuter was restored with `cp` from a byte backup and checked with `cmp` (silent, exit 0). No `git checkout`, `git restore` or `git stash` was used.

### Baselines at HEAD before Task 3 (the pre-fix reading of the negative-grep gates)

```
grep -a -c 'dependency-name: "@upstash/ratelimit"' .github/dependabot.yml   -> 1
grep -a -c 'ignore:' .github/dependabot.yml                                 -> 2
grep -a -c 'dependency-name: "rpyc"' .github/dependabot.yml                 -> 1
grep -a -c '^### UPSTASH-RATELIMIT-KEY-LOCKING-01' TODOS.md                 -> 1
grep -a -c '^- \[ \]' TODOS.md                                              -> 111
git grep -n 'UPSTASH-RATELIMIT-KEY-LOCKING-01' -- . ':!.planning' ':!CHANGELOG.md'
  -> .github/dependabot.yml:75 (comment) and TODOS.md:470 (heading)
```

After Task 3: `0`, `1`, `1`, `0`, `111`, and the `git grep` prints nothing (exit 1). A YAML parse of `.github/dependabot.yml` gives `github-actions: no ignore`, `npm: no ignore`, `pip: ignore [{dependency-name: rpyc, versions: ['>=6']}]`.

### N6: the citation guard on a neutered allowlist target (RED, then restored GREEN)

Neuter: `src/lib/seam-citations.invariant.test.ts` line 182, `target: "dist/index.mjs"` to `target: "dist/index.js"`.

```
$ npx vitest run src/lib/seam-citations.invariant.test.ts
     × src/lib/resilient-fetch.ts carries no bare file:line citation 10ms
     × the allowlist actually suppresses its one entry (positive: resilient-fetch scans clean) 4ms
AssertionError: src/lib/resilient-fetch.ts:1178 cites `dist/index.mjs:836-840`. A bare `file.ext:NN` citation names a coordinate that goes stale ...
 Test Files  1 failed (1)
      Tests  2 failed | 45 passed (47)
=== restore ===
cp <session-scratchpad>/p285-03/seam-citations.orig.ts src/lib/seam-citations.invariant.test.ts
cmp exit: 0
$ npx vitest run src/lib/seam-citations.invariant.test.ts
 Test Files  1 passed (1)
      Tests  47 passed (47)
```

RED names `src/lib/resilient-fetch.ts` and the 2.2.4 citation `dist/index.mjs:836-840` as non-allowlisted, as the plan required.

### N7: the timeout-posture arm on a neutered `LIMITER_TIMEOUT_REASON` (RED, then restored GREEN)

Neuter: `src/lib/ratelimit.ts` line 524, `const LIMITER_TIMEOUT_REASON = "timeout";` to `"timedout"`.

```
$ npx vitest run src/lib/ratelimit.test.ts -t "SEAMRIM-04"
     × SEAMRIM-04 — the timeout sentinel is RECORDED, and the capture is scheduled 10ms
AssertionError: The limiter's store timed out, the cap was NOT enforced for this request, and nothing recorded it. A limiter whose store is missing silently removes a regulatory cap.: expected [] to have a length of 1 but got +0
 Test Files  1 failed (1)
      Tests  1 failed | 4 passed | 39 skipped (44)
=== restore ===
cp <session-scratchpad>/p285-03/ratelimit.orig.ts src/lib/ratelimit.ts
cmp exit: 0
$ npx vitest run src/lib/ratelimit.test.ts -t "SEAMRIM-04"
 Test Files  1 passed (1)
      Tests  5 passed | 39 skipped (44)
```

`git status --short` after each restore showed only the intended Task 3 files, so neither neuter reached a commit.

## Verification

- Task 1 verify: `npx vitest run src/lib/seam-citations.invariant.test.ts src/lib/resilient-fetch.test.ts src/lib/resilient-fetch.wiring.test.ts src/lib/seam-log-coverage.test.ts src/lib/upstash-ratelimit.pin.test.ts`: 5 files, 277 tests passed.
- Task 2 verify: `npx vitest run src/lib/ratelimit.test.ts src/app/api/portfolio-optimizer/route.test.ts src/lib/seam-citations.invariant.test.ts src/lib/seam-ratelimit-posture.invariant.test.ts`: 4 files, 153 tests passed.
- Task 3 verify: `npx vitest run src/lib/seam-citations.invariant.test.ts src/lib/ratelimit.test.ts src/lib/upstash-ratelimit.pin.test.ts`: 3 files, 97 tests passed.
- `npx tsc --noEmit` after Task 1 and after Task 2: no output, no `error TS`.
- The redis lane (`tests/redis`) was NOT re-run in this plan; its edit is comment-only, and the 285-02 run (7 of 7 on 2.2.4) stands.

## Deviations from Plan

**1. [Rule 1 - Bug in a comment, found by the re-read] R4 read "no"; stop, then proceed on an explicit decision**
- **Found during:** Task 1, step 1 (the re-read).
- **Issue:** the comments in `src/lib/ratelimit.ts` clause (d), the `src/app/api/portfolio-optimizer/route.ts` WR-03 block and two in `route.test.ts` said the library has no decrement primitive. It has one on both versions: `limit(identifier, { rate: -N })`. The claim was wrong when written (2.0.8 has the same Lua and guards), so the bump did not cause it. No fail-open decision differs on 2.2.4.
- **What happened:** per the plan's stop rule, the run made no edit and returned a checkpoint listing the table above. The orchestrator answered with option 1: correct the comments, keep the no-refund posture as a decision, record this as an explicit scope change, proceed with Tasks 1 to 3 as written. That message is the orchestrator's, not the founder's; the founder's posture decision on refunds is not changed by it.
- **Fix:** the four R4 comments now state that a negative-rate decrement exists on 2.0.8 and 2.2.4, that the no-refund posture is a decision and not a library limit, and keep the WR-03 block's other reasons (second bucket, extra round trip, single-limiter pin). The R5 wording is corrected to `<prefix>:<identifier>:*`, noted as the same shape on 2.0.8. No code or assertion changed.
- **Open question (not booked in TODOS, because the posture is a deliberate choice and not a defect):** whether `/api/portfolio-optimizer` should refund a failed attempt through a negative rate is for whoever owns the optimizer's posture.
- **Commits:** `a6cd5bba4`.

**2. [Scope addition, orchestrator-approved] `src/lib/resilient-fetch.test.ts` added to the touched files, and stale chunk and coordinate citations updated**
- The plan's `files_modified` did not list `src/lib/resilient-fetch.test.ts`. It carried one `chunk-2X4SLXT7.mjs` mention (the file is `chunk-HJPPKKDO.mjs` on 1.41.1), as did three comments in `src/lib/resilient-fetch.ts`. Also updated: the `dist/index.mjs` coordinates in `breakerLimiter`'s docblock and in `tests/redis/seam-breaker.redis.test.ts`, which the 285-02 handoff flagged. Comment-only. **Commit:** `b1a1a6e3d`, `a6cd5bba4`.

**3. [Observation] The abort-fabricated 200's body shape differs on 1.41.1**
- Updated the `resilient-fetch.ts` docblock: body is `{ result: <reason or null> }`, status still 200, so the unarmed-breaker doctrine in that docblock stands. **Commit:** `b1a1a6e3d`.

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None. Comments, a dependabot config deletion and a TODOS deletion add no endpoint, auth path or schema. Threat T-285-06 (fail-open discriminator) was mitigated by the R3 re-read and N7; T-285-07 (automatic bumps after the ignore removal) by the plan-02 pin test and the retained re-read instruction.

## Self-Check: PASSED

- commits `b1a1a6e3d`, `a6cd5bba4`, `ab7d952f8`: ancestors of HEAD
- `.github/dependabot.yml`: npm `ignore` gone, pip `rpyc` ignore present
- `TODOS.md`: entry gone, 111 open bullets
- `VERSION`, `CHANGELOG.md`, `package.json`, `package-lock.json`: untouched by this plan
