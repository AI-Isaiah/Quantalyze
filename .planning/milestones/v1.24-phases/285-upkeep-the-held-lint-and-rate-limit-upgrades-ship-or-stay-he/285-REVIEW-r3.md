---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
round: 3
reviewed: 2026-12-09T18:10:07Z
depth: standard
commit: e8e1249b1
head: f752df989
files_reviewed: 2
files_reviewed_list:
  - src/lib/upstash-ratelimit.pin.test.ts
  - src/lib/ratelimit.ts
findings:
  critical: 0
  warning: 0
  info: 3
  total: 3
  necessity: 0
status: clean
---

# Phase 285: Code Review Report, round 3

**Reviewed:** 2026-12-09T18:10:07Z
**Depth:** standard
**Files Reviewed:** 2
**Status:** clean (no MEDIUM or above; three LOW/Info items recorded here only)

## Summary

Scope: commit `e8e1249b1` only, the fix for round 2's WR-01 (`285-REVIEW-r2.md`). The commit
changes two files: `src/lib/upstash-ratelimit.pin.test.ts`, with two new assertions plus
rewording, and the pinned-claim comment in `src/lib/ratelimit.ts`.

Gates run at HEAD `f752df989`:
- `npx vitest run src/lib/upstash-ratelimit.pin.test.ts src/lib/ratelimit.test.ts`: 2 files,
  51/51 tests, green. The pin file has 7/7. I ran it three more times and all were green.
- `npx eslint --no-cache --max-warnings 0` on both files: exit 0.

**Necessity:** I assessed it and found no necessity finding. Both new assertions guard a failure
mode that the mutants below show can happen.

### Verdict on round 2's WR-01: resolved

WR-01 said the pin did not cover two of the three things the 2.2.4 reset's deletion depends on.
Both are now pinned, and each assertion is a hand-typed literal, so the file's oracle rule holds:

| Dependency | Pinned by | Before | Now |
|---|---|---|---|
| ARGV start prefix (`command[4]`) | `[reset]` arm, `toBe("pin:reset-id:")` | pinned | pinned |
| Lua digit filter in the script source (`command[1]`) | `[reset]` arm, `toContain('string.match(string.sub(key, #start + 1), "^%d+$")')` | **not pinned** | pinned |
| Key shape that `limit()` writes on slidingWindow | `[localhost]` arm: `first[2]` is `2`, and `first[3]`, `first[4]` match `/^pin:wire-id:\d+$/` | **not pinned** | pinned |

The key-shape pin targets the right algorithm. `makeLimiter` (`src/lib/ratelimit.ts:83-94`)
builds every limiter, `exportLimiter` included, with `Ratelimit.slidingWindow`. The
single-region slidingWindow `limit()` passes `[currentKey, previousKey]` built as
`[identifier, window].join(":")` (`node_modules/@upstash/ratelimit/dist/index.js:1707-1709` and
`:1728`). The localhost path (plain EVAL) and the Upstash path (EVALSHA, then EVAL) receive the
same `keys` array from `safeEval` (`:622-635`), so pinning the shape on localhost also covers the
host PROD uses.

### Mutation evidence: my own mutants, run against a scratch copy of the library

The copied package is at
`<session-scratchpad>/r3/node_modules/@upstash/ratelimit`.
A `resolve.alias` in a scratch-only vitest config pointed the pin test at it. A control mutant,
an emptied ARGV start, went RED in `[reset]`, which proves the copy was the code under test. The
shared `node_modules` and the worktree were never edited. The copy was restored and diffed clean
after each mutant, and `git status` is clean.

