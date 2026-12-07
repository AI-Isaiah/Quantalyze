---
phase: 281-seams-the-key-processing-seam-logs-no-credential-and-the-ret
plan: 01
subsystem: seam
tags: [security, redaction, resilient-fetch, process-key, opsa-06]
requires: []
provides:
  - credentialBodyValues (body-credential derivation, exported from src/lib/resilient-fetch.ts)
  - both /process-key transport log lines scrub header values then body values
affects: [src/lib/resilient-fetch.ts, src/lib/process-key-client.ts]
tech-stack:
  added: []
  patterns: ["derive, never declare", "header values before body values", "longest-first candidate order"]
key-files:
  created: []
  modified:
    - src/lib/resilient-fetch.ts
    - src/lib/process-key-client.ts
    - src/app/api/verify-strategy/route.seam.test.ts
    - src/lib/resilient-fetch.test.ts
    - TODOS.md
key-decisions:
  - "Two helpers spread at each call site, header values first (the B2 case sends one-character body credentials that would otherwise split the tenant claim)."
  - "credentialBodyValues sorts longest first so a short credential inside a long one cannot leave fragments."
  - "outgoingBody hoisted as let, assigned as the first statement inside the try (JSON.stringify can throw, postProcessKey never throws)."
requirements-completed: [OPSA-06]
status: complete
commits: 2
plan_head_before: bb924ca47811a3f3bc48b8ff6303f327b8aa9fb4
plan_head_after: 3724f249edeb7b0cf0dfe73ef6246ff27f8a7b2d
actuals:
  tokens: 60000
  tasks: 2
  commits: 2
completed: 2026-12-07
---

# Phase 281 Plan 01: Body credentials scrubbed from both /process-key transport log lines Summary

