---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
plan: 01
subsystem: security-disclosure
tags: [security.txt, rfc9116, upkeep, UPKP-04]
requires: []
provides:
  - "public/.well-known/security.txt with Expires 2027-11-01T00:00:00.000Z"
  - "SECURITY-TXT-EXPIRES-01 re-booked for a 2027-10-01 renewal"
affects: [public/.well-known/security.txt, TODOS.md]
key-files:
  modified:
    - public/.well-known/security.txt
    - TODOS.md
decisions:
  - "New Expires 2027-11-01T00:00:00.000Z, renew-by 2027-10-01; the TODOS entry is rewritten in place with no lineage paragraph."
metrics:
  tasks: 2
  files: 2
status: complete
requirements: [UPKP-04]
actuals:
  tasks: 2
  commits: 1
plan_head_before: 417a270bc006b45716d1f7d33258a15654a376ea
plan_head_after: e3992a86ee881439cb281a07959626ccf7a26328
commits: 1
completed: 2026-12-08
---

# Phase 285 Plan 01: security.txt renewal Summary

Renewed `public/.well-known/security.txt` to `Expires: 2027-11-01T00:00:00.000Z` (one line changed), re-measured the four other fields against the live file first, and re-booked `SECURITY-TXT-EXPIRES-01` for 2027-10-01 in the same commit.

## Commits

| Task | Commit | Files |
|---|---|---|
| 1 (tracer) | `e3992a86e` fix(285-01): renew security.txt Expires to 2027-11-01 and re-book SECURITY-TXT-EXPIRES-01 | `public/.well-known/security.txt`, `TODOS.md` |
| 2 | none, by design (file ends byte-identical to Task 1) | |

`git show --numstat --format= e3992a86e`:
```
5	5	TODOS.md
1	1	public/.well-known/security.txt
```
One line changed in security.txt (only `Expires`), and both files are in one commit (the concurrency edge).

## Live re-measure (before the edit, 2026-12-08)

```
curl -s https://quantalyze.xyz/.well-known/security.txt -o <session-scratchpad>/p285-01/live-security.txt   -> curl exit 0
cmp <session-scratchpad>/p285-01/live-security.txt public/.well-known/security.txt                           -> cmp exit 0 (byte-identical, no differing line)
https://quantalyze.xyz/contact?topic=security            -> 200   (Contact:)
https://quantalyze.xyz/security                          -> 200   (Policy:)
https://quantalyze.xyz/.well-known/security.txt          -> 200   (Canonical:)
curl -s https://quantalyze.xyz/security | grep -a -c 'id="acknowledgments"'  -> 1   (Acknowledgments: anchor)
```

## Verification

`npx vitest run src/__tests__/security-txt.test.ts` on the renewed file: `Test Files  1 passed (1)`, `Tests  6 passed (6)`.

Acceptance greps: `2027-04-10` 0 hits in both files; `2027-03-10` 0 hits in TODOS.md; `Renew by 2027-10-01` 1 hit; heading `### SECURITY-TXT-EXPIRES-01` 1 hit (re-dated in place, not deleted). `src/__tests__/security-txt.test.ts` was not edited (`git log e3992a86e^..HEAD -- src/__tests__/security-txt.test.ts` prints nothing).

## PROOF-01 transcripts

Backup: `cp public/.well-known/security.txt <session-scratchpad>/p285-01/security.txt.bak`. Each neuter was made on the repo file from the backup, tested, then restored with `cp` and checked with `cmp` (no output, exit 0). Command each time: `npx vitest run src/__tests__/security-txt.test.ts`.

**N1, past the ceiling.** Neuter: `Expires: 2027-11-01T00:00:00.000Z` -> `Expires: 2028-06-01T00:00:00.000Z`.
- RED: `× has exactly one Expires, parseable, in the future and under a year out` / `AssertionError: expected 1843430400000 to be less than 1828218267088` / `Tests  1 failed | 5 passed (6)`
- restore: `cmp exit 0`
- GREEN: `Tests  6 passed (6)`

**N2, in the past.** Neuter: `Expires: 2027-11-01T00:00:00.000Z` -> `Expires: 2026-01-01T00:00:00.000Z`.
- RED: `× has exactly one Expires, parseable, in the future and under a year out` / `AssertionError: expected 1767225600000 to be greater than 1796682286233` / `Tests  1 failed | 5 passed (6)`
- restore: `cmp exit 0`
- GREEN: `Tests  6 passed (6)`

**N3, off the canonical host.** Neuter: `Contact: https://quantalyze.xyz/contact?topic=security` -> `Contact: https://example.invalid/contact?topic=security`.
- RED: `× Contact points at the contact page on the canonical host, topic security` / `AssertionError: expected false to be true // Object.is equality` / `Tests  1 failed | 5 passed (6)`
- restore: `cmp exit 0`
- GREEN: `Tests  6 passed (6)`

After the last restore, `git status --porcelain -- public/.well-known/security.txt` printed nothing.

## Deviations from Plan

None in substance. Two notes:
- The edit date in the TODOS heading is `2026-12-07`, from `date -u +%F` as the plan directs (the orchestrator's stated local date is 2026-12-08; UTC had not yet rolled over). The SUMMARY `completed:` date uses the orchestrator's 2026-12-08.
- The plan-head ledger file from protocol 0c was not created before the first commit; `plan_head_before` is the phase-branch HEAD the worktree was created from (`HEAD~1` of the task commit), so `commits: 1` is a measured count (`git rev-list --count 417a270bc..HEAD`).
- Running the PROOF-01 loop required putting it in a scratchpad script (`<session-scratchpad>/p285-01/proof.sh`) because the sandbox refused a long inline compound command.

## Known Stubs

None.

## Threat Flags

None. No new network endpoint, auth path or schema; T-285-01 and T-285-02 mitigations are verified above.

## Self-Check: PASSED

- `public/.well-known/security.txt` FOUND with `Expires: 2027-11-01T00:00:00.000Z`
- commit `e3992a86e` FOUND on `worktree-agent-p285-01`
