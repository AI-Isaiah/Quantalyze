# Phase 281: SEAMS — the key-processing seam logs no credential, and the retry registry claims only the writes it makes - Context

**Gathered:** 2026-12-07
**Status:** Ready for planning

<domain>
## Phase Boundary

Two small seam corrections, both in `src/lib`:

1. OPSA-06. A credential carried in a `/process-key` request BODY (the teaser's raw exchange `api_key`, `api_secret` and `passphrase`, sent in `context`) cannot reach a seam-level console line through the transport catch of `postProcessKey` in `src/lib/process-key-client.ts`. Today that catch scrubs with `scrubSeamError(message, credentialHeaderValues({ headers: outgoingHeaders }))`: env secrets plus header credentials, and nothing from the body. An undici-shaped error that inlines the body (TRAP-1 shape) writes the raw credential to the log.
2. LEFT-02. `RETRY_AUDIT_NO_FLOW_TYPES.teaser` in `src/lib/seam-retry-registry.ts` (measured at line 252 on 2026-12-07) says each teaser call writes "a NEW strategy_verifications row plus a NEW public_token and a NEW lead" and that "a retry double-mints all three". Traced at HEAD: the SV row is a real INSERT; the `public_token` is an UPDATE onto that same row (`src/app/api/verify-strategy/route.ts`, the `.update({ public_token })` call); the lead is a PostHog event (ADR-0023 §3), not a DB row. The teaser path is still live, so the prose is corrected, not deleted. The `deferred_items` row for `DEF-141.1-02-B` in `.planning/STATE.md` (line 370) is removed in the same change.

Out of scope: any change to what the seam sends, to the retry verdicts themselves, or to the Sentry capture path (the route's `perRequestSecrets` already covers that channel).

</domain>

<decisions>
## Implementation Decisions

### Decided autonomously
- [Credential derivation] Q: "Derive body credentials, or assert no credential-shaped key is in the body?" → Selected: "Derive. The teaser MUST send api_key/api_secret/passphrase in the body, so an assertion would refuse the product's own working path; deriving is the only option that keeps the teaser working." — cheap to undo: one helper and two call sites.
- [Credential derivation] Q: "Where does the body derivation live?" → Selected: "In `src/lib/resilient-fetch.ts`, beside `credentialHeaderValues`, exported, as one definition of 'which outgoing body keys are credentials'. Both log sites that today pass `credentialHeaderValues(...)` (the process-key-client transport catch and the core's network-failure line in `resilientFetch`) take header values plus body values. The core line has the identical hole for every resilientFetch caller that sends credentials in the body (validate-and-encrypt, analytics-client validate/encrypt), so fixing only the process-key-client site would be an instance fix of a class defect." — cheap to undo: two call sites revert to the header-only helper.
- [Credential derivation] Q: "Which body keys count as credential-shaped?" → Selected: "A closed list: `api_key`, `api_secret`, `passphrase`, `new_secret` (the rotate-secret body). Matched case-insensitively on object keys at any depth of the parsed JSON body (the teaser nests them under `context`). String values only; empty strings skipped." — cheap to undo: a constant array.
- [Credential derivation] Q: "JSON escaping" → Selected: "For each value also add its JSON-escaped form (`JSON.stringify(v).slice(1, -1)`) when it differs, because an error that inlines the serialized body carries the escaped bytes, so a secret containing a quote or backslash would otherwise survive the exact-value scrub." — cheap to undo: one line.
- [Credential derivation] Q: "Non-string or unparseable body" → Selected: "Total function: a non-string body or a body that fails `JSON.parse` yields no body values (header values still apply). It never throws, because every caller is inside a catch block." — cheap to undo: local.
- [Tests] Q: "Where is the failing-first test?" → Selected: "In `src/app/api/verify-strategy/route.seam.test.ts` (the REAL client through the seam, fetch mocked): a transport error whose message inlines the actual outgoing body; assert the logged lines contain none of the raw api_key/api_secret/passphrase and still contain ECONNREFUSED (TRAP-1 two-sided). Plus unit arms for the helper in the resilient-fetch tests, including the core network-failure line. Shown RED on pre-fix code first (PROOF-01)." — cheap to undo: tests only.
- [Registry prose] Q: "Correct or delete the teaser NO verdict prose?" → Selected: "Correct it. The teaser path is live at HEAD, so the delete branch of LEFT-02 does not apply. New prose names the NEW strategy_verifications row and the public_token UPDATE onto that row, says the lead is a PostHog event and not a row, and states the measured consequence of a seam retry. ⛔ CORRECTED 2026-12-07 at plan time: this bullet first said "a retry double-mints the verification row and its public_token". That is false at HEAD: the route mints and persists the public_token AFTER `postProcessKey` returns, and the retry the registry governs happens inside that call, so a seam retry doubles the strategy_verifications row, not the token. Plan 02 writes the measured consequence; ROADMAP SC-2 and LEFT-02 never claimed the token doubles, so neither needs a correction." — cheap to undo: a string.

### Claude's Discretion
- Exact wording of the corrected teaser prose and of code comments, within the facts above.
- Whether the PROOF-01 neuter is pre-fix code (a test-first commit) or a neutered copy; both are recorded verbatim in the SUMMARY.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `credentialHeaderValues(init)` in `src/lib/resilient-fetch.ts` (exported, Phase 146.1 / B2): derives per-request header credentials from `CREDENTIAL_HEADER_NAMES`. The new body helper follows its shape (total, string-only, returns `string[]`).
- `scrubSeamError(err, extraSecrets)` / `scrubSeamString` in `src/lib/seam-redaction.ts`: per-request secrets are honoured at ANY length (HI-03), so short passphrases and 8-digit MT5 logins are redacted.
- `src/app/api/verify-strategy/route.seam.test.ts` already has the B2 "SCRUB COVERAGE" case (tenant claim in headers) and the SEAMUX-08 Sentry case with `RAW_API_KEY` / `RAW_API_SECRET` / `RAW_PASSPHRASE` fixtures.

### Established Patterns
- TRAP-1 is two-sided: every scrub test asserts the credential is gone AND `ECONNREFUSED` survives.
- Vacuity fences before `not.toContain` assertions (the probe value must be non-empty and actually sent).
- Derive, never declare: a caller-declared secret list is the defect class this codebase has closed twice (TS-15, B2).

### Integration Points
- `src/lib/process-key-client.ts` transport catch (the `/process-key upstream fetch threw:` line).
- `src/lib/resilient-fetch.ts` network-failure line (`network failure reaching the analytics service:`).
- `src/lib/seam-retry-registry.ts` `RETRY_AUDIT_NO_FLOW_TYPES.teaser`.
- `.planning/STATE.md` `deferred_items` row for `DEF-141.1-02-B` (records PR, not the ship branch).

</code_context>

<specifics>
## Specific Ideas

No founder ruling is named for this phase in ROADMAP or REQUIREMENTS. PROOF-01 (V-2) applies: every gate goes RED on pre-fix code or a neutered copy with its named arm, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, all recorded verbatim in the SUMMARY.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.

</deferred>
