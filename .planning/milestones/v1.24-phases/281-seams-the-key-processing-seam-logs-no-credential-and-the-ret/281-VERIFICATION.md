---
phase: 281-seams-the-key-processing-seam-logs-no-credential-and-the-ret
verified: 2026-12-07T19:20:00Z
status: passed
score: 3/3 must-haves verified
verified_at_sha: a5ae8a239d1d023da108915d812c2fa330b4799b
drift_subjects:
  - src/lib/resilient-fetch.ts
  - src/lib/process-key-client.ts
  - src/lib/seam-retry-registry.ts
  - src/app/api/verify-strategy/route.seam.test.ts
  - src/lib/resilient-fetch.test.ts
  - src/lib/seam-retry-registry.test.ts
  - src/lib/seam-constants.pin.test.ts
behavior_unverified: 0
overrides_applied: 0
---

# Phase 281: SEAMS Verification Report

**Phase Goal:** A credential carried in a `/process-key` request body cannot reach a seam-level console line through the transport catch in `src/lib/process-key-client.ts`; `DEF-141.1-02-B` stops being carried as stale because the `RETRY_AUDIT_NO_FLOW_TYPES.teaser` prose names only the writes its path makes.
**Verified:** 2026-12-07 at HEAD a5ae8a239 (phase base 5633b72da)
**Status:** passed
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | A body credential cannot survive the transport-catch scrub into a seam-level console line; a test with an upstream error echoing a body credential fails first (OPSA-06) | VERIFIED | `credentialBodyValues` (`resilient-fetch.ts:2146`) derives `api_key`, `api_secret`, `passphrase`, `new_secret` values from the outgoing JSON body (any depth, case-insensitive, string values only, JSON-escaped form added, longest first, total via try/catch). It is spread beside `credentialHeaderValues` at both log sites: the core network-failure line (`resilient-fetch.ts:2841`) and the `postProcessKey` catch (`process-key-client.ts:728`, fed by the hoisted `outgoingBody`, `:542-554`). Seam case `OPSA-06` in `route.seam.test.ts` plus ten unit arms in `resilient-fetch.test.ts`. I reproduced RED on both sites (below). |
| SC-2 | The teaser prose names only the NEW strategy_verifications row and the public_token UPDATE, and no lead row; its `deferred_items` row in STATE.md is removed (LEFT-02) | VERIFIED | `seam-retry-registry.ts:248-259` says each call INSERTs a NEW strategy_verifications row, the route writes the public_token with an UPDATE onto that row, "This path writes no lead row, and no lead event is emitted on this path at HEAD". Verdict still NO. `grep DEF-141.1-02-B .planning/STATE.md` returns 0 hits. The deferred-items.md entry is set to `resolved`. The `route.ts` source has only `@audit-skip` comments and no lead write or event, so the prose is true. The ROADMAP SC-2 and REQUIREMENTS LEFT-02 carry the dated CORRECTED note: "(the lead is a PostHog event)" was false, and the shipped wording is the stricter, true form. This matches the SC's intent: no lead row named. |
| SC-3 | PROOF-01: every gate goes RED on a neutered copy with its named arm first, is restored by `cp`/`cmp`, goes GREEN, and is recorded verbatim | VERIFIED | `281-01-SUMMARY.md` records N1 to N9 and `281-02-SUMMARY.md` records N10 and N11 with the neuter edit, command, RED line, `cmp` and GREEN line. `281-REVIEW.md` fix round 2 adds N-A and N-B for the WR-07 pin. I re-ran three neuters independently (below). |

**Score:** 3/3 truths verified. No behavior-dependent truth was left presence-only: the transition under test is "scrub applied at each log site", and the seam tests drive a real upstream error through the actual call path.

### Independent Behavioral Spot-Checks and PROOF-01 Reproduction

Backups were `cp`'d to the session scratchpad, restored by `cp`, and checked with `cmp` (`CMP_OK` on all three). No git checkout, restore or stash was used. `git status` was clean afterwards.

| Neuter | Command | RED (first lines) | Restore |
|--------|---------|-------------------|---------|
| Delete `...credentialBodyValues({ body: outgoingBody }),` from `process-key-client.ts` | `npx vitest run src/app/api/verify-strategy/route.seam.test.ts -t OPSA-06` | `AssertionError: [client line] the raw api_key reached the client upstream-fetch-threw line ... Tests 1 failed \| 8 skipped (9)` | CMP_OK |
| Drop `...credentialBodyValues(requestInit)` from the core line in `resilient-fetch.ts` | same | `AssertionError: [core line] the raw api_key reached the core network-failure line ... Tests 1 failed \| 8 skipped (9)` | CMP_OK |
| Replace "This path writes no lead row, and no lead event is emitted on this path" with a NEW-lead-row sentence in `seam-retry-registry.ts` | `npx vitest run src/lib/seam-retry-registry.test.ts -t LEFT-02` | `arm (b): the verdict must say this path writes no lead row` and `arm (c2): a NEW row for the landing-page lead ... Tests 2 failed \| 3 passed \| 55 skipped (60)` | CMP_OK |

