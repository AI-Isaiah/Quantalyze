---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
round: 2
reviewed: 2026-12-09T17:56:39Z
depth: standard
diff_base: f8fb0a70f
head: 903d52508
files_reviewed: 8
files_reviewed_list:
  - src/app/(dashboard)/strategies/new/wizard/steps/ConnectKeyStep.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/ConnectKeyStep.test.tsx
  - src/app/(dashboard)/recommendations/page.attestation-gate.test.tsx
  - src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx
  - src/lib/upstash-ratelimit.pin.test.ts
  - src/lib/ratelimit.ts
  - src/app/api/portfolio-optimizer/route.ts
  - src/app/api/portfolio-optimizer/route.test.ts
findings:
  critical: 0
  warning: 1
  info: 5
  total: 6
  necessity: 0
status: issues_found
---

# Phase 285: Code Review Report, round 2

**Reviewed:** 2026-12-09T17:56:39Z
**Depth:** standard
**Files Reviewed:** 8
**Status:** issues_found

## Summary

Scope: the five fix commits made after round 1 (`f8fb0a70f..903d52508`):
`e21340670`, `80a40902e`, `390a3dc15`, `af4afe751` and `087e130d7`. These eight files are the whole
`src` diff of that range. rl WR-03 is a ship-time measurement, so it is out of scope here.

Gates run at HEAD:
- `npx eslint --no-cache --max-warnings 0` on all eight files, plus `recommendations/page.tsx`:
  exit 0. The plugin is `eslint-plugin-react-hooks@7.1.1`, through `eslint-config-next@16.5.0`.
- Touched test files: ConnectKeyStep 121/121, attestation-gate 4/4, upstash pin 7/7,
  portfolio-optimizer route all green (168 tests across those four files), and ScenarioComposer
  490/490.
- Repeat runs, to check for flakiness: the pin file 8 times and the ConnectKeyStep WR-01 test
  5 times. All green.

**Mutation evidence: my own mutants, not the fixers' claims.** I ran every mutant in a throwaway
copy of `src` and the configs outside the worktree. For the library mutants I used a copied
`@upstash/ratelimit` package. The worktree, its source and its `node_modules` are untouched, and
`git status` is clean.

| Fix | Mutant | Result |
|---|---|---|
| lint WR-01 | Reverted to the round-1 `cancelledFor === inputsKey` derivation (submit-time closure key) | RED, first half of the WR-01 test |
| lint WR-01 | Stored the LIVE key at cancel time (a ref), so the mid-wait case is fixed but equality and resurrection come back | RED: "re-typing the cancel-time value resurrected the cancelled line" |
| lint WR-01 | Dropped `setCancelled(false)` from the render-time reset | RED |
| lint WR-02 | Neutered the final `if (!attestedAt)` | RED in 3 of 4 arms (error, throw, no row) |
| lint WR-02 | Set `attestedAt` in the error branch and in the catch, which makes the gate fail open | RED in the error and throw arms |
| lint WR-03 | Applied the N2a neuter `scenarioPeer = peerResult?.peer ?? null` | RED: "kept showing blend A's real peer rank for blend B" |
| rl WR-01 | Passed an explicit `3000`, `7000` and `0` to the default-timeout arm's limiter. `config.timeout ?? 5e3` makes each one equivalent to a changed default | RED all three times |
| rl WR-02 | Library copy: emptied the reset's start-prefix ARGV | RED in `[reset]` |
| rl WR-02 | Library copy: changed the Lua filter `"^%d+$"` so real window keys never match | **GREEN**, see WR-01 below |
| rl WR-02 | Library copy: gave the sliding-window limit keys an extra part (`<prefix>:<id>:w:<n>`) | **GREEN**, see WR-01 below |

Verdict per round-1 finding:
- **lint WR-01, ConnectKeyStep: resolved.** I found no new defect. The details follow this list.
- **lint WR-02, the recommendations attestation gate: resolved.** The new file can fail, and
  each gate arm asserts that the gate is present and the page heading is absent.
- **lint WR-03, the ScenarioComposer peer rank: resolved.** The test catches the N2a neuter.
  Its "no rank" assertion sits before blend B's debounce. `scenarioPeer ?? undefined` (in
  `ScenarioComposer.tsx`) makes `toBeUndefined()` the right oracle. The fake timers are
  restored in `finally`, and the file's top-level `afterEach` unstubs `fetch`.
- **rl WR-01, the default timeout: resolved.** The pin brackets the default at 4999 < default ≤
  5000. The `LIMITER_TIMEOUT_REASON` docblock (`ratelimit.ts:520-521`) is now true.
- **rl WR-02, the reset filter: partly resolved.** The comments are accurate now, and an ARGV
  change goes red. The failure mode round 1 named, "a future release changes the filter or the
  key shape and the refund silently deletes nothing", still passes the pin. See WR-01.

ConnectKeyStep, checked for new defects as the brief asked:
- **Render-time setState.** The `prevInputsKey !== inputsKey` guard updates `prevInputsKey` in
  the same pass, so React re-renders once and the loop converges. React-hooks 7.1.1 accepts the
  shape, with lint clean. The phase already uses the same previous-value pattern in nine other
  files.
- **Semantics.** They match the pre-phase behaviour at `417a270bc`, an effect that called
  `setCancelled(false)` on any of the five fields. The only difference is timing: the reset now
  happens in render, not after commit, so it is never visible.
