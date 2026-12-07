---
phase: 281-seams-the-key-processing-seam-logs-no-credential-and-the-ret
status: secured
asvs_level: 1
block_on: high
threats_total: 13
threats_closed: 13
threats_open: 0
audited_at_sha: b0abad92c
diff_base: 5633b72da
---

# Phase 281 SEAMS: Security Verification

Method: each declared mitigation was located in the code at HEAD (`git diff 5633b72da..HEAD -- src/ TODOS.md`) rather than taken from the SUMMARYs. The four phase test files were re-run (280/280 green) and `gitleaks git --log-opts=5633b72da..HEAD` found no leaks (24 commits). Implementation files were not modified.

## Threat register: plan 281-01

| ID | Category | Severity | Disposition | Verdict | Evidence |
|----|----------|----------|-------------|---------|----------|
| T-281-01 | Information disclosure (`postProcessKey` transport catch) | high | mitigate | CLOSED | `src/lib/process-key-client.ts:728` spreads `credentialBodyValues({ body: outgoingBody })` after the header values into `scrubSeamError` on the `/process-key upstream fetch threw:` line; `outgoingBody` is hoisted and assigned in the `try` (`:542-554`). Seam case `OPSA-06` in `route.seam.test.ts` asserts the client line separately (VERIFICATION reproduced RED when the spread is removed). |
| T-281-02 | Information disclosure (`resilientFetch` network-failure line, all body-credential callers) | high | mitigate | CLOSED | `src/lib/resilient-fetch.ts:2841` passes `[...credentialHeaderValues(requestInit), ...credentialBodyValues(requestInit)]`. Key list `CREDENTIAL_BODY_KEYS` (`api_key`, `api_secret`, `passphrase`, `new_secret`) matched via `key.toLowerCase()`, any depth. Core-line seam arm plus `resilient-fetch.test.ts` unit arms. |
| T-281-03 | Information disclosure (JSON-escaped form) | medium | mitigate | CLOSED | `credentialBodyValues` adds `JSON.stringify(value).slice(1, -1)` when it differs from the raw value. Escaped unit arms present. |
| T-281-04 | Information disclosure (fragments from a shorter value applied first) | medium | mitigate | CLOSED, with a caveat | Longest-first sort inside the body set; header values before body values at both sites. Review WR-02/WR-03 (LOW, below the block threshold) record that header-first is not a global longest-first sort and that no test pins the header/body order. No exploit path today: the public caller cannot know the header credentials. Not a blocker. |
| T-281-05 | Denial of service (helper throwing in a catch) | medium | mitigate | CLOSED | Whole body wrapped in `try/catch`; non-string body returns `[]`; unparseable body returns `[]`. Totality arms present. WR-05 (LOW) notes the stack-exhaustion fallback is key-order dependent: it still never throws, and only the sender's own credentials are affected. |
| T-281-06 | Repudiation (over-redaction destroys the syscall token) | medium | mitigate | CLOSED | `scrubSeamString` preserve-token notice is unchanged; every phase arm asserts `ECONNREFUSED` survives on the same line. WR-04 (LOW) records that a 1 to 2 character body value can still erase the token, which is a sender-chosen self-inflicted loss with no credential leak. |
| T-281-07 | Tampering (hoisting changes wire bytes) | medium | mitigate | CLOSED | `process-key-client.ts:542-554`: the same `JSON.stringify({flow_type, source, context})` string is assigned to `outgoingBody` and passed as `body: outgoingBody`; key order and content are identical to the removed inline literal (the diff is a pure move). The pre-existing 146.2 / R2 WIRE SIDE case is in the green 280/280 run. |
| T-281-08 | Information disclosure (fixtures read as real keys) | low | mitigate | CLOSED | `gitleaks git --config .gitleaks.toml --log-opts=5633b72da..HEAD`: "no leaks found", 24 commits. |
| T-281-SC | Tampering (package installs) | low | accept | CLOSED (accepted) | `git diff 5633b72da..HEAD --stat -- package.json package-lock.json` is empty. No dependency added. Acceptance recorded in the plan register and in this file. |

## Threat register: plan 281-02

| ID | Category | Severity | Disposition | Verdict | Evidence |
|----|----------|----------|-------------|---------|----------|
| T-281-09 | Tampering (`RETRY_AUDIT_NO_FLOW_TYPES` teaser verdict) | high | mitigate | CLOSED | `seam-retry-registry.ts`: the `teaser` key remains in `RETRY_AUDIT_NO_FLOW_TYPES` as a non-empty string; `RETRY_SAFE_FLOW_TYPES` has no `teaser` entry. The `seam-constants.pin.test.ts` diff changes only message strings and one comment; the `.toBe(1)` / `.toBe(3)` assertions (`:487-491`) are intact and green. |
| T-281-10 | Repudiation (audit prose misstates writes) | low | mitigate | CLOSED | `[281 / LEFT-02]` describe in `seam-retry-registry.test.ts` pins the runtime value; prose names the NEW strategy_verifications INSERT, the public_token UPDATE onto that row, no lead row, and no lead event at HEAD. VERIFICATION reproduced RED under neuter. |
| T-281-11 | Tampering (records change reaching the ship branch) | low | mitigate | CLOSED | Records commit `451823270` is `.planning`-only (STATE.md and the 141.1 `deferred-items.md`). The ship-planning filter is a ship-time control and is not part of this audit. |
| T-281-12 | Repudiation (item still carried) | low | mitigate | CLOSED | `grep -c DEF-141.1-02-B .planning/STATE.md` returns 0; the source entry in `deferred-items.md` carries `status: resolved`. |
| T-281-SC | Tampering (package installs) | low | accept | CLOSED (accepted) | No package files changed (see above). |

## Accepted risks log

| ID | Risk | Rationale |
|----|------|-----------|
| T-281-SC (plans 01 and 02) | Supply-chain exposure from package installs | Neither plan installs a package; verified by an empty diff of `package.json` and `package-lock.json`. |

## Unregistered flags

Both SUMMARYs declare `## Threat Flags: None`. No unmapped attack surface was added. Review findings carried as residual, non-blocking items (all below the `high` block threshold, none counted in `threats_open`):

| Item | Severity | Disposition |
|------|----------|-------------|
| WR-09 / `281-BODYCRED-PIN-SHAPES` | medium | OPEN, non-blocking. Booked in `TODOS.md` (line 2530) with owner, trigger and fix. The M1 drift pin misses a new credential key added in a non-`key: value` shape. No live leak: every credential key the teaser sends today is scrubbed (the `credentialBodyValues` key list covers the route's `bodyCredentials`). |
| WR-01 to WR-05 | low | Hardening notes in `281-REVIEW.md`; not booked, per the repo rule for LOW findings. |
| IN-05 (teaser email PII inlined in the same channel, unscrubbed) | info | Out of OPSA-06's credential scope; noted for the founder in the review. |

## Verdict

SECURED. 13 of 13 register entries are closed (11 mitigate verified in code or records, 2 accepted and recorded). `threats_open: 0` at `block_on: high`. One medium test-pin gap (WR-09) is open but non-blocking and tracked in `TODOS.md`.
