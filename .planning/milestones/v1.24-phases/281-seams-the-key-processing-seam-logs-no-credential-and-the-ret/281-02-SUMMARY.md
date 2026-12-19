---
phase: 281-seams-the-key-processing-seam-logs-no-credential-and-the-ret
plan: 02
subsystem: seam
tags: [retry-registry, audit-prose, left-02, records]
requires: ["281-01"]
provides:
  - the teaser NO verdict names only the writes its path makes
  - the "[281 / LEFT-02]" pin on RETRY_AUDIT_NO_FLOW_TYPES.teaser (runtime value)
  - the 141.1 teaser-prose deferred item resolved at its source and its STATE row removed
affects: [src/lib/seam-retry-registry.ts, src/lib/seam-retry-registry.test.ts, src/lib/process-key-client.ts, src/lib/seam-constants.pin.test.ts]
tech-stack:
  added: []
  patterns: ["pin the runtime value of a concatenated prose literal", "resolve at the source the scanner reads, not only the STATE row"]
key-files:
  created: []
  modified:
    - src/lib/seam-retry-registry.ts
    - src/lib/seam-retry-registry.test.ts
    - src/lib/process-key-client.ts
    - src/lib/seam-constants.pin.test.ts
    - .planning/milestones/v1.16-phases/141.1-seambackoff-retry-after-aware-backoff-breaker-recalibration-/deferred-items.md
    - .planning/STATE.md
key-decisions:
  - "Pin arms are separate cases (a, b, c1-c3) so a failure names the arm; the claim is read at runtime because it is split across string literals."
  - "Records commit holds only the two .planning paths; LEFT-02's same change is the phase's records PR."
requirements-completed: [LEFT-02]
status: complete
commits: 2
plan_head_before: 53d379a4a111647652598951ac2bbf4e9b12f494
plan_head_after: 451823270541a262663e8df9fe09478e577b6397
actuals:
  tokens: 14000
  tasks: 2
  commits: 2
completed: 2026-12-07
---

# Phase 281 Plan 02: The teaser NO verdict claims only the writes its path makes Summary

`RETRY_AUDIT_NO_FLOW_TYPES.teaser` now says each call INSERTs a NEW strategy_verifications row, the route then writes the public_token with an UPDATE onto that same row, the landing-page lead is a PostHog event (ADR-0023 §3) and not a row, and so a seam retry doubles the strategy_verifications row (one public_token is minted after the seam returns, onto the row whose id came back). The verdict is unchanged (still NO, still 3 refusals, still absent from the YES map), and the 141.1 deferred item that carried the overstatement is resolved at its source.

## Commits

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | a22be7882 | `[281 / LEFT-02]` pin, corrected teaser prose, echoes de-overstated in 4 files (comments plus two failure-message strings, no assertion changed) |
| 2 (records) | 451823270 | deferred-items.md entry set to resolved and its STATE row removed; touches only the two `.planning` paths |

Records commit file list (`git show --name-only --format= 451823270`):
- `.planning/STATE.md` (numstat 1 added, 2 deleted: the counting paragraph with its new sentence, and the one row)
- `.planning/milestones/v1.16-phases/141.1-seambackoff-retry-after-aware-backoff-breaker-recalibration-/deferred-items.md` (status value changed, one Resolved line added)

## PROOF-01 transcripts

### N10 — pin RED on the UNMODIFIED (pre-fix) prose

Command: `npx vitest run src/lib/seam-retry-registry.test.ts -t "LEFT-02"`

RED (all five arms failed; first line shown, the others are the same shape):
```
AssertionError: arm (a): the token is an UPDATE onto the strategy_verifications row the route minted it for, not a separate write.: expected 'Deliberately NON-idempotent. Every te…' to match /UPDATE/
AssertionError: arm (b): the landing-page lead is a PostHog event per ADR-0023 section 3, not a row this path writes.: expected 'Deliberately NON-idempotent. Every te…' to match /PostHog/
AssertionError: arm (c1): a separate NEW token write: the measured consequence of a seam retry is a doubled strategy_verifications row, and nothing else.: expected 'Deliberately NON-idempotent. Every te…' not to match /NEW\s+public_token/
AssertionError: arm (c2): a NEW row for the landing-page lead: the measured consequence of a seam retry is a doubled strategy_verifications row, and nothing else.: expected 'Deliberately NON-idempotent. Every te…' not to match /NEW\s+lead/
AssertionError: arm (c3): a retry double-minting three things: the measured consequence of a seam retry is a doubled strategy_verifications row, and nothing else.: expected 'Deliberately NON-idempotent. Every te…' not to match /double-mints\s+all\s+three/
      Tests  5 failed | 55 skipped (60)
```
After the fix, same command: `Tests  5 passed | 55 skipped (60)`.

