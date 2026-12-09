---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
verified: 2026-12-09T00:00:00Z
status: passed
score: 4/4 must-haves verified
verified_at_sha: 3a3eefe16b8b768752d94e8dd1c03aac1b54986e
drift_subjects:
  - eslint.config.mjs
  - public/.well-known/security.txt
  - .github/dependabot.yml
  - src/lib/upstash-ratelimit.pin.test.ts
  - src/lib/ratelimit.ts
  - src/lib/ratelimit.test.ts
  - src/lib/resilient-fetch.ts
  - src/lib/storage/cross-tab.ts
  - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
  - src/app/(dashboard)/discovery/layout.tsx
  - src/app/(dashboard)/recommendations/page.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/ConnectKeyStep.tsx
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "`npm run lint` exits 0 (SC-1 / LINT-01)"
    status: resolved
    reason: "ESLint over src/ reports 0 errors (4 pre-existing no-unused-vars warnings in files this phase did not touch), but the full `npm run lint` script exits 1 at HEAD. Its `check-planning-hygiene` step fails on 2 violations (SCRATCH-HOME-PATH and LOCAL-USERNAME) at 285-REVIEW-r3.md line 64: the round-3 review quotes an agent scratchpad path that contains the local home-directory username in a tracked file of a public repo. Round 3 was written after the plan-08 lint check, so no SUMMARY saw it."
    artifacts:
      - path: ".planning/phases/285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he/285-REVIEW-r3.md"
        issue: "line 64 holds the dash-mangled local home path to the scratchpad `r3` copy of @upstash/ratelimit"
    missing:
      - "Replace the path on line 64 of 285-REVIEW-r3.md with a placeholder (`<scratchpad>/r3/node_modules/@upstash/ratelimit`), then re-run `npm run lint` and confirm exit 0"
      - "Check the other 285-REVIEW*.md files for the same pattern (the check names only r3:64 at HEAD)"
---

# Phase 285: UPKEEP Verification Report

**Phase Goal:** `eslint-config-next` moves to 16.4.2 or later with every flagged `src/` site fixed rather than any rule downgraded. `@upstash/ratelimit` is unpinned from 2.0.8, or keeps its pin with a reason measured against the real service. `security.txt` gets a fresh `Expires`; UPKP-04 closes the current instance only.
**Verified:** 2026-12-09 at `907836afdbc7e5a17e0eca7c73c0e54ad7091ec3` (branch `phase-285-upkeep`)
**Status:** gaps_found (one gap, a one-line documentation fix; every code-level criterion holds)
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC-1 (LINT-01): `eslint-config-next` >= 16.4.2 with react-hooks 7.1.x, `npm run lint` exits 0 because sites were fixed, severities unchanged | FAILED (one gap) | Versions are right and the ESLint step is clean. The full `npm run lint` script exits 1 (detail below). |
| 2 | SC-2 (UPKP-03): `@upstash/ratelimit` unpinned or kept with a measured reason, per the dated ROADMAP note | VERIFIED | 2.2.4 installed and locked, ignore removed, pin test passes (detail below). |
| 3 | SC-3 (UPKP-04): `security.txt` Expires under a year, fields re-measured | VERIFIED | `Expires: 2027-11-01T00:00:00.000Z`, 327 days after 2026-12-09 and under the 2027-12-09 ceiling. |
| 4 | SC-4 (PROOF-01): every gate relied on was neutered RED, restored from a byte backup, and GREEN, recorded in the SUMMARYs | VERIFIED | Present in all 8 SUMMARYs (detail below). |

**Score:** 3/4 truths verified.

### SC-1 / LINT-01 measurements

