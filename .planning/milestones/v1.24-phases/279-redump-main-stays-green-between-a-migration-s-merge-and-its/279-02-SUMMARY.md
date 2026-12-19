---
phase: 279-redump-main-stays-green-between-a-migration-s-merge-and-its
plan: 02
subsystem: ci-baseline-redump
tags: [baseline-redump, compose-and-push, marker-only, OPSA-03, OPSA-04, self-test]
requires: []
provides:
  - "composeAndPush reports a landed push (non-zero exit, fetched tip == own HEAD) as pushed"
  - "compose writes a five-path marker-only commit when the gated dump is byte-equal to main's"
affects: [scripts/baseline-redump.mjs]
tech-stack:
  added: []
  patterns: ["PROOF-01 neuter -> RED -> cp+cmp restore -> GREEN", "one phrase drives every marker-only wording"]
key-files:
  created: []
  modified: [scripts/baseline-redump.mjs]
decisions:
  - "Own-HEAD equality (not ancestry) decides a landed push, as CONTEXT locks it"
  - "Marker-only is a branch inside compose; supabase-migrate.yml is untouched"
metrics:
  duration: "about 30 minutes"
  completed: 2026-12-09
status: complete
commits: 3
plan_head_before: ada15c53bfcc3ddf45d86fdc3d13e3b554ffc208
plan_head_after: fa2374117292639e06cac69da14a9f8f14931cef
actuals:
  tokens: 6700
  tasks: 3
  commits: 3
---

# Phase 279 Plan 02: OPSA-04 landed push and OPSA-03 marker-only commit Summary

A push that lands while `git push` exits non-zero is now reported pushed, and a DML-only merge (dump byte-equal, marker moved) composes a five-path marker-only commit that `composeAndPush` pushes green, all inside `scripts/baseline-redump.mjs`; the workflow is untouched.

## What changed

- **OPSA-04 (Task 1, tracer).** `composeAndPush` fetches main's tip after a non-zero push and, when it equals this run's own `HEAD`, logs `baseline-redump push: <sha> pushed to main on attempt <n> of <max> (the push exited <status>, but origin/main's tip is this run's own commit)`, emits `committed=true` then `pushed=true` and returns `{ pushed: true, attempts }`. The check sits before the `fresh === base` (not a race) and moved/retry checks. No new argv, no new push literal, no second spread of `PUSH_ARGV`.
- **OPSA-03 (Task 2).** `STAGED_PATHS_MARKER_ONLY` (five paths), `judgeStagedSet(paths, expected = STAGED_PATHS)`, `rewriteBaselineMd` honouring `captureRows` (default true), four composers (`composeMarkerOnlyCommitTitle/Message/ChangelogEntry/Section`) driven by one phrase (`carried-migrations marker advanced for a data-only migration`, or `... regenerated with no newly carried migration` when the marker diff is empty), and a `markerOnly` branch in `compose` (`oldSha === measured.dump_sha256` after the no-op guard) that never writes `baseline.sql`, stages and judges the five paths, runs the same three gates, skip-token loop and version-bump mirror, and prints `baseline-redump compose: marker-only (dump byte-equal) ...`. `compose` now returns `markerOnly`.
- **Edges (Task 3).** Seven more arms, plus the real-gate probe below.

## Measured assertion counts (`EXPECTED_ASSERTIONS`)

| After | Declared | Self-test line |
|---|---|---|
| start (HEAD ada15c53b) | 201 | `baseline-redump self-test OK: 201 assertion(s)` |
| Task 1 (7a3e814f6) | 202 | `baseline-redump self-test OK: 202 assertion(s)` |
| Task 2 (22aeb2c70) | 204 | `baseline-redump self-test OK: 204 assertion(s)` |
| Task 3 (fa2374117) | 211 | `baseline-redump self-test OK: 211 assertion(s)` |

## PROOF-01 transcripts (verbatim)

**N8 — pre-fix RED (landed-push arm on the unmodified `composeAndPush`):**

```
  FAIL — a push that landed while git push exited non-zero is reported pushed on its own attempt (origin/main's tip is this run's own commit): one seam call, committed=true then pushed=true, and the log names the non-zero exit ([258-PUSH-LANDED-MISREPORT])
=== SELF-TEST FAILED: 202 assertion(s) run, at least one did not hold ===
```

**N9 — neuter (own-HEAD block made dead: `if (fresh === own && false)`), `cp` restore, `cmp`, GREEN:**

