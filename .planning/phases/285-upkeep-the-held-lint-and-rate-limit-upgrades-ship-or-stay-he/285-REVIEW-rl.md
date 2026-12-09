---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
reviewed: 2026-12-09T19:20:00Z
depth: standard
scope: UPKP-03 (@upstash/ratelimit 2.2.4 / @upstash/redis 1.41.1) and UPKP-04 (security.txt Expires)
diff_base: 417a270bc
head: 0f464eba5
files_reviewed: 15
files_reviewed_list:
  - package.json
  - package-lock.json
  - .github/dependabot.yml
  - TODOS.md
  - public/.well-known/security.txt
  - src/app/api/portfolio-optimizer/route.ts
  - src/app/api/portfolio-optimizer/route.test.ts
  - src/lib/ratelimit.ts
  - src/lib/ratelimit.test.ts
  - src/lib/resilient-fetch.ts
  - src/lib/resilient-fetch.test.ts
  - src/lib/seam-citations.invariant.test.ts
  - src/lib/upstash-ratelimit.pin.test.ts
  - tests/redis/seam-breaker.redis.test.ts
  - src/app/api/account/export/route.ts
findings:
  critical: 0
  warning: 3
  info: 5
  total: 8
  necessity: 0
status: issues_found
---

# Phase 285: Code Review Report (UPKP-03 and UPKP-04 slices)

**Reviewed:** 2026-12-09T19:20:00Z
**Depth:** standard
**Files Reviewed:** 15. `src/app/api/account/export/route.ts` is outside the diff. It was read because it is the only production caller of `resetUsedTokens`, so it is the code the 2.2.4 reset changes reach.
**Status:** issues_found

## Summary

I compared the installed `@upstash/ratelimit` 2.2.4 `dist/index.mjs` with the 2.0.8 copy in the main checkout's `node_modules`, and diffed `@upstash/redis` 1.41.1 (`chunk-HJPPKKDO.mjs`, `nodejs.mjs`) against 1.39.0 (`chunk-4WQYU7T6.mjs`). I then traced each delta to the app code that consumes it. The pin test and 7 related test files pass at HEAD (6 and 268 tests).

**The bump does not change the fail-open or fail-closed behaviour the app relies on. Each item below was read in the 2.2.4 dist:**
- **Timeout sentinel.** `applyTimeout` still resolves `{ success: true, limit: 0, remaining: 0, reset: 0, pending: Promise.resolve(), reason: "timeout" }`, with the default `config.timeout ?? 5e3`. The app never reads `pending`.
- **`cacheBlock`.** Unchanged: it is checked only when `incrementBy > 0`, and `blockUntil` runs on a denial.
- **Dynamic limits.** The only change is that the dynamic-limit key is no longer passed as an empty KEYS entry, plus the matching Lua nil-guard. `dynamicLimits` is not enabled anywhere in the app.
- **Reserved identifiers.**
  - `assertKeyIsFree` runs only in `tokenBucket`, which the app does not use. Every limiter is `slidingWindow`: `makeLimiter` in `ratelimit.ts` and `breakerLimiter` in `resilient-fetch.ts`.
  - `assertResetIsFree` throws only for the literal identifiers `dynamic`, `denyList` and `events`. The one production `resetUsedTokens` caller passes `export:${user.id}`, so no identifier the app passes can throw.
- **Window parser.** It now accepts fractions and throws below 1 ms. Every window the app passes is a literal: `30 s`, `60 s`, `3600 s` or `86400 s`.
- **Token-bucket and `cachedFixedWindow` fixes.** Not used by the app.

**The key-locking EVALSHA hash is consistent.** The declared slidingWindow `limit` hash (`74740bb3…`) equals the sha1 of the flag line plus the script, which I computed. So after the first NOSCRIPT, PROD's EVALSHA hits the cache.