| Check | Result |
|-------|--------|
| `node_modules/eslint-config-next` | 16.5.0; `package.json` has the exact pin `"eslint-config-next": "16.5.0"`; `package-lock.json` root entry 16.5.0 |
| `node_modules/eslint-plugin-react-hooks` | 7.1.1 in `node_modules` and in the lockfile (7.1.x) |
| `eslint.config.mjs` vs base `7c6362819` | `git diff --stat 7c6362819 HEAD -- eslint.config.mjs` prints nothing. Byte-identical, so every rule severity is unchanged. |
| ESLint pass of `npm run lint` (`eslint --no-cache src/`) | 0 errors, 4 warnings. The warnings are `no-unused-vars` in `MetricsColumn.tsx`, `composite-read-path.ts` and `queries.stale-analytics-detail.test.ts`; none of the three is in the phase diff. |
| New suppressions in `git diff 7c6362819 HEAD -- src` | None. The only added line containing `eslint-disable` is the existing `react-hooks/exhaustive-deps` directive in ScenarioComposer, moved with the effect it guards (same rule, same text). The same diff removes 4 such lines. The `src/` total fell from 7c636's count, and BridgeDrawer, CsvUploadStep and StrategyTable no longer carry one. |
| Zero-delay timers added in the phase diff | None (`setTimeout(…, 0)`, `queueMicrotask` and `requestAnimationFrame` all absent from added lines) |
| `npx tsc --noEmit` | exit 0 |
| Key tests | 7 files, 676 tests passed. Files: `security-txt`, `upstash-ratelimit.pin`, `ratelimit`, ConnectKeyStep, ScenarioComposer, discovery `layout` and recommendations `page.attestation-gate`. Run with `--testTimeout=120000`. |
| `TODOS.md` | `[DEPS-REACT-HOOKS-7.1-LINT]` deleted (diff confirms); no other tracked non-planning file cites it |

**The gap.** `npm run lint` is `eslint --no-cache src/ && tsx scripts/check-admin-route-manifest.ts && tsx scripts/check-route-contract.ts && tsx scripts/check-planning-hygiene.ts && …`. At HEAD the third `tsx` step prints `[check-planning-hygiene] 2 violation(s)`, so the script exits 1 and the later steps never run (`check-canonical-domain`, `check-demo-credential-digests`). Both violations are the same line, `285-REVIEW-r3.md:64`, where the review's mutation-evidence section writes out the scratchpad path. The 285-08 SUMMARY records the lint as exit 0 because round 3 did not exist yet. The roadmap wording is "`npm run lint` exits 0", so the criterion is not met at HEAD until the path is replaced. This is not a src/ defect and needs no code change.

Two items for the ship, not gaps:
- The `package-lock.json` diff is larger than the eslint-config-next bump (14 optional-peer entries removed, 59 `dev`/`devOptional` flag edits, a root-version re-sync). 285-08 attributes all of it to npm 11.11 by a control run on the old package.json. `npm ci` was proven on Node 25 only; CI uses Node 22, so the first CI run is the proof.
- The review round fixes and later rebases mean the lockfile must be regenerated, not merged, when PR-B and PR-C land (285-08 ship notes).

### SC-2 / UPKP-03: graded against the 2026-12-07 ROADMAP note

| Check | Result |
|-------|--------|
| `@upstash/ratelimit` | 2.2.4 in `node_modules` and the lockfile; `package.json` `^2.2.4` |
| `@upstash/redis` | 1.41.1 in `node_modules` and the lockfile; `package.json` `^1.41.1`; it is the declared peer of ratelimit 2.2.4 |
| `.github/dependabot.yml` | npm ignore block gone (`git diff 7c6362819 HEAD --stat` shows 6 deletions); `grep -i upstash` finds nothing; the pip `rpyc` `versions: [">=6"]` ignore is kept |
| `TODOS.md` | `UPSTASH-RATELIMIT-KEY-LOCKING-01` deleted in full (Rule b) |
| Wire-form pin | `src/lib/upstash-ratelimit.pin.test.ts` (343 added lines) passes; it is fetch-stubbed and covers the host-gated shebang on `.upstash.io` and `.kv.vercel-storage.com`, plain EVAL on localhost, and the timeout, cacheBlock and reset answers |
| Lane | `frontend-seam-redis` is unchanged and ran green locally on 2.2.4 (7 of 7), recorded in the 285-02 SUMMARY as NOT exercising the flag (client is `http://localhost:8079`, which fails the host gate). The lane was neither skipped nor relaxed. |
| Upstash read | CONTEXT and the ROADMAP note record `{"result":1}` for the flagged and control EVAL against a real Upstash instance. It is the local env's instance, and that it is PROD's exact instance is not independently confirmed. |