### N11 — neuter RED, byte-backup restore, GREEN

Backup: `cp src/lib/seam-retry-registry.ts` to the session scratchpad (outside the repo).
Neuter edit (src/lib/seam-retry-registry.ts): replaced the sentence `The landing-page lead is a PostHog event (ADR-0023 §3), not a row, and this path writes none.` with `Each call also writes a NEW lead, and this path writes it.`
Command: `npx vitest run src/lib/seam-retry-registry.test.ts -t "LEFT-02"`
RED (names arms b and c2):
```
AssertionError: arm (b): the landing-page lead is a PostHog event per ADR-0023 section 3, not a row this path writes.: expected 'Deliberately NON-idempotent. Every te…' to match /PostHog/
AssertionError: arm (c2): a NEW row for the landing-page lead: the measured consequence of a seam retry is a doubled strategy_verifications row, and nothing else.: expected 'Deliberately NON-idempotent. Every te…' not to match /NEW\s+lead/
      Tests  2 failed | 3 passed | 55 skipped (60)
```
Restore: `cp` from the backup, then `cmp` printed nothing (`CMP OK`). GREEN: `Tests  5 passed | 55 skipped (60)`. No git checkout, restore or stash was used.

## Verification results

- `npx vitest run` on seam-retry-registry, seam-constants.pin, seam-citations.invariant, process-key-client, resilient-fetch.retry: 5 files, 316 passed (re-run after the final comment reflow).
- `npx tsc --noEmit`: exit 0, no output. `npm run lint`: exit 0 (0 errors; the same 4 pre-existing unused-var warnings plan 01 recorded).
- Records task: `npx vitest run src/__tests__/check-planning-hygiene.test.ts src/__tests__/verify-plan-anchors.test.ts`: 2 files, 129 passed. `npx tsx scripts/check-planning-hygiene.ts`: all rules OK. `node scripts/verify-plan-anchors.mjs --pending`: `OK: 7 plan file(s), no stale claims.`
- Acceptance greps (Task 1): `LEFT-02` in the registry test >= 1; `PostHog` in the registry >= 1; echo gate (`public_token[^.;]{0,16}lead|and the lead` over registry, registry test, client) 0 (was 6); `-w lead` in seam-constants.pin.test.ts 0 (was 3). The seam-constants.pin.test.ts diff touches only the two failure-message strings and the one comment (the comment was reflowed over three lines); no `expect(` line, subject or matcher changed.
- Acceptance greps (Task 2): `DEF-141.1-02-B` in STATE.md 0; resolved status inside the entry 1, acknowledged 0.

### audit-open `acknowledged.deferred_items`

- Before step 1: 106
- After step 3: 105 (one less). Open `counts.deferred_items` stayed 86.

## Deviations from Plan

None. Two notes:
- Commit messages carry no attribution trailer, per the project's standing rule (it takes precedence over the harness attribution reminder).
- Plan 02's line-count in the STATE counting sentence ("208 rows remain below") follows the plan text; the STATE table itself holds 105 `deferred_items` rows beside the other kinds, as before.

## Known residual

The module docstring of `analytics-service/tests/test_teaser_non_idempotent.py` still says a teaser retry doubles a lead. It is Python, no gate reads it, and it stays outside this plan's file set by the orchestrator's decision.

## CHANGELOG themes for the ship (orchestrator writes it)

`### Fixed`: the retry registry's teaser NO verdict names only the writes the path makes. `### Tests`: the `[281 / LEFT-02]` pin. The records commit (451823270) is not part of the ship PR.

## Known Stubs

None.

## Threat Flags

None. T-281-09 (only the string value changed; seam-constants pin, SC3 belt and "NO verdict dominates" cases green), T-281-10 (N10, N11), T-281-11 (records commit file list is exactly the two `.planning` paths), T-281-12 (scanner count 106 to 105 with the STATE row removed in the same commit).

## Self-Check: PASSED

- Modified files exist and are committed; commits a22be7882 and 451823270 are ancestors of HEAD.
- ROADMAP.md untouched; STATE.md changed only by the records task (one row removed, one sentence added).
