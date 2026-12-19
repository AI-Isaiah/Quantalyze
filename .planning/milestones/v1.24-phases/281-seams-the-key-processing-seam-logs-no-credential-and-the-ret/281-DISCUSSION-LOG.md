# Phase 281: SEAMS - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-07
**Phase:** 281-seams
**Areas discussed:** none asked (every question was a reversible technical choice)

---

## Decided autonomously

[auto] [Credential derivation] — Q: "Derive body credentials, or assert none are in the body?" → Selected: "Derive" (reversible technical — decided autonomously: the teaser must send them, so an assertion would refuse its own path; one helper to revert)
[auto] [Credential derivation] — Q: "Where does the derivation live?" → Selected: "resilient-fetch.ts beside credentialHeaderValues, used by both log sites" (reversible technical — decided autonomously: two call sites)
[auto] [Credential derivation] — Q: "Which keys?" → Selected: "api_key, api_secret, passphrase, new_secret at any depth" (reversible technical — decided autonomously: a constant)
[auto] [Credential derivation] — Q: "JSON escaping?" → Selected: "also scrub the JSON-escaped form" (reversible technical — decided autonomously: one line)
[auto] [Credential derivation] — Q: "Unparseable body?" → Selected: "yields no body values, never throws" (reversible technical — decided autonomously: local)
[auto] [Tests] — Q: "Failing-first test location?" → Selected: "verify-strategy route.seam.test.ts plus resilient-fetch unit arms" (reversible technical — decided autonomously: tests only)
[auto] [Registry prose] — Q: "Correct or delete?" → Selected: "Correct; the teaser path is live" (reversible technical — decided autonomously: a string)

## Claude's Discretion

Wording of the corrected prose and comments; the PROOF-01 neuter form.

## Deferred Ideas

None.