Grade: VERIFIED against the SC-2 note. The note replaced "move the lane to a Redis that accepts it" with the shipped-branch close (ship 2.2.4, remove the ignore, pin the host-gated wire form, record the lane as not exercising the flag), and that is what the repo contains. The residual risk is the one the note names: the flag is accepted by a real Upstash instance, not proven for PROD's instance. The pin test, not the lane, is the evidence for the wire form. The first PROD request after deploy is the only thing that closes that residue, and the limiter is fail-open on a store error, so a refusal would show as a recorded timeout/error and not as a hard failure. This is an accepted, documented caveat, not a gap.

### SC-3 / UPKP-04

- `public/.well-known/security.txt` carries `Expires: 2027-11-01T00:00:00.000Z`; today is 2026-12-09, so it is 327 days ahead (under 365).
- Fields vs the live file at `https://quantalyze.xyz/.well-known/security.txt` (fetched 2026-12-09): `Contact`, `Preferred-Languages`, `Canonical`, `Policy` and `Acknowledgments` are byte-equal. `Expires` differs, as expected until the deploy (live still says 2027-04-10). `Contact` and `Policy` URLs both return HTTP 200.
- `security-txt.test.ts`: 6 of 6 pass. My own neuter (`2027-11-01` to `2028-06-01`) went RED on "has exactly one Expires, parseable, in the future and under a year out" (`expected 1843430400000 to be less than 1828376720929`), then restored from a byte backup (`cmp` silent) and went GREEN (6 of 6). `git status` clean afterwards.
- `TODOS.md` `SECURITY-TXT-EXPIRES-01` is re-booked, not deleted: heading now names 2027-11-01, the trigger is "Renew by 2027-10-01".

### SC-4 / PROOF-01

| Plan | Gates neutered | RED recorded | Restore | GREEN recorded |
|------|----------------|--------------|---------|----------------|
| 285-01 | security-txt ceiling, past date, off-host Contact (N1 to N3) | yes, named arm and assertion | `cp`, `cmp` exit 0 | 6 of 6 |
| 285-02 | pin on pre-fix 2.0.8 (N1), host suffix (N2), flag letter (N3), timeout reason (N4), cacheBlock reason (N5), reset wildcard (N6), probe that vitest loads `dist/index.js` | yes, first arm named | `cp`, `cmp` exit 0, both dist files `cmp`ed to the tarball | yes |
| 285-03 | citation guard allowlist target (N6), timeout-posture arm (N7); negative-grep baselines 1 to 0 | yes | `cp`, `cmp` exit 0 | yes |
| 285-04 | pre-fix harness 19 errors; ref-write lint neuter (N1); behaviour neuters N2a/N2b | yes. N2a (peer-rank keying) was NOT RED and is recorded plainly; N2b RED | `cp`, `cmp` | yes |
| 285-05 | pre-fix 16 errors; `Date.now()` lint neuter (N1); N2b `res.ok` guard | yes. N2 (`await load()`) and N3 (latest-wins) NOT RED, recorded plainly | `cmp=0` | yes |
| 285-06 | pre-fix 10 errors; lint neuter (N1); CsvUploadStep clobber guard (N2) | yes | `cp`, `cmp` exit 0 | yes |
| 285-07 | pre-fix 24 errors; cross-tab lint neuter (N1); discovery layout gate (N2) | yes | `cp`, `cmp` exit 0 | yes |
| 285-08 | real eslint on a ref-write (N1), severity gate with a `warn` downgrade (N2), suppression gate with an added directive (N3) | yes, verbatim | `cp`, `cmp` silent | yes |