**The R4 refund-comment corrections are comment-only.** Every changed line in `route.ts`, `route.test.ts`, `ratelimit.ts`, `ratelimit.test.ts`, `resilient-fetch.ts`, `resilient-fetch.test.ts` and `seam-breaker.redis.test.ts` is a comment. The one exception is the allowlist `reason` data string in `seam-citations.invariant.test.ts`. I confirmed the negative-`rate` decrement claim in the 2.0.8 Lua: `incrementBy > 0 and …` guards the limit check, then `INCRBY`.

**The pin test can fail, and its oracle is independent.**
- `FLAG_LINE`, the URLs, `pin:reset-id:*` and the sentinel object are all hand-typed. Nothing is imported from inside the package.
- On 2.0.8 the three wire arms go red, because 2.0.8 has no host gate and sends EVALSHA everywhere.
- The SUMMARY's N2 to N6 neuter transcripts cover the flag, the host suffix, the timeout reason, `cacheBlock` and the reset wildcard.
- Two arms are weaker than the comments claim them to be: WR-01 and WR-02.

**The founder-read caveat is carried as required.** It appears in the pin test docblock, 285-02 and 285-03 SUMMARY, and COVERAGE, always as "a real Upstash instance (the local env's)" and never as a PROD measurement. The CHANGELOG half is not verifiable at this SHA (IN-05).

**The other checks are clean:**
- `rpyc` ignore: intact.
- `security.txt`: `Expires: 2027-11-01T00:00:00.000Z` is in the future, 329 days after the 2026-12-07 edit, so under a year ahead.
- TODOS: the re-booking of `SECURITY-TXT-EXPIRES-01` is correct (renew by 2027-10-01, one-month lead, entry kept), and the `UPSTASH-RATELIMIT-KEY-LOCKING-01` deletion is correct.

**The lockfile is clean.** A structural diff of `packages` shows no added or removed entries and no non-registry `resolved` URLs. The changed entries are:
- `@upstash/ratelimit` and `@upstash/redis`.
- `eslint-config-next`, `@next/eslint-plugin-next` and `eslint-plugin-react-hooks` 7.0.1 to 7.1.1.
- 15 `@babel/*` 7.29.7 to 7.29.17/18.
- The browserslist family (`browserslist`, `caniuse-lite`, `electron-to-chromium`, `node-releases`, `update-browserslist-db`, `baseline-browser-mapping`). This family is a transitive dependency of `@babel/helper-compilation-targets`.
- The root `version`, re-synced from a stale 0.133.137.4 to the 0.133.141.1 that `package.json` already carried.
- Root `dependencies` match `package.json` exactly.

**Necessity:** I read the rubric and found no necessity findings in scope.

## Warnings

### WR-01: The comment claims "default timeout pinned", but the pin passes an explicit 50 ms, so the 5 000 ms default the app relies on is unpinned

**File:** `src/lib/ratelimit.ts:516-517` (also the R3 cross-check line in `285-03-SUMMARY.md`)