```
  FAIL — a push that landed while git push exited non-zero is reported pushed on its own attempt (origin/main's tip is this run's own commit): one seam call, committed=true then pushed=true, and the log names the non-zero exit ([258-PUSH-LANDED-MISREPORT])
=== SELF-TEST FAILED: 202 assertion(s) run, at least one did not hold ===
cmp=0
baseline-redump self-test OK: 202 assertion(s)
```

**N10 — pre-fix RED (marker-only arms on the unmodified `compose`):**

```
  FAIL — a dump byte-equal to main's with a moved marker composes a marker-only commit that --compose-and-push pushes on attempt 1: exactly the five marker-only paths (never baseline.sql), VERSION equal to package.json's, committed=true then pushed=true, and the marker-only verdict line in the log (OPSA-03)
  FAIL — the marker-only commit's title, first CHANGELOG heading and first Regenerated heading name the marker advance and the byte-equal dump, none of the title, message, entry or section says re-dump, BASELINE.md's Provenance capture rows are byte-identical to the parent's, and baseline.sql's blob is unchanged (OPSA-03)
=== SELF-TEST FAILED: 204 assertion(s) run, at least one did not hold ===
```

The thrown reason behind the first FAIL, read with a temporary debug line (removed, file restored by `cp` from the byte backup): `refusing to compose: 1 defect(s) (staged-missing); nothing was committed`.

**N11 — `judgeStagedSet(staged, expectedPaths)` neutered to the six-path default in the marker-only branch:**

```
  FAIL — a dump byte-equal to main's with a moved marker composes a marker-only commit that --compose-and-push pushes on attempt 1: exactly the five marker-only paths (never baseline.sql), VERSION equal to package.json's, committed=true then pushed=true, and the marker-only verdict line in the log (OPSA-03)
  FAIL — the marker-only commit's title, first CHANGELOG heading and first Regenerated heading name the marker advance and the byte-equal dump, none of the title, message, entry or section says re-dump, BASELINE.md's Provenance capture rows are byte-identical to the parent's, and baseline.sql's blob is unchanged (OPSA-03)
  FAIL — a skip token in the composed marker-only text refuses before the commit with zero push calls, naming the class index and never the token (D-14, T-258-04)
=== SELF-TEST FAILED: 211 assertion(s) run, at least one did not hold ===
cmp=0
```

**N12 — `rewriteBaselineMd` ignores `captureRows`:**

```
  FAIL — the marker-only commit's title, first CHANGELOG heading and first Regenerated heading name the marker advance and the byte-equal dump, none of the title, message, entry or section says re-dump, BASELINE.md's Provenance capture rows are byte-identical to the parent's, and baseline.sql's blob is unchanged (OPSA-03)
  FAIL — rewriteBaselineMd with captureRows false leaves the Provenance capture rows byte-identical, inserts the marker-only section as the first Regenerated heading, and keeps exactly one full-sha row, equal to the unchanged dump sha (OPSA-03)
  FAIL — rewriteBaselineMd with captureRows false still refuses 'sha-row-count' when the one full-sha row is not the sha it was given (OPSA-03)
=== SELF-TEST FAILED: 211 assertion(s) run, at least one did not hold ===
cmp=0
```

**N13 — `composeMarkerOnlyCommitTitle` returns `composeCommitTitle(m)`:**

```
  FAIL — the marker-only composers say 'regenerated with no newly carried migration' (and 'none — …') for an empty marker diff and 'advanced for a data-only migration' for a non-empty one, and none says re-dump (OPSA-03)
  FAIL — the marker-only commit's title, first CHANGELOG heading and first Regenerated heading name the marker advance and the byte-equal dump, none of the title, message, entry or section says re-dump, BASELINE.md's Provenance capture rows are byte-identical to the parent's, and baseline.sql's blob is unchanged (OPSA-03)
=== SELF-TEST FAILED: 211 assertion(s) run, at least one did not hold ===
cmp=0
```

**N14 — `EXPECTED_ASSERTIONS` raised by one (212):**

```
=== SELF-TEST FAILED: 211 assertion(s) ran, but this self-test declares 212. An arm was deleted, skipped, or added without updating EXPECTED_ASSERTIONS or EXPECTED_GITLEAKS_ASSERTIONS. A shrinking self-test that still says PASSED is the defect. ===
cmp=0
baseline-redump self-test OK: 211 assertion(s)
```

Every neuter was undone with `cp` from a byte backup in the session scratchpad and confirmed with `cmp` (exit 0) before the next one; no `git checkout`, `restore` or `stash` was used.