Every SUMMARY has the four parts for each gate it relies on, and nothing in the repo was restored with `git checkout`, `restore` or `stash`. Honest notes the SUMMARYs record themselves: three behaviour pins (peer-rank keying in ScenarioComposer, `await load()` and handler-path latest-wins in AllocatorMatchQueue) were found unpinned and are recorded as such, not hidden. The phase's review rounds then added tests (ScenarioComposer.test.tsx +75, ConnectKeyStep.test.tsx +53, the recommendations attestation-gate test, the discovery layout test), all of which pass above.

### Anti-patterns and reviews

- `285-REVIEW-r3.md` status `clean` (no MEDIUM or above). It is the file that carries the hygiene violation, which is a documentation defect and not a code finding.
- No `TBD`, `FIXME`, `XXX` introduced in the phase's `src/` diff that lacks an issue reference was found by the suppression and debt greps recorded in 285-08; I did not re-scan every file beyond the added-line greps above.
- Environment facts, unchanged and not counted against the phase: the 2 float-digit failures in `src/lib/factsheet/compute.conventions.test.ts` (file not touched by the phase; main's CI on Node 22 is green) and the subprocess-timeout tests that pass with `--testTimeout=120000` (285-08 records both).

### Requirements Coverage

| Requirement | Status | Evidence |
|-------------|--------|----------|
| LINT-01 | BLOCKED until the gap closes | Versions, severities, suppressions, TODOS all correct; `npm run lint` exits 1 on `285-REVIEW-r3.md:64` |
| UPKP-03 | SATISFIED (shipped branch, per the ROADMAP note) | 2.2.4, ignore removed, pin test, lane green and recorded as not exercising the flag, TODOS entry deleted |
| UPKP-04 | SATISFIED (current instance) | Expires 2027-11-01, fields re-measured, entry re-booked for 2027-10-01 |
| PROOF-01 | SATISFIED for this phase | Section above; milestone-wide closure remains with the v1.24 audit |

## Gaps Summary

One gap, one line. `npm run lint` does not exit 0 at HEAD because the round-3 review file quotes a scratchpad path containing the local username, and `check-planning-hygiene` (part of the lint script) refuses it on a public repo. Replace the path on line 64 of `285-REVIEW-r3.md` with a placeholder and re-run `npm run lint`; no code change is involved. After that, the phase meets all four success criteria. Because `.planning/` is stripped from the ship branch, the PR would not carry the violation, but the phase branch's own lint is red and the roadmap criterion is stated as the script's exit status.

---

_Verified: 2026-12-09_
_Verifier: Claude (gsd-verifier)_


## Gap closure (orchestrator, 2026-12-09)

The single gap was the hygiene violation at `285-REVIEW-r3.md` line 64: a scratchpad path that carried the local username. It was replaced with `<session-scratchpad>` in commit `3a3eefe16`, and the path appears in no other `285-*` file.

Re-measured at `3a3eefe16`:
- `npm run lint`: exit 0. ESLint `0 errors, 4 warnings`, the same 4 pre-existing `no-unused-vars` warnings. `check-planning-hygiene` OK, and all 5 tsx checks OK.

SC-1 is therefore VERIFIED and the score is 4/4.

Correction to the lockfile ship note above. When 285-08 was merged into the phase branch, the lockfile was regenerated with npm 10.9.2 (CI's Node 22 toolchain), on top of the ratelimit bump. That regeneration removes none of the 14 optional-peer entries and makes none of the 59 `dev` flag edits. The diff is the eslint-config-next 16.5.0 set (react-hooks 7.1.1, babel 7.29.17/18, browserslist family) plus the root version re-sync. Each ship PR re-derives its own lockfile slice from fresh `origin/main`.