**Issue:**
- The `LIMITER_TIMEOUT_REASON` docblock says "the sentinel and its default timeout are pinned against the real library by `src/lib/upstash-ratelimit.pin.test.ts`".
- The `[timeout]` arm calls `buildLimiter(base, 50)`, which sets `timeout: 50` explicitly. No arm builds a limiter without `timeout`, so `config.timeout ?? 5e3` is never exercised.
- `makeLimiter` and `breakerLimiter` both omit `timeout`, so production runs on that default.
- The Dependabot ignore is now gone, so a minor bump that changes the default arrives on its own PR, and nothing goes red. Example changes: the default becomes `0` (no race, so a slow store holds the lambda and SEAMRIM-04's fail-open posture disappears), or a different value. The docblock tells the reader that this exact case is guarded.

**Fix:** Either pin it or strike the claim.
- Pin it with a fake-timer arm that builds the limiter with no `timeout` key and gives the stubbed fetch an answer that never resolves. Advance 4 999 ms and assert the call is still pending. Advance 1 ms more and assert it resolved to the hand-typed sentinel. Restore the real timers in `afterEach`.
- Or strike the claim: change the docblock to "the sentinel is pinned; the 5 000 ms default is not". Correct the R3 cross-check sentence in 285-03-SUMMARY the same way.

### WR-02: 2.2.4's reset is narrower than the comments say, and no test runs the part that decides what is deleted, so the GDPR export refund could become a silent no-op

**Files:** `src/lib/ratelimit.ts:296-303`, `src/app/api/portfolio-optimizer/route.ts:147-153`, `src/app/api/portfolio-optimizer/route.test.ts:112-115`, `src/lib/upstash-ratelimit.pin.test.ts` (`[reset]` arm), consumer `src/app/api/account/export/route.ts:367`

**Issue:** The rewritten comments say the library was "re-read on 2.2.4 … answers unchanged" and that `resetUsedTokens` "DELETES every store key matching `<prefix>:<identifier>:*`". On 2.2.4 that is no longer true as stated. Three things changed:
1. `RESET_SCRIPT` now takes `ARGV[1] = "<prefix>:<identifier>:"`. It DELs a scanned key only when the rest of the key after that prefix is all digits (`^%d+$`). Before 2.2.4, ARGV was `[null]` and every match was deleted.
2. `assertResetIsFree` throws for the reserved identifiers.
3. `escapePattern` escapes `* ? [ \ ]` in the identifier.

Plan 03's R5 row records (2) and (3), but not (1), and it marks the row "yes (wording corrected)". None of the code comments mention any of the three.

There are two gaps in coverage:
- The `[reset]` arm asserts only `command[3]` (the KEY pattern). It does not assert `command[4]`, the start-prefix ARGV that actually limits deletion.
- A fetch stub cannot run the Lua. The real-Redis lane forbids `resetUsedTokens` (TRAP-6). So no test anywhere runs the 2.2.4 reset filter.

Why it matters:
- The export route's refund (`refundRateLimitToken`) is the GDPR Art. 15 non-lockout path. Today it works: slidingWindow keys are `quantalyze:export:<uuid>:<integer window>`, which pass the digit filter.
- If a future release (now un-held) changes the filter or the key shape, `resetUsedTokens` resolves without deleting anything. No throw means `bumpRefundFailureCount()` never runs and nothing is logged. A user refused by a server-side failure is then locked out of the export for 24 h, which is exactly what the refund exists to prevent. The pin, which the comments cite as the guard, would stay green.

**Fix:**
- Add a hand-typed assertion to the `[reset]` arm: `expect(command[4], "[reset] the start-prefix filter changed").toBe("pin:reset-id:")`. Optionally also assert `command[2] === 1`, the key count.
- Reword the three comments to describe the 2.2.4 behaviour: a wildcard SCAN over `<prefix>:<identifier>:*`, deleting only keys whose remainder is a window number, with reserved identifiers refused and glob characters escaped. Drop "answers unchanged" for the reset clause. The conclusion stays the same: it wipes the identifier's whole window, so it is never a one-token refund.
- Correct R5 in 285-03-SUMMARY to name the ARGV filter.

### WR-03: The ship rests on a read of the local env's Upstash instance, and no post-deploy read is recorded; if PROD's instance refused the flag, every rate-limited route would answer 503 in production

**Files:** `src/lib/ratelimit.ts` (`checkLimit` catch arm, about `:627-646`), `src/lib/resilient-fetch.ts:1843-1862` (`recordSeamFailure` catch arm), phase artifacts `285-02-SUMMARY.md`, `285-03-SUMMARY.md`, `285-VALIDATION.md`

**Issue:** This is not a challenge to the ship decision. The founder took it with the caveat, and the caveat is carried correctly. It is the consequence that is not recorded anywhere, and the measurement that would close it is missing.

- **What the requirement asks.** UPKP-03 says "whether PROD's Upstash accepts the flag is read against the real service". The read used the local env file's URL and token, and every artifact rightly says the PROD instance is not confirmed.
- **What happens if PROD's instance differs and refuses the flag.** This is traced in code:
  - Every limiter's first `limit()` gets EVALSHA, then NOSCRIPT, then an EVAL with `#!lua flags=allow-key-locking`. The refusal comes back as a pipeline `{error}` item and is thrown.
  - `checkLimit`'s catch arm then returns `reason: "ratelimit_misconfigured"` in production. That means 503 on every rate-limited route, permanently, because each call repeats the NOSCRIPT path.
  - `breakerLimiter.limit()` throws into `recordSeamFailure`'s catch, which swallows the error. The breaker never trips, and the only signals are a console line and the `seam-breaker:record` Sentry capture.
- **Nothing in the plan would surface this before users see it.** 285-VALIDATION lists a post-deploy live read for security.txt only. Neither SUMMARY records a post-deploy check of the limiter.

**Fix (measurement only, no code):** Record one of these in the phase before or right after the deploy.
- (a) The founder confirms that the hostname of the Production environment's `UPSTASH_REDIS_REST_URL` matches the local env's. Compare them out of band and do not write the hostname into tracked text.
- (b) Within minutes of the deploy, one request to a rate-limited production route returns non-503. Also check Sentry for `[ratelimit] check failed` and `seam-breaker:record` events. Put the reading in the SUMMARY. If it fails, the remedy is to revert the merge.

## Info

### IN-01: `docker-compose.redis-test.yml` still calls 2.0.8 the deployed version

**File:** `docker-compose.redis-test.yml:7`

**Issue:** It reads "The deployed `@upstash/ratelimit@2.0.8` sliding window is epoch-aligned…". Plan 03's sweep missed this file. The semantics it describes are unchanged on 2.2.4; only the version label is stale.

**Fix:** Name 2.2.4, or drop the version.

### IN-02: The wire pin does not tie the EVALSHA hash to the flagged source

**File:** `src/lib/upstash-ratelimit.pin.test.ts` (wire-form arms)

**Issue:**
- The arm checks only that the EVALSHA argument is 40 hex characters. It does not check that the hash is the sha1 of the source the fallback EVAL sends.
- If a release hashed the unflagged source, every PROD call would pay EVALSHA, then NOSCRIPT, then EVAL forever. That is two round trips inside the 5 s race.
- I verified that 2.2.4 matches (`74740bb3…` is the sha1 of the flag line plus the script).

**Fix:** Add `expect(createHash("sha1").update(String(second[1])).digest("hex")).toBe(String(first[1]))`, using `node:crypto`. That oracle is independent of the package.

### IN-03: `@upstash/redis` 1.41.1 changes two client defaults that the "defaults unchanged" re-read does not mention

**File:** `src/lib/resilient-fetch.ts:369-371`

**Issue:**
- The default `responseEncoding` changed from `"base64"` to `false`, so `Redis.fromEnv()` (both the limiter's and the breaker's client) no longer sends `Upstash-Encoding: base64`.
- `retry: false` now means one attempt instead of two.

Neither change affects behaviour here. The breaker's `mget` and `set` values decode the same way, the app never passes `retry: false`, and the redis lane passed. But the comment's "the defaults below are unchanged" applies only to retry, backoff and signal.

**Fix:** Optionally add one clause naming the encoding change.

### IN-04: 2.2.4 adds an SDK telemetry tag to the shared Redis clients

**Issue:** `new Ratelimit()` now calls `redis.addTelemetry({ sdk: "@upstash/ratelimit@2.2.4" })`, which merges into `Upstash-Telemetry-Sdk` on the shared client. It can be disabled with `UPSTASH_DISABLE_TELEMETRY`. The redis client already sent telemetry headers, so this is harmless and only recorded.

### IN-05: The CHANGELOG half of the caveat carriage cannot be checked at this SHA

**Issue:**
- 285-CONTEXT requires the caveat in the CHANGELOG entry.
- CLAUDE.md TODOS rule (b) requires the entry to name `UPSTASH-RATELIMIT-KEY-LOCKING-01` as closed.
- `CHANGELOG.md` and `VERSION` do not change in `417a270bc..HEAD`. This is expected before ship, but it is not a pass.

**Fix:** At ship, the entry carries the caveat word for word, names the deleted TODOS id and records the WR-03 reading.

---

_Reviewed: 2026-12-09T19:20:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