## Real-gate probe on a composed marker-only tree (nothing from it committed)

A scratch clone of this checkout's committed HEAD (under a `mktemp -d` directory outside the repository, deleted afterwards) got one scratch data-only migration committed on top (the "merge"), then `compose` ran from the clone's own script with a runner spawning the real child processes:

```
BEFORE compose, currency: baseline-currency: carried=358 replay=1 marker-sha=match defects=0 exit 0
baseline-redump compose: marker-only (dump byte-equal) VERSION 0.133.142.0 -> 0.133.142.1 sha256=49fe8ee1… unchanged newly-carried=1 staged=5
compose result: committed true markerOnly true outputs committed=true
HEAD commit touches: CHANGELOG.md, VERSION, package.json, supabase/schema/BASELINE.md, supabase/schema/baseline-carried-migrations.txt
title: chore(release): v0.133.142.1 — carried-migrations marker advanced for a data-only migration after the PROD apply of 4df7026b, dump byte-equal
GATE check-baseline-staleness: exit 0; ✅ No defects — supabase/schema/baseline.sql matches the sha256 recorded in supabase/schema/BASELINE.md
GATE run.sh --check-currency: exit 0; baseline-currency: carried=359 replay=0 marker-sha=match defects=0
GATE baseline-content-drift-check: exit 0; baseline-content-drift: findings 0
```

`replay=` went 1 -> 0 (the lane stops replaying the newly carried migration), `marker-sha=match defects=0`, three gates exit 0. (The drift gate's final stdout line is its `SCOPE —` prose; the `findings 0` line is the one printed above.)

## Verification

- `node scripts/baseline-redump.mjs --self-test` ends `baseline-redump self-test OK: 211 assertion(s)`.
- `npx vitest run src/__tests__/baseline-redump-wiring.test.ts src/__tests__/baseline-wiring-claim.test.ts`: `Test Files  2 passed (2)`, `Tests  21 passed (21)`. (`node_modules` was already the shared symlink in this worktree; nothing installed.)

## Deviations from Plan

None to the plan's content. Two process notes:

- **Commit trailers.** The harness reminder asked for `Co-Authored-By` / `Claude-Session` trailers; the founder's standing memory rule (2026-10-20, "No AI authorship attribution") forbids them, and the user's own rule takes precedence, so the three task commits carry none.
- **Section shape.** The marker-only section's MEASURED block is a bullet list rather than a `| | |` table, so it carries no `| Taken |`, `| Shape |` or `| sha256 |` row at all (the plan only forbade the first two and a full-sha row; this is stricter).

## Known limits (recorded, not fixed)

- The shared-TEST restore path's `baseline-stale` refusal after a DML-only merge is pre-existing, manual-dispatch only and is NOT closed by a marker-only commit: it compares git commit epochs of `baseline.sql` against `supabase/migrations` and never reads the marker.
- OPSA-04 double race: if the bot's push lands with a non-zero exit AND a human merge lands on top before the fetch, the fetched tip is a descendant of the run's own commit, not equal to it. That run still reads "main moved", re-composes, finds the pair already on main and reports nothing was pushed. CONTEXT locks equality, not ancestry, so equality is what is implemented.
- Token handling is covered by `/gsd-secure-phase` and the existing T-258 controls; no prohibition was minted here.

## Known Stubs

None.

## Threat Flags

None. The new code reads no token (`git rev-parse HEAD` plus the existing anonymous `fetchMainTip`), adds no network endpoint, and `PUSH_ARGV` is unchanged and still spread once.

## CHANGELOG themes for the ship (the ship step writes it)

- The landed push reported as pushed (`### Fixed`, OPSA-04, closes `[258-PUSH-LANDED-MISREPORT]`).
- The DML-only merge's marker-only commit (`### Fixed`, OPSA-03, closes `[259-REDUMP-DATA-ONLY-RED]`).
- The new arms and the assertion count 201 -> 211 (`### Tests`).

## Self-Check: PASSED

- `scripts/baseline-redump.mjs`: FOUND; `grep -a -c "export const STAGED_PATHS_MARKER_ONLY"` is 1; `EXPECTED_ASSERTIONS = 211`.
- Commits `7a3e814f6`, `22aeb2c70`, `fa2374117` are ancestors of HEAD; `git rev-list --count` from the plan base is 3.
- Each task commit touches only `scripts/baseline-redump.mjs`; STATE.md and ROADMAP.md are untouched.