| # | Mutant | Result |
|---|---|---|
| M1 | Filter `"^%d+$"` changed to `"^%d+:%d+$"` (round 2's mutant a) | **RED**: "[reset] the script no longer limits the delete to a number-only remainder" |
| M2 | Sliding-window `limit()` keys become `<id>:w:<n>` (round 2's mutant b) | **RED**: `'pin:wire-id:w:29947329'` fails `/^pin:wire-id:\d+$/` |
| M6 | Only `previousKey` is reshaped | **RED**, on `first[4]`, so the loop covers both keys |
| M7 | `currentKey` gets an extra numeric part, `<id>:<n>:0` | **RED**: the anchored regex refuses it |
| M8 | `limit()` sends a third key | **RED**: "[localhost] sliding window no longer sends two keys: expected 3 to be 2" |
| M5 | Whitespace-only change inside the filter (`#start+1`), same semantics | RED. The pin fails loud on cosmetic change too, see IN-02 |
| M3 | Guard inverted to `and not string.match(...)`, fragment kept | GREEN, see IN-01 |
| M4 | `redis.call('DEL', key)` commented out | GREEN, see IN-01 |

Each new assertion can fail: the digit-filter pin (M1, M5), the key-count pin (M8), and the
key-shape regex (M2, M6, M7). Both mutants that round 2 named as escapes now go RED.

### Comments changed by the commit

- `ratelimit.ts:303-307` now lists exactly what the pin covers: the scan pattern, the ARGV start
  prefix, the digit filter in the script source, and the slidingWindow key shape. It adds "it
  does not run the script against a real Redis". That matches the assertions, and the disclaimer
  correctly bounds the gap that M3 and M4 show. No overstatement.
- The pin file's behaviour docblock (item 3) and the `[reset]` title no longer say "wildcard
  delete". Both now describe the scan-then-filtered-delete accurately. This closes round 2's IN-02.
- The new `[reset]` comment ("Two assertions pin it: the ARGV start prefix below, and the digit
  filter in the script source") and the `[localhost]` comment are accurate.

### Checked and not a finding

- **Colon in the production identifier.** The export route's identifier is `export:<uuid>`
  (`src/app/api/account/export/route.ts:285`), but the pin uses `reset-id` and `wire-id`. Both
  `start = \`${identifier}:\`` and the key join are plain concatenation, so a colon inside the
  identifier cannot change which remainder the filter sees. The pin's simpler identifiers lose
  no coverage.
- **`dynamicLimits` could make `first[2]` equal 3.** The library appends a dynamic-limit key
  only when `ctx.dynamicLimits` is set (`:1724`). Neither `buildLimiter` nor `makeLimiter` sets
  it, so `toBe(2)` reflects the configuration in use. If someone enables it, the pin goes red and
  names the change. That is the intended direction, not a defect.
- **Await on the single-region reset.** `resetTokens` awaits `safeEval` (`:1774-1779`), so the
  export route's `try/await resetUsedTokens` does see a store error. Only the multi-region
  variant drops the promise, and this repo does not use it.

## Info (LOW, not for fixing; recorded here only, per the TODOS rule)

### IN-01: The digit-filter pin checks that the fragment is present, not that it guards the DEL
**File:** `src/lib/upstash-ratelimit.pin.test.ts:338-341`
`toContain` proves the `string.match(..., "^%d+$")` fragment is in the script. It does not prove
the fragment still gates `redis.call('DEL', key)`. M3 (inverted guard) and M4 (DEL removed) both
keep the fragment, and both stay green, while turning the refund into a silent no-op against a
real Redis. Neither is the class WR-01 named ("a changed filter or a changed key shape"). Both
are implausible as a release change, and the `ratelimit.ts` comment already says the pin "does
not run the script against a real Redis". A stronger form, if anyone ever wants one: compare the
whitespace-normalized `if ... then redis.call('DEL', key)` block as one literal.

### IN-02: The fragment pin also goes red on a whitespace-only reformat
**File:** `src/lib/upstash-ratelimit.pin.test.ts:341`
M5 shows that a cosmetic upstream reformat (`#start+1`) reds the pin, with a message claiming the
filter no longer limits the delete. This is the safe direction, and it matches the file's stated
posture that any changed answer must go red here. The message would still mislead whoever
triages it. Normalizing whitespace before the `toContain` would avoid the false alarm without
weakening the pin.

### IN-03: One assertion message in `[reset]` still says "whole window"
**File:** `src/lib/upstash-ratelimit.pin.test.ts:321-324`
"[reset] the key argument was not the wildcard over the identifier's whole window". This is the
SCAN pattern, which is still a wildcard, so the message is not wrong. Its "whole window" wording
is the phrasing the commit removed from the docblock and the test title. Cosmetic.

---

_Reviewed: 2026-12-09T18:10:07Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