`credentialBodyValues` derives `api_key`, `api_secret`, `passphrase` and `new_secret` from the JSON body the seam is actually sending (any depth, case-insensitive, string values only, JSON-escaped form added, longest first, total), and both transport log lines (the core's network-failure line and the `postProcessKey` catch) now scrub header values then body values, with ECONNREFUSED surviving on both.

## Commits

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | d5d9a4ceb | helper, both call sites, hoisted `outgoingBody`, failing-first seam case |
| 2 | 3724f249e | ten unit arms (helper + core line via `encrypt-key`), TODOS entry deleted |

## Deleted TODOS entry (for the ship's CHANGELOG `### Removed`)

The whole `## Phase 146.2 — recorded deferrals (logged 2026-08-19)` section of `TODOS.md` (heading, italic preamble, and its single entry): "`process-key-client.ts` transport catch: a TRAP-1-shaped error could inline BODY credentials into a seam-level CONSOLE line". The next section (SECOND PASS, 2026-08-20) is byte-identical. References to the deleted text remain only in `.planning/REQUIREMENTS.md` and the milestone-archived `146.2-06-SUMMARY.md` (records, not the ship branch).

CHANGELOG themes for the orchestrator: `### Security` (no body credential on either transport line, every seam caller), `### Tests` (seam case plus ten unit arms), `### Removed` (the entry above).

## PROOF-01 transcripts

Fixture literals are truncated here (`AK_LIVE_…`) on purpose: this file is not gitleaks-allowlisted. The full values are in `route.seam.test.ts`.

### N1 — seam case RED on the UNMODIFIED production files (before any production edit)

Command: `npx vitest run src/app/api/verify-strategy/route.seam.test.ts -t "OPSA-06"`

RED line (names the core line, as the plan predicted since the core logs first):
```
AssertionError: [core line] the raw api_key reached the core network-failure line: expected '[resilient-fetch] process-key-sync: n…' not to contain 'AK_LIVE_…'
```
The received line showed the whole request body inlined, all three credentials in the clear.

After the fix the same command: `Tests  1 passed | 6 skipped (7)`.

### N2 — client site back to header-only

Edit (src/lib/process-key-client.ts): deleted the line `...credentialBodyValues({ body: outgoingBody }),` from the catch's scrub argument.
Command: `npx vitest run src/app/api/verify-strategy/route.seam.test.ts -t "OPSA-06"`
RED:
```
AssertionError: [client line] the raw api_key reached the client upstream-fetch-threw line: expected '[verify-strategy] /process-key upstre…' not to contain 'AK_LIVE_…'
      Tests  1 failed | 6 skipped (7)
```
Restore: `cp` from byte backup, `cmp` printed nothing (`CMP OK`). GREEN: `Tests  1 passed | 6 skipped (7)`.

### N3 — core site back to header-only

Edit (src/lib/resilient-fetch.ts): `scrubSeamError(err, [...credentialHeaderValues(requestInit), ...credentialBodyValues(requestInit)])` became `scrubSeamError(err, [...credentialHeaderValues(requestInit)])`.
Command A: `npx vitest run src/app/api/verify-strategy/route.seam.test.ts -t "OPSA-06"`
```
AssertionError: [core line] the raw api_key reached the core network-failure line: expected '[resilient-fetch] process-key-sync: n…' not to contain 'AK_LIVE_…'
      Tests  1 failed | 6 skipped (7)
```
Command B: `npx vitest run src/lib/resilient-fetch.test.ts -t "OPSA-06"`
```
AssertionError: OPSA-06 core-line arm: the api_key reached the core network-failure line: expected '[resilient-fetch] encrypt-key: networ…' not to contain 'test-only-fake-api-key-aaaa'
      Tests  1 failed | 9 passed | 106 skipped (116)
```
Restore: `cmp` clean. GREEN (both files, `-t OPSA-06`): `Tests  11 passed | 112 skipped (123)`.

### N4 — escaped form dropped

Edit: removed `if (escaped !== value) found.add(escaped);`.
Command: `npx vitest run src/lib/resilient-fetch.test.ts -t "OPSA-06"`
```
AssertionError: OPSA-06 escaped-form arm: the JSON-escaped form is missing, so an error inlining the serialized body would carry it: expected [ Array(1) ] to include 'test-only-fake-\"quoted\"-back\\slash…'
AssertionError: OPSA-06 core-line arm: the api_secret (escaped form) reached the core network-failure line: expected '[resilient-fetch] encrypt-key: networ…' not to contain 'test-only-fake-\"quoted\"-back\\slash…'
      Tests  2 failed | 8 passed | 106 skipped (116)
```
Restore: `cmp` clean. GREEN: `Tests  10 passed | 106 skipped (116)`.

### N5 — `passphrase` off the closed list

Edit: removed the `"passphrase",` member of `CREDENTIAL_BODY_KEYS`.
Command: `npx vitest run src/app/api/verify-strategy/route.seam.test.ts -t "OPSA-06"`
```
AssertionError: [core line] the raw passphrase reached the core network-failure line: expected '[resilient-fetch] process-key-sync: n…' not to contain 'PPH_LIVE_…'
      Tests  1 failed | 6 skipped (7)
```
Restore: `cmp` clean. GREEN: `Tests  1 passed | 6 skipped (7)`.

### N6 — longest first removed

Edit: `return [...found].sort((a, b) => b.length - a.length);` (inside the try) became `return [...found];`.
Command: `npx vitest run src/lib/resilient-fetch.test.ts -t "OPSA-06"`
```
AssertionError: OPSA-06 longest-first arm: the longer credential must be applied first: expected 'test-only-fake-mid-part' to be 'test-only-fake-before-test-only-fake-…' // Object.is equality
      Tests  1 failed | 9 passed | 106 skipped (116)
```
Restore: `cmp` clean. GREEN: `Tests  10 passed | 106 skipped (116)`.

### N7 — totality removed

Edit: the catch became `} catch (e) { throw e; ... }` (a one-edit equivalent of deleting the single try/catch; the unreachable return below it is left in place).
Command: `npx vitest run src/lib/resilient-fetch.test.ts -t "OPSA-06"`
```
AssertionError: OPSA-06 totality arm (unparseable body): the helper threw inside what is always a catch block: expected [Function] to not throw an error but 'SyntaxError: Unexpected token \'o\', …' was thrown
      Tests  1 failed | 9 passed | 106 skipped (116)
```
Restore: `cmp` clean. GREEN: `Tests  10 passed | 106 skipped (116)`.

### N8 — case-insensitive key match removed

Edit: `CREDENTIAL_BODY_KEYS.includes(key.toLowerCase())` became `CREDENTIAL_BODY_KEYS.includes(key)`.
Command: `npx vitest run src/lib/resilient-fetch.test.ts -t "OPSA-06"`
```
AssertionError: OPSA-06 upper-cased-key arm: the key match must be case-insensitive: expected [] to deeply equal [ 'test-only-fake-api-key-aaaa' ]
      Tests  1 failed | 9 passed | 106 skipped (116)
```
Restore: `cmp` clean. GREEN: `Tests  10 passed | 106 skipped (116)`.

### N9 — empty-string skip removed

Edit: dropped the `value.length > 0` conjunct.
Command: `npx vitest run src/lib/resilient-fetch.test.ts -t "OPSA-06"`
```
AssertionError: OPSA-06 empty-string arm: an empty value was collected: expected [ Array(2) ] to not include ''
      Tests  1 failed | 9 passed | 106 skipped (116)
```
Restore: `cmp` clean. GREEN: `Tests  10 passed | 106 skipped (116)`.

Every neuter went RED with its named arm; no arm was vacuous. All backups were outside the repo (session scratchpad); no git checkout, restore or stash was used. `git diff --stat 34c9a16e7 -- src/lib/resilient-fetch.ts src/lib/process-key-client.ts` shows only Task 1's commit.

## Verification results

- Seam file + process-key-client + resilient-fetch tests: 3 files, 177 passed (Task 1).
- Census files (seam-log-coverage, resilient-fetch.wiring, seam-citations.invariant, critical-regressions): 4 files, 347 passed.
- Wider set (`src/lib/seam-`, resilient-fetch, process-key-client, analytics-client, verify-strategy, api/keys, api/strategies, critical-regressions): 55 files, 2530 passed.
- `npx tsc --noEmit`: exit 0, no output.
- `npm run lint`: 0 errors; 4 pre-existing unused-var warnings in unrelated files (`MetricsColumn.tsx`, `composite-read-path.ts`, `queries.stale-analytics-detail.test.ts`); every check script OK.
- `git rev-list --count origin/main..HEAD`: 7. `gitleaks git . --config .gitleaks.toml --log-opts=origin/main..HEAD`: 7 commits scanned, no leaks found (.gitleaks.toml unchanged).
- Acceptance greps: `export function credentialBodyValues` 1; non-comment `credentialBodyValues(requestInit)` in resilient-fetch.ts 1; non-comment `credentialBodyValues(` in process-key-client.ts 1; `outgoingBody` in process-key-client.ts 5; `OPSA-06` in both test files; seam test `git diff --numstat 34c9a16e7` = `82 0` (additions only).

## Deviations from Plan

None - plan executed as written. Two notes:

- `credentialBodyValues`' catch arm re-sorts what was collected before the throw. That is the same single try/catch the plan prescribes (no inner guard); the sort of strings cannot throw.
- Commit messages carry no attribution trailer, per the project's standing rule (it takes precedence over the harness attribution reminder).

## Known Stubs

None.

## Threat Flags

None. The plan's register T-281-01 to T-281-08 is covered: T-281-01 (N2), T-281-02 (N3, N8), T-281-03 (N4), T-281-04 (N6 plus header-first order, B2 case green unedited), T-281-05 (N7), T-281-06 (ECONNREFUSED asserted on every line), T-281-07 (146.2 / R2 WIRE SIDE case green unedited), T-281-08 (fake fixtures, gitleaks clean).

## Self-Check: PASSED

- src/lib/resilient-fetch.ts, src/lib/process-key-client.ts, src/app/api/verify-strategy/route.seam.test.ts, src/lib/resilient-fetch.test.ts, TODOS.md: modified and committed.
- Commits d5d9a4ceb and 3724f249e are ancestors of HEAD.
- STATE.md and ROADMAP.md untouched.
