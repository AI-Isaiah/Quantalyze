---
phase: 281-seams-the-key-processing-seam-logs-no-credential-and-the-ret
reviewed: 2026-12-07T00:00:00Z
depth: deep
diff_base: 5633b72da
code_commits: [d5d9a4ceb, 3724f249e, a22be7882, 845cb983b, 0e9bd2320, fe3c88cc6, fa2b931dd]
review_rounds: 3
files_reviewed: 8
files_reviewed_list:
  - src/lib/resilient-fetch.ts
  - src/lib/process-key-client.ts
  - src/lib/seam-retry-registry.ts
  - src/app/api/verify-strategy/route.seam.test.ts
  - src/lib/resilient-fetch.test.ts
  - src/lib/seam-retry-registry.test.ts
  - src/lib/seam-constants.pin.test.ts
  - TODOS.md
findings:
  critical: 0
  high: 0
  medium: 2
  medium_open: 1
  low: 7
  info: 6
  warning: 9
  total: 15
  necessity: 0
status: issues_found
---

# Phase 281: Code Review Report

**Reviewed:** 2026-12-07
**Depth:** deep (cross-file: every `resilientFetch` caller's body, every log site in both seam files, `seam-redaction.ts`, `verify-strategy/route.ts`, `analytics-service/routers/process_key.py`, the audit and transition RPC migrations)
**Files Reviewed:** 8
**Status:** issues_found (LOW and INFO only; no MEDIUM or above)

Severity mapping: LOW findings are listed as `WR-` (Warning tier), INFO as `IN-`. No finding is MEDIUM or above.

## Summary

OPSA-06 is closed as stated. Both transport log sites (`postProcessKey`'s
`/process-key upstream fetch threw:` line and the core's `network failure reaching the analytics
service:` line) now scrub env secrets, header values and body values derived from the bytes
actually sent. Measured at HEAD:

- No other seam-level log site renders request content. The `SeamConfigError` arms (core and
  client) render only fixed strings, the budget key and a numeric override. `SeamBodyReadError`
  has a fixed message ("Analytics service response body could not be read",
  `src/lib/seam-errors.ts:117`), and the client prints `err.message` only. The retry-loop lines
  (`breaker opened between attempts`, `attempt N of M returned …`) render only a budget key and
  a status number. The breaker sites (1142, 1409, 1583, 1672, 1837) render store errors, not
  request content.
- The closed key list covers every body that reaches `resilientFetch` today. Teaser `context`
  carries `api_key`/`api_secret`/`passphrase`, the dormant validate-and-encrypt handler sends the
  same keys nested under `context`, analytics-client `validateKey`/`encryptKey` send them at top
  level, `rotateKeySecret` sends `new_secret`, and both `keys-permissions` calls send no body.
  MT5 login and server ride as `api_key`/`passphrase`.
- Tests: the four phase test files pass (278/278). The seam case asserts the two lines separately,
  so neutering either site reds it, and PROOF-01 N1 to N9 are recorded.

The corrected teaser NO-verdict prose is true on its central claim. Each teaser call INSERTs a
`strategy_verifications` row (`process_key.py`, the `draft_insert`). The route then mints
`public_token` and writes it with `.update(...).eq("id", verificationId)` after
`postProcessKey` returns (`verify-strategy/route.ts`, the CT-3 persist block). So a seam retry
doubles the SV row and leaves the first one tokenless. I also checked for an omitted write: the
`process_key.entry` audit RPC raises on a NULL `p_user_id`
(`20260515113753_log_audit_event_service_hardened.sql:154`), and the teaser context carries no
`user_id`. That best-effort write therefore fails and is swallowed, so no audit row is doubled.
The sentinel `strategies.fingerprint` UPDATE overwrites the same row each time and does not double
anything. One sentence of the new prose, "the lead is a PostHog event", is not true at HEAD
(WR-06).

What remains is hardening around a new two-call convention, and ordering claims in comments and
the SUMMARY that go further than the code or the tests.

## Warnings

### WR-01 (LOW): The fix introduces a new "every site must remember to spread two helpers" convention, which is the defect class this programme closed twice

**File:** `src/lib/resilient-fetch.ts:2141-2145`, `src/lib/resilient-fetch.ts:2841`, `src/lib/process-key-client.ts:724-730`
**Issue:** The `credentialBodyValues` docblock says "⛔ Every log site that passes
`credentialHeaderValues` must pass this too, header values FIRST". It is enforced only by prose
in three places. A future seam log site that passes `credentialHeaderValues(init)` alone
typechecks, passes every existing test, and ships body credentials. That is the TS-15 and B2
failure mode ("a caller who forgets is silently back to leaking") rebuilt one level up, at the
pairing instead of the list. No guard pins the pairing. Both current sites are correct, so this
is not a live leak.
**Fix:** Export one derivation and call only that at every site, e.g.
```ts
export function credentialRequestValues(init: RequestInit | undefined): string[] {
  return [...new Set([...credentialHeaderValues(init), ...credentialBodyValues(init)])]
    .sort((a, b) => b.length - a.length);
}
```
Both sites then call `scrubSeamError(err, credentialRequestValues(requestInit))`. This also fixes
WR-02.

### WR-02 (LOW): "Header values first" closes credential splitting in one direction only, so a body credential containing a header value is left in fragments

**File:** `src/lib/resilient-fetch.ts:2141-2145` (docblock), `src/lib/resilient-fetch.ts:2832-2837` and `src/lib/process-key-client.ts:719-722` (the comments that call the order load-bearing)
**Issue:** `scrubSeamString` applies candidates in the order given. The new code sorts
longest-first only within the body set and then puts all header values ahead of it. If a body
credential contains a header credential as a substring, the header value is applied first and
splits it. Probed at HEAD with a header value `Bearer <x>` and a body `api_key` of
`xx` + that value + `yy`: the line came out as `{"api_key":"xx<redacted>yy"}`, so the `xx` and
`yy` fragments of the body credential survived. The comments say header-first is what makes the
order safe. The safe order is a single longest-first sort over the union. This is not
exploitable today: the public caller cannot know `X-Tenant-Claim`, `Authorization` or
`X-Service-Key`.
**Fix:** Use a global longest-first sort over header plus body values (the WR-01 helper), and
drop the "header values FIRST" rule from the docblock and both call-site comments.

### WR-03 (LOW): The header-before-body order is called load-bearing, but no test can fail if it is reversed, and the SUMMARY claims coverage it does not have

**File:** `src/app/api/verify-strategy/route.seam.test.ts:327-380` (B2 case), `.planning/phases/281-…/281-01-SUMMARY.md:183` (T-281-04)
**Issue:** The SUMMARY maps T-281-04 to "N6 plus header-first order, B2 case green unedited". No
PROOF-01 neuter swaps the order (N1 to N9 cover the site, escape form, key list, sort, totality,
case and empty skip). The B2 case cannot catch a swap either. Its fixture sends one-character
credentials (`api_key: "k"`, `api_secret: "s"`, lines 206-207), and its assertion is
`expect(logged).not.toContain(tenantClaim)`. If `"k"`/`"s"` run first they split the claim into
fragments, and a fragmented claim is by definition not `toContain`-ed. So the test stays green
while most of the claim's characters reach the log. The ordering rule the code marks ⛔ is
therefore unpinned, and the "green unedited" evidence proves nothing about it.
**Fix:** If the global sort (WR-01/WR-02) lands, pin that the returned list is non-increasing in
length across header and body values together. If the two-helper shape stays, add a case whose
body credential is a substring of the tenant claim, and assert that no maximal run of the claim
longer than the body value survives. A plain `not.toContain(fullValue)` cannot see splitting.
Correct the T-281-04 line in the SUMMARY either way.

### WR-04 (LOW): A short body credential now erases the TRAP-1 diagnosis on both transport lines, and a public teaser caller can choose one

**File:** `src/lib/resilient-fetch.ts:2146-2177`, applied at `src/lib/resilient-fetch.ts:2841` and `src/lib/process-key-client.ts:726-729`
**Issue:** Per-request secrets are honoured at any length (HI-03). The teaser route checks only
that `api_key`/`api_secret` are truthy and does not validate `passphrase` at all
(`verify-strategy/route.ts:132-147`). So a one- or two-character body value gets
`split/join`-replaced across the whole line. Probed at HEAD with `passphrase: "E"`:
`connect <redacted>CONNR<redacted>FUS<redacted>D … [seam-redaction: redaction removed diagnostic
token(s) ECONNREFUSED — the value of unknown contains one …]`. The syscall token is destroyed, and
the blame is "unknown" because the colliding check asks whether the secret contains the token,
not whether the token contains the secret. Before this phase the core line never carried body
values, so this regression of TRAP-1's second half arrives with the fix. Only the sender's own
request line is affected, and no credential leaks.
**Fix:** Keep redacting the short value, since the credential wins. Make the post-scrub notice
name the per-request label when a per-request candidate is a substring of a destroyed token: test
`token.includes(candidate.value)` as well as `candidate.value.includes(token)` when building
`colliding`. A route-level minimum length is a product decision and not this phase's.

### WR-05 (LOW): A deep body field aborts the walk before later sibling credentials, so the totality fallback is order-dependent and its docblock overclaims

**File:** `src/lib/resilient-fetch.ts:2148-2176`
**Issue:** `walk` recurses depth-first in insertion order and catches stack exhaustion by
returning "whatever was collected so far". On the teaser body that is public input: the route
forwards `body.api_key` with no `typeof` check (`verify-strategy/route.ts:132-139`, and
`bodyCredentials` at about line 317). Probed with `api_key` set to a 9000-deep nested array and
real string `api_secret`/`passphrase`: `JSON.stringify` succeeded (18 KB body), but
`credentialBodyValues` returned `[]`. The two real credentials sitting after the deep field were
never collected. The leaked values belong to the sender, so this is self-inflicted. It still
breaks the docblock's "TOTAL BY CONSTRUCTION" reading, because the degradation silently depends
on key order.
**Fix:** Walk iteratively with an explicit stack and a node budget, collecting every string-valued
credential key at each level before descending, so depth can never hide a sibling. For example,
push children onto an array and loop, and return what was collected once the budget is
exhausted.

### WR-06 (LOW): The corrected teaser prose says "the landing-page lead is a PostHog event", and no such event exists on the teaser path

**File:** `src/lib/seam-retry-registry.ts:254`, pinned by `src/lib/seam-retry-registry.test.ts` arm (b)
**Issue:** The sentence rests on a route comment ("landing-page-lead audit lands in PostHog per
ADR-0023 §3", `verify-strategy/route.ts:563-564`). Measured at HEAD:
- `verify-strategy/route.ts` contains no PostHog call. Its one hit is that comment.
- `src/components/landing/VerificationForm.tsx` and `VerificationSection.tsx` contain no
  analytics or capture call.
- `analytics-service/routers/process_key.py` never reads `email`.
- ADR-0023 §3 says only that entity-less actions belong in PostHog. It does not say a lead is
  captured there.

The "no lead row" half is true, and the retry verdict is unaffected. "Is a PostHog event" is
nonetheless a factual claim about a write that does not happen, in prose whose whole job (LEFT-02)
is to claim only the writes the path makes. Arm (b) pins the false word in place. ROADMAP SC-2
mandated the phrase, so the defect started upstream of the executor.
**Fix:** Reword to "The teaser path writes no lead: no row, and no analytics event; the
submitted email is discarded upstream." Change arm (b) to assert "no lead" rather than
`/PostHog/`. Then correct ROADMAP SC-2 / LEFT-02 and the route comment, each with a dated
CORRECTED note.

## Info

### IN-01: Non-string bodies yield no body credentials, and the totality test pins that gap as the contract

**File:** `src/lib/resilient-fetch.ts:2150`, `src/lib/resilient-fetch.test.ts:3344-3360`
**Issue:** `typeof body !== "string"` returns `[]` for `URLSearchParams`, `Uint8Array`,
`FormData` and `Blob`. Probed: a `Uint8Array` of a JSON body with `api_key` returns `[]`. Every
caller sends a JSON string today, so nothing leaks. But the totality case asserts
`URLSearchParams({ api_key }) → []`, which turns the coverage hole into expected behaviour, and a
future fix would red it.
**Fix:** Decode `URLSearchParams` entries and `ArrayBufferView`s via `TextDecoder`. Split the
totality case into "does not throw" and a separate, explicit statement of what is not covered.

### IN-02: The closed key list misses spellings and shapes that no caller uses today

**File:** `src/lib/resilient-fetch.ts:2109-2114`, `2156-2160`
**Issue:** Probed: `apiKey`, `secret`, `password` and `api_passphrase` all return `[]`. So does a
credential key whose value is an object (`{ passphrase: { value: "…" } }`). A hand-built JSON
body with a duplicated key keeps only the last value after `JSON.parse`, while the serialized bytes
still carry the first. I measured every current `resilientFetch` body (see Summary) and all of
them use the four listed snake_case keys with string values, so this is forward-looking only.
**Fix:** None required now. A pin test that enumerates the body keys of every `resilientFetch`
caller would turn a future unlisted key into a red test rather than a silent gap.

### IN-03: Double-encoded bodies defeat the escaped-form candidate

**File:** `src/lib/resilient-fetch.ts:2161-2162`
**Issue:** Only one level of JSON escaping is added. Probed with a passphrase containing `"` and
`\`: if the message carries `JSON.stringify(serializedBody)`, the double-escaped form is
untouched. That can happen through `describeThrown`'s plain-object branch or an error that
JSON-encodes its request. Credentials with quotes or backslashes are rare, and no current error
shape double-encodes.
**Fix:** Optional: also add `JSON.stringify(escaped).slice(1, -1)` when it differs.

### IN-04: The core body-read arm scrubs env secrets only

**File:** `src/lib/resilient-fetch.ts:2240-2243`
**Issue:** `response body read failed: ${scrubSeamError(err)}` passes neither header nor body
values, so it departs from the docblock rule that every seam log site derives per-request
secrets. `instrumentBody` does not receive `requestInit`. A response-stream rejection is not
known to inline request bytes, and the wrapping `SeamBodyReadError` has a fixed message. This
predates the phase and is not a demonstrated channel.
**Fix:** Thread the WR-01 value list into `instrumentBody` so the rule has no exception, or
record the exception beside the docblock rule.

### IN-05: The teaser email (PII) rides the same inlined-body channel unscrubbed and is then discarded upstream

**File:** `src/app/api/verify-strategy/route.ts:334`, `src/lib/process-key-client.ts:541-546`
**Issue:** `teaserContext.email` goes into the `/process-key` body, so an undici-shaped error that
inlines the body writes the address to the Vercel log on both lines. Credentials are scrubbed,
PII is not, which is outside OPSA-06's credential scope. `process_key.py` never reads `email`, so
the landing form collects an address that nothing stores (see WR-06). That is a product fact the
founder may want to know.
**Fix:** Out of scope for this phase. Either stop sending `email` upstream, or record the product
decision about where teaser leads go.

## Checked and clean

- `SeamConfigError` arms in `process-key-client.ts` and `analytics-client.ts`: messages are
  fixed text, budget key and numeric override only.
- Retry loop: the per-attempt transport catch rescrubs with the same `requestInit`, and the
  inter-attempt lines carry no error text.
- `outgoingBody` is hoisted and assigned inside the `try`, so a `JSON.stringify` throw still takes
  the catch, as it did before the phase. `credentialBodyValues(undefined body)` returns `[]` and
  the header and env scrub still applies.
- Escaped-form ordering within the body set: the escaped form is longer than the raw one, so it
  is applied first, and the raw form is not a substring of it.
- `TODOS.md`: the deleted section held only the OPSA-06 bullet. No test, runbook or doc outside
  `.planning/` cites it.
- `seam-constants.pin.test.ts`: assertion-message text only.

---

_Reviewed: 2026-12-07_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Fix round 1

- **WR-06 — FIXED** in `845cb983b`. The `RETRY_AUDIT_NO_FLOW_TYPES.teaser` prose now says the path
  writes no lead row (ADR-0023 §3 assigns lead audit to PostHog, not audit_log) and that no lead
  event is emitted on this path at HEAD. Arm (b) of the `[281 / LEFT-02]` describe pins that and
  rejects the claim that the lead is a PostHog event. The pre-existing comment at
  `verify-strategy/route.ts` (~:564) was not introduced by this phase and was left alone.
- **M1 — FIXED** in `0e9bd2320`. `route.seam.test.ts` gains a drift pin: every string in the
  teaser's outgoing `context` whose key is not on the `email` / `exchange` allowlist must appear in
  `credentialBodyValues`, so a new credential key defaults to failing. Shown RED with
  `"passphrase"` removed from `CREDENTIAL_BODY_KEYS`, then GREEN after restoring from a cp backup
  (`cmp` clean).

## Round 2

**Reviewed:** 2026-12-07
**Depth:** deep
**Scope:** fix commits `845cb983b` (WR-06) and `0e9bd2320` (M1), and the whole phase code diff
`git diff 5633b72da..HEAD -- src/ TODOS.md`, re-read for anything MEDIUM+ that round 1 missed.
Round-1 LOW and INFO findings are not restated.
**Status:** issues_found (1 MEDIUM, 1 LOW, 1 INFO)

### Summary

The WR-06 rewrite is true where it matters. Measured at HEAD: `verify-strategy/route.ts` has no
PostHog or capture call (its one PostHog hit is the comment at about line 564).
`VerificationForm.tsx` and `VerificationSection.tsx` have no analytics call, and the form only
POSTs to `/api/verify-strategy` (about line 87). `analytics-service/routers/process_key.py` has no
`email`, `lead` or `posthog` reference. So "this path writes no lead row" and "no lead event is
emitted on this path at HEAD" both hold. The retry verdict (NEW `strategy_verifications` row plus
the `public_token` UPDATE onto it, and a first-attempt row left tokenless) is unchanged and still
matches the route's `.update(...).eq("id", verificationId)`. One parenthetical overstates the ADR
(WR-08).

The M1 pin does **not** close M1. Its allowlist matches the route at HEAD: the route's
`teaserContext` carries exactly `email`, `exchange` and the `bodyCredentials` members. It does go
RED when a credential is removed from `CREDENTIAL_BODY_KEYS`. But the scenario its own docblock
names, a credential key added to `bodyCredentials` and not to `CREDENTIAL_BODY_KEYS`, stays GREEN
(WR-07).

Fresh trace, not covered by round 1: what happens to the raw transport error after the two log
lines. The core rethrows `err` unwrapped on the last attempt (`resilient-fetch.ts`, the
`if (lastAttempt) throw err;` after the transport log). `postProcessKey` consumes it and returns a
fixed `UPSTREAM_NETWORK_ERROR` envelope with no error text. `analytics-client`'s
`analyticsRequest` and `rotateKeySecret` replace it with `AnalyticsTimeoutError` or
`notReachableError()`. `finalize-wizard` and `keys/[id]/permissions` send no body. The only caller
that lets the raw error escape is the dormant `_unifiedValidateAndEncryptHandler` (zero callers,
predates the phase). So no unscrubbed channel was opened or left open by this phase.

Tests at HEAD: the four phase test files pass 279/279, and `process-key-client.test.ts` plus
`resilient-fetch.retry.test.ts` pass 114/114.

### Warnings

#### WR-07 (MEDIUM): The M1 drift pin is green when a new credential key is added to `bodyCredentials` only, which is the drift it was written to catch

**File:** `src/app/api/verify-strategy/route.seam.test.ts:611-651` (the `[281 / M1]` case), with
`route.ts:317-321` (`bodyCredentials`) and `route.seam.test.ts:456-473` (`postReqWithSecret`)
**Issue:** The pin's docblock says "A credential key added to `bodyCredentials` and not to that
list would reach the wire … A new key therefore defaults to FAILING here." The commit message and
the "Fix round 1" note make the same claim. It is false, because the pin only sees keys the
fixture sends. `teaserContext` drops every `bodyCredentials` member whose value is `undefined`,
and `postReqWithSecret` sends exactly `email`, `exchange`, `api_key`, `api_secret` and
`passphrase`. A key added to the route never reaches `sent.context`, so the loop never checks it.
Measured with cp backups and `cmp`-verified restores:

| neuter | pin |
|---|---|
| N-A: add `api_password: body.api_password` to `bodyCredentials`, fixture unchanged | **GREEN** (1 passed) |
| N-A': same, and the fixture also sends `api_password` | RED |
| N-B: remove `"passphrase"` from `CREDENTIAL_BODY_KEYS` | RED |

Round 1's RED evidence was N-B only, the removal direction. In production, a caller who sends the
new field gets it into `context`. `perRequestSecrets` scrubs it on the Sentry paths, because it
derives from `bodyCredentials`. The two transport log lines do not, because `credentialBodyValues`
knows only `CREDENTIAL_BODY_KEYS`. So the leak M1 described ships with the pin green. The pin
catches the addition only if someone also edits the fixture. That makes the fixture a third
hand-maintained list over the same set, which is the shape the route's 146.2 / R2 docblock exists
to forbid. No credential leaks at HEAD, since all three current keys are covered.
**Fix:** Take the key set from the route's declaration, not from the fixture. The smallest form
needs no new export (a Next route file should not export non-handler names). Read `route.ts`,
extract the keys of the `bodyCredentials` literal, fence the count, and use `credentialBodyValues`
as the oracle:
```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(__dirname, "route.ts"), "utf8");
const literal = src.match(/const bodyCredentials = \{([^}]*)\}/)?.[1] ?? "";
const keys = [...literal.matchAll(/^\s*([A-Za-z_]\w*)\s*:/gm)].map((m) => m[1]);
expect(keys.length, "bodyCredentials literal not found or emptied").toBeGreaterThanOrEqual(3);
for (const key of keys) {
  const probe = `probe-${key}-value`;
  expect(
    credentialBodyValues({ body: JSON.stringify({ context: { [key]: probe } }) }),
    `bodyCredentials.${key} is not in CREDENTIAL_BODY_KEYS`,
  ).toContain(probe);
}
```
Keep or drop the existing wire-shape case as you like. Correct the docblock and the "Fix round 1"
note either way, since both currently claim the addition direction is covered. Show N-A RED before
calling M1 closed.

#### WR-08 (LOW): The new parenthetical "ADR-0023 §3 assigns lead audit to PostHog" goes further than the ADR

**File:** `src/lib/seam-retry-registry.ts:254-255`
**Issue:** ADR-0023 §3 (`docs/architecture/adr-0023-audit-event-taxonomy.md:108-116`) says only
that an action with no natural entity belongs in PostHog. It never mentions leads. The same ADR's
§4 maps `lead.process` and `lead.unprocess` to `audit_log` rows anchored on `for_quants_leads.id`
(lines 169-170). So "assigns lead audit to PostHog" puts a policy in the ADR's mouth, in prose
whose job (LEFT-02) is to claim only what is true. The retry verdict and arm (b) are unaffected.
**Fix:** "This path writes no lead row and emits no lead event at HEAD. ADR-0023 §3 would place an
entity-less action in PostHog, not audit_log." Or drop the parenthetical.

### Info

#### IN-06: ROADMAP SC-2 and REQUIREMENTS LEFT-02 still mandate the wording arm (b) now forbids

**File:** `.planning/ROADMAP.md:474`, `.planning/REQUIREMENTS.md:112`, and
`src/app/api/verify-strategy/route.ts:563-564`
**Issue:** Both planning lines still require "(the lead is a PostHog event)". Arm (b) now asserts
the registry does NOT match `/lead\s+is\s+a\s+PostHog\s+event/`. A verifier reading SC-2 literally
will see a mismatch between the success criterion and the shipped prose. The route comment still
says "landing-page-lead audit lands in PostHog per ADR-0023 §3", which round 1 found has no event
behind it. That comment predates this phase.
**Fix:** Give ROADMAP SC-2 and REQUIREMENTS LEFT-02 a dated CORRECTED note. Per the ship-planning
guard, that edit goes to `main` as bookkeeping, never onto the ship branch. The route comment can
ride with whatever phase next touches that block.

### Checked and clean (round 2)

- `845cb983b`: arm (b) pins the new sentence with two positive matches and the negative match.
  No other `src/` or `scripts/` reader asserts the old "PostHog" wording against the registry
  (grepped `RETRY_AUDIT_NO_FLOW_TYPES` readers: `seam-constants.pin.test.ts`,
  `process-key-client.test.ts`, `resilient-fetch.retry.test.ts`, all green).
- `0e9bd2320`: `NON_CREDENTIAL_CONTEXT_KEYS = ["email", "exchange"]` equals the route's
  non-credential `teaserContext` keys. The vacuity fence (at least 3 entries) holds with the OKX
  fixture. The case passes on the real `process-key-client` and the real core, so it reads the
  bytes actually sent.
- Transport-error propagation past the log lines: see the Round 2 summary. No new channel.

---

_Round 2 reviewed: 2026-12-07_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Fix round 2

- **WR-07 (MEDIUM) — FIXED** in `fa2b931dd`. `route.seam.test.ts` gains a pin that reads
  `route.ts`, extracts the keys of the `bodyCredentials` literal, fences the count at 3 or more,
  and asserts for each key that `credentialBodyValues` returns a probe value placed under that key.
  It no longer depends on what `postReqWithSecret` sends. The live-request case is kept: it covers
  a key added to `teaserContext` outside `bodyCredentials`. The docblock now says which case pins
  which direction, and that the new case relies on `bodyCredentials` staying a plain `key: value`
  literal. PROOF-01, each with a cp byte backup, `cmp`-verified restore and GREEN after:
  - N-A (`api_password: body.api_password` added to `bodyCredentials` in `route.ts`, fixture
    unchanged): RED, `1 failed | 8 passed (9)`, `AssertionError: bodyCredentials.api_password is
    sent to /process-key but credentialBodyValues does not recognise it ... expected [] to include
    'probe-api_password-value'`. Restored, `CMP_OK`, `9 passed (9)`.
  - N-B (`"passphrase"` removed from `CREDENTIAL_BODY_KEYS` in `resilient-fetch.ts`): RED,
    `3 failed | 6 passed (9)`, naming the new pin (`bodyCredentials.passphrase ... expected []
    to include 'probe-passphrase-value'`), the live-request case and the OPSA-06 core-line case.
    Restored, `CMP_OK`, `9 passed (9)`.
- **WR-08 (LOW) — FIXED** in `fe3c88cc6`. The ADR-0023 attribution is gone from
  `RETRY_AUDIT_NO_FLOW_TYPES.teaser`. The sentence now states only the measured facts: this path
  writes no lead row and emits no lead event at HEAD. The long line is wrapped to the surrounding
  style. Arm (b) of `[281 / LEFT-02]` did not pin the ADR clause (only its assertion message
  mentioned it), so the message was shortened and the three matchers are unchanged. The `[281 /
  LEFT-02]` describe stays green (60/60 in `seam-retry-registry.test.ts`).
- Round 1's "Fix round 1" M1 note claimed the addition direction was covered. It was not, which is
  what WR-07 found. Read it as covering the removal direction only.
- Gates at the fix head: the six-file vitest run passes 426/426, `npx tsc --noEmit` exits 0,
  `npm run lint` reports 0 errors (4 warnings, all in files this round did not touch).

## Round 3

**Reviewed:** 2026-12-07
**Depth:** deep
**Scope:** fix commits `fe3c88cc6` (WR-08) and `fa2b931dd` (WR-07), and the whole phase code diff
`git diff 5633b72da..HEAD -- src/ TODOS.md`, re-read for anything MEDIUM+ still open. Round-1 and
round-2 LOW and INFO findings are not restated.
**Status:** issues_found (1 MEDIUM: WR-07 closes only for the literal's current shape, booked
below as WR-09)

### Summary

**WR-08 is closed and its prose is true.** The `RETRY_AUDIT_NO_FLOW_TYPES.teaser` sentence now
says only "This path writes no lead row, and no lead event is emitted on this path at HEAD"
(`src/lib/seam-retry-registry.ts:254-255`). Re-measured at HEAD: `verify-strategy/route.ts` has one
PostHog hit, and it is the pre-existing comment. `VerificationForm.tsx` and
`VerificationSection.tsx` have 0 PostHog or `capture(` hits. `analytics-service/routers/process_key.py`
has 0 `email`, `lead` or `posthog` hits. The route has no `for_quants_leads` write. Arm (b)'s three
matchers are unchanged, and only its assertion message lost the ADR clause, so it still pins the
claim.

**WR-07 is closed for the shape the literal has today, and only that shape.** The new case reads
`route.ts`, captures `const bodyCredentials = \{([^}]*)\}`, takes keys with
`/^\s*([A-Za-z_]\w*)\s*:/gm`, fences `keys.length >= 3`, and uses `credentialBodyValues` as the
oracle. I re-ran the neuters myself against the route literal. Each used a cp byte backup and was
restored. `cmp` was clean at the end, and `git status` showed no change:

| neuter on `route.ts` `bodyCredentials` | pin |
|---|---|
| baseline | GREEN |
| `api_password: body.api_password,` on its own line (N-A) | **RED**, naming `bodyCredentials.api_password` |
| declaration typed (`const bodyCredentials: Record<string, unknown> = {`) | RED, vacuity fence (0 keys) |
| `{}` inside a value, before a new key | RED, vacuity fence (1 key) |
| shorthand `api_password,` | **GREEN** |
| quoted key `"api-password": body.api_password,` | **GREEN** |
| same line `passphrase: body.passphrase, api_password: body.api_password,` | **GREEN** |
| spread `...extraCreds,` | **GREEN** |

So the pin fails loud on a rename and on most restructures. It is silently green on four additions
that compile and pass every gate. Nothing else pins the literal's shape: `bodyCredentials` appears
only in `route.ts` and `route.seam.test.ts`, no other test reads that literal, and the repo
enforces no Prettier (`package.json` `lint` is eslint plus repo scripts), so the same-line and
shorthand forms are not normalised away. See WR-09. This is not a fixer error: the regex and the
`>= 3` fence are the ones round 2's own suggested fix gave.

**The rest of the phase diff.** I re-read the three non-test source hunks
(`credentialBodyValues` and `CREDENTIAL_BODY_KEYS`, the core transport line, the hoisted
`outgoingBody` and its transport line in `postProcessKey`, and the registry prose) against round 1
and round 2. I found nothing new at MEDIUM or above. The open items there are the round-1 LOWs
WR-01 to WR-05 and the INFOs, which are not restated.

**Tests at HEAD.** `route.seam.test.ts`, `resilient-fetch.test.ts`, `seam-retry-registry.test.ts`,
`seam-constants.pin.test.ts`, `process-key-client.test.ts` and `resilient-fetch.retry.test.ts`
pass 394/394 across 6 files. Fix round 2 records 426/426 for "the six-file vitest run". That was
a different file list, so the two numbers are not comparable.

### Warnings

#### WR-09 (MEDIUM): The WR-07 pin is still green when a key is added to `bodyCredentials` in a shape other than one `key: value` per line, and its docblock says a restructure fails loud

**File:** `src/app/api/verify-strategy/route.seam.test.ts:633-651` (the docblock limit at 633-635,
the extraction at 642-645, the `>= 3` fence at 651), against
`src/app/api/verify-strategy/route.ts:317-321`
**Issue:** This is the same defect class as WR-07, narrowed. The pin is meant to go RED on any
credential key added to `bodyCredentials` and not to `CREDENTIAL_BODY_KEYS`. It does so only when
the key is written as an unquoted `identifier:` at the start of its own line. A shorthand property,
a quoted key, a second property on an existing line, or a spread is never extracted. The `>= 3`
floor still sees the three original keys, so the case passes (measured above). In production that
key still reaches `context` through the `Object.entries(bodyCredentials)` spread. `perRequestSecrets`
scrubs it on the Sentry paths, but both transport log lines would print it in the clear. That is the
M1 leak, with the pin green. The docblock line "The count fence fails loud if the literal is
renamed, restructured or emptied" is true for renames and emptying. For restructures it holds only
partly. A floor cannot see a key the extractor never extracted. Equality with the line count would
still miss the same-line case. No credential leaks at HEAD, because all three current keys are
covered.
**Fix:** Make the extraction fail closed. Every non-blank, non-comment line of the captured
literal must match the one shape the pin can read, and any other line fails with a message that
names it:
```ts
const lines = literal
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l !== "" && !l.startsWith("//"));
const LINE = /^([A-Za-z_]\w*):\s*body\.([A-Za-z_]\w*),?$/;
for (const line of lines) {
  expect(
    LINE.test(line),
    `the [281 / M1] pin cannot read this bodyCredentials line, so it cannot prove the key is scrubbed: ${line}. Keep one \`key: body.key,\` per line or extend the pin.`,
  ).toBe(true);
}
const keys = lines.map((l) => LINE.exec(l)![1]);
```
Keep the `>= 3` fence for the not-found case. Show RED on the shorthand, quoted, same-line and
spread neuters above as well as N-A. Then correct the docblock's "restructured" sentence so it says
that any line the pin cannot parse fails the case.

### Checked and clean (round 3)

- `fe3c88cc6`: the prose change is confined to the parenthetical and the line wrap, and the
  verdict sentence and SC3 reference are unchanged. No other reader asserts the removed ADR clause.
- `fa2b931dd`: `process.cwd()` resolution matches the repo's existing source-reading tests (for
  example `src/__tests__/gdpr-export-route.test.ts:180`). A wrong cwd throws ENOENT, so it cannot
  pass vacuously. The probe uses `credentialBodyValues` itself as the oracle, so the case checks
  the real scrub list and not a copy of it.
- The live-request M1 case is unchanged and still covers a key added to `teaserContext` outside
  `bodyCredentials`.

---

_Round 3 reviewed: 2026-12-07_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