GREEN after all restores: `Test Files 3 passed (3), Tests 185 passed (185)` for the seam, registry and resilient-fetch files.

Phase test run, as requested: `npx vitest run src/app/api/verify-strategy/route.seam.test.ts src/lib/resilient-fetch.test.ts src/lib/seam-retry-registry.test.ts src/lib/seam-constants.pin.test.ts src/lib/process-key-client.test.ts src/lib/seam-log-coverage.test.ts` gave `Test Files 6 passed (6), Tests 426 passed (426)`. `npx tsc --noEmit` exited 0 with no output.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `src/lib/resilient-fetch.ts` | `credentialBodyValues`, wired at the core line | VERIFIED | Exported, substantive, called at `:2841` |
| `src/lib/process-key-client.ts` | hoisted `outgoingBody`, scrub at the catch | VERIFIED | `:542-554`, `:728` |
| `src/lib/seam-retry-registry.ts` | corrected teaser prose | VERIFIED | `:248-259` |
| tests (seam, resilient-fetch, registry, pin) | failing-first coverage | VERIFIED | all green, all reproduced RED under neuter |

### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| `postProcessKey` catch | `credentialBodyValues` | spread beside `credentialHeaderValues`, fed by the exact outgoing body | WIRED |
| core network-failure line | `credentialBodyValues` | spread beside `credentialHeaderValues`, fed by `requestInit` | WIRED |
| `route.ts` `bodyCredentials` keys | `CREDENTIAL_BODY_KEYS` | the `[281 / M1]` source-reading pin plus the live-request case | WIRED (see Gaps and Residuals) |

### Requirements Coverage

| Requirement | Source Plan | Status | Evidence |
|-------------|-------------|--------|----------|
| OPSA-06 | 281-01 | SATISFIED | SC-1 above |
| LEFT-02 | 281-02 | SATISFIED | SC-2 above |
| PROOF-01 | 281-01, 281-02 | SATISFIED | SC-3 above |

No orphaned requirements.

### Anti-Patterns Found

None blocking. No `TBD`, `FIXME` or `XXX` markers were introduced in the phase's source files that lack a reference. The 281-01 TODOS deletion (the Phase 146.2 section) is recorded in the SUMMARY for the ship's CHANGELOG `### Removed`.

### Gaps and Residuals (none blocking)

- **WR-09 (MEDIUM, booked as TODOS.md `281-BODYCRED-PIN-SHAPES`):** the `[281 / M1]` drift pin in `route.seam.test.ts` reads the `bodyCredentials` literal with a line regex. A key added in shorthand, quoted, same-line or spread form clears the `>= 3` fence unchecked against `CREDENTIAL_BODY_KEYS`. **Judgment: it does not block any success criterion.** SC-1 is about the scrub at the two transport log sites. At HEAD every credential key the teaser sends is covered, and the review measured this; the live-request case also covers a key added to `teaserContext`. WR-09 is a hardening gap in a secondary drift guard, not a live leak and not part of the SC text. It is recorded with an owner, a trigger and a compile-time-gate fix, which matches the repo's rule for MEDIUM survivors. It should stay open for the next phase touching `verify-strategy/route.ts` or the seam scrub.
- **LOW and INFO review items** (WR-01 to WR-05, IN-01 to IN-06): by repo rule they stay in `281-REVIEW.md` and are not booked.
- **Stale wording in an archive record (INFO):** `.planning/milestones/v1.16-phases/141.1-*/deferred-items.md` carries a "Resolved" line saying "the lead as a PostHog event", which WR-06/WR-08 later found false. The ROADMAP and REQUIREMENTS carry the dated correction. It is an archived record, not an SC input, and nothing reads it.
- **Python docstring residual:** `analytics-service/tests/test_teaser_non_idempotent.py` still says a teaser retry doubles a lead. It is documented in 281-02-SUMMARY as out of scope, and no gate reads it.
- **Checkbox state:** the ROADMAP phase lines are still `[ ]`. That is the `phase complete` handler's job at close, not a verification gap.

## Gaps Summary

No gaps. All three success criteria are met in the codebase at HEAD, the phase tests are 426/426 green, `tsc` is clean, and the gates I re-neutered all went RED on their named arm and returned to GREEN after a byte-exact restore.

---

_Verified: 2026-12-07_
_Verifier: Claude (gsd-verifier)_