- **Focus.** The `[cancelled, submitting]` focus effect fires only on a false-to-true change of
  `cancelled` while `submitting` is false. Only the user-abort catch arm sets `cancelled` to
  true, so an edit or a revert can no longer move focus, and an edit mid-wait no longer
  suppresses the focus move.
- **Stale references.** No stale `cancelledFor` remains in `src`.

## Warnings

### WR-01: rl WR-02 is only partly fixed. The `[reset]` pin still passes when the reset deletes nothing

**File:** `src/lib/upstash-ratelimit.pin.test.ts:298-324` (the `[reset]` arm). Related: the
`[localhost]` wire arm at `:174-191`, and `src/lib/ratelimit.ts:296-306`.
**User-facing / data-integrity:** yes. This is the GDPR Art. 15 export refund
(`refundRateLimitToken` in `src/app/api/account/export/route.ts`).

**Issue:** Whether the 2.2.4 reset deletes a key depends on three things:
1. **The ARGV start prefix**, `command[4]`. The fix pins it.
2. **The Lua filter in the script source**, `command[1]`. It is
   `string.match(string.sub(key, #start + 1), "^%d+$")` at
   `node_modules/@upstash/ratelimit/dist/index.js:507`. Nothing pins it.
3. **The shape of the key `limit()` writes.** On slidingWindow it is
   `[identifier, currentWindow].join(":")`. Nothing pins it: no arm asserts a `limit()` EVAL's
   key arguments. My `command[` grep finds only the `[reset]` arm's indices 0, 2, 3 and 4.

I confirmed the gap with two library mutants. Each one turns the refund into a silent no-op
against a real Redis, and the pin stays 7/7 green under both:
- **(a)** The filter becomes `"^%d+:%d+$"`.
- **(b)** The sliding-window keys become `<prefix>:<id>:w:<n>`. The remainder `w:<n>` then fails
  `^%d+$`.

Round 1's "why it matters" names this exact class: "if a future release changes the filter or
the key shape, `resetUsedTokens` resolves without deleting anything … the pin would stay green."
That is still true, and Dependabot no longer holds the package.

The new comments also claim more than the pin covers:
- The test comment says "Without this filter, or with a changed one, the export route's refund
  could resolve without deleting anything." That is correct about the library, but the
  assertion below it catches only a changed ARGV.
- `ratelimit.ts` says "the wire form, including the prefix filter, is pinned". A reader will
  take that to include the number filter.

The fixer applied round 1's suggested fix as written, so the gap started in round 1's Fix text,
not in the fixer's work. The failure mode stays at round 1's MEDIUM, now with mutation evidence.

**Fix:** Add two hand-typed assertions. Neither reads a value from the package.
```ts
// [reset] arm, beside the command[4] assertion:
expect(
  String(command[1]),
  "[reset] the script no longer limits the delete to a number-only remainder",
).toContain('string.match(string.sub(key, #start + 1), "^%d+$")');

// [localhost] wire arm (plain EVAL, slidingWindow): the keys limit() writes must still be
// `<prefix>:<identifier>:<window number>`, the only shape the reset filter deletes.
const evalCmd = recorded[0]?.commands[0] ?? [];
expect(evalCmd[2], "[localhost] sliding window no longer sends two keys").toBe(2);
for (const k of [evalCmd[3], evalCmd[4]]) {
  expect(String(k), "[localhost] limit key is not <prefix>:<id>:<window number>").toMatch(
    /^pin:wire-id:\d+$/,
  );
}
```
Prove each assertion RED with the two mutants above. Use a copied package, never the shared
`node_modules`. Then narrow `ratelimit.ts`'s "including the prefix filter" to say exactly what
is pinned.

## Info (LOW, not for fixing; recorded here only, per the TODOS rule)

### IN-01: 285-03-SUMMARY's R5 row still omits the ARGV filter
**File:** `285-03-SUMMARY.md:69`
Round 1's WR-02 fix item 3 asked for this row to name the ARGV filter. No `.planning` file
changed in `f8fb0a70f..HEAD`. The row still reads "a wildcard delete over the identifier's
keys … yes (wording corrected)".

### IN-02: The pin file's behaviour docblock and the `[reset]` title still say "wildcard delete"
**File:** `src/lib/upstash-ratelimit.pin.test.ts:214-215`, `:298`
Item 3 says "`resetUsedTokens` is a wildcard delete of the identifier's WHOLE window". On 2.2.4
the delete is limited to keys whose remainder is a window number. The three production comments
were reworded and this one was not.

### IN-03: 285-06-SUMMARY still describes the `cancelledFor` shape
**File:** `285-06-SUMMARY.md:54`
The shipped code is the boolean with a render-time reset now. Planning artifact only.

### IN-04: The attestation-gate error arm seeds `data: null`
**File:** `src/app/(dashboard)/recommendations/page.attestation-gate.test.tsx:106`
Removing the `else`, so the code reads `attestation?.attested_at` on an error, would stay
green. In practice this makes no difference: supabase-js returns `data: null` alongside an
error. The fail-open mutants that matter all go red (see the Summary table).

### IN-05: The WR-01 ConnectKeyStep test reaches round 1's scenario 1 only indirectly
**File:** `src/app/(dashboard)/strategies/new/wizard/steps/ConnectKeyStep.test.tsx:1668-1709`
Round 1's scenario 1 is: no mid-wait edit, cancel, edit, then revert to the submit-time value.
The test reverts to the value at cancel time after a mid-wait edit. Both equality-based shapes
still go red (mutants 1 and 2 above), so no regression slips through. The test simply does not
replay that exact sequence.

---

_Reviewed: 2026-12-09T17:56:39Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
