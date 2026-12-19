---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
plan: 01
subsystem: prod-prober
tags: [prober, cron-obs, public-issue, information-disclosure, self-test]
requires: []
provides:
  - "transportErrorTag and frozen TRANSPORT_ERROR_TAGS exported from scripts/prod-prober/arms/cron-obs.mjs"
  - "leak-free cron-non-2xx, cron-transport-error and unrecognised-status cron-body-unreadable defect details"
affects: [scripts/prod-prober/incident.mjs public issue text]
tech-stack:
  added: []
  patterns: ["closed-set tag in place of remote text", "marker-leak self-test scenario read through runProber's printed table with a positive control"]
key-files:
  created: []
  modified:
    - scripts/prod-prober/arms/cron-obs.mjs
    - scripts/prod-prober/run.mjs
    - src/__tests__/prod-prober-wiring.test.ts
decisions:
  - "Tag vocabulary: timeout, dns, tls, connection, other. Order is timeout, dns, tls, connection, other; tls before connection because libcurl's SSL connect error contains connect."
  - "measure-fail psql stderr path left unfixed (deferred, CONTEXT Resolved after research)."
metrics:
  tasks: 2
  completed: 2026-12-07
status: complete
actuals:
  tokens: 14000
  tasks: 2
  commits: 2
plan_head_before: f9190bede7cb9baced612b574dd4d8a25c8c6b51
plan_head_after: ad181fe3eecdf30ff843f324ea2f635661638d8b
---

# Phase 280 Plan 01: cron-obs defect lines stop copying remote text Summary

`cron-obs` defect lines now carry a status code, ids, times, a body length, a closed-set transport tag (`timeout|dns|tls|connection|other`) or a status character count, and never a response body, a pg_net `error_msg` or an unrecognised 2xx status token; three counted self-test scenarios read the printed defect table and go RED if a marker reaches it.

## What changed

- `cron-non-2xx` detail: dropped `Body (first 200 chars): ...`; now `(N body characters read, never printed: read the body for this response id with an admin session)`. `CRON_OBS_SQL` and its `content_head` column are unchanged, the arm still reads the head to judge the 2xx body status.
- `cron-transport-error` detail: `timed_out=t|f, tag=<tag>`. The `error_msg` interpolation is deleted.
- `cron-body-unreadable` (unrecognised status): `an unrecognised status (N characters)`.
- New exports `TRANSPORT_ERROR_TAGS` (frozen) and pure `transportErrorTag({ timedOut, errorMsg })`.
- `REMEDIES` for `cron-non-2xx` and `cron-transport-error` each gained a sentence saying the text is deliberately not printed and a human reads `net._http_response` for that response id with an admin session through the Supabase MCP read path, marker query first.
- Header sentences corrected in `cron-obs.mjs` (T-164.1-12) and `run.mjs` ("NEVER PRINTS A VALUE").
- `SELF_TEST_SCENARIOS` 131 -> 134 (wiring pin `expect(SELF_TEST_SCENARIOS).toBe(134)` moved in the same commits: 132 after task 1, 134 after task 2).

## Commits

- `0c80398b2` fix(280-01): cron-non-2xx prints a body length, never the body (task 1, tracer)
- `ad181fe3e` fix(280-01): cron-obs transport and status lines print a closed-set tag or a length (task 2)

## Verification

- `node scripts/prod-prober/run.mjs --self-test`: `=== SELF-TEST PASSED: 134/134 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===`
- `npx vitest run src/__tests__/prod-prober-wiring.test.ts`: 1 file passed, 133 tests passed. `src/__tests__/prod-prober-incident.test.ts`: 17 passed.
- Acceptance greps on the final tree: `${r.errorMsg` 0; `unrecognised status ${status}` 0; `export function transportErrorTag` 1; `TRANSPORT_ERROR_TAGS` 2; `printed only beside a non-2xx defect` 0; `first 200 chars of a response body` (run.mjs) 0; `${r.contentHead` 0; `content_head` 1.
- `node scripts/verify-plan-anchors.mjs <plan>`: `OK: 1 plan file(s), no stale claims.` exit 0.

## PROOF-01 transcripts

All neuters were made on the live `cron-obs.mjs`, restored by `cp` from a byte backup in the scratchpad, and checked with `cmp` (exit 0) before the GREEN rerun. No git checkout, restore or stash was used.

### Task 1: scenario "cron-obs remote text: a non-2xx body carrying a marker never reaches the printed defect table..."

RED on today's arm (before touching cron-obs.mjs, `SELF_TEST_SCENARIOS` already bumped to 132):

```
SELF-TEST FAIL: no printed line carries the body marker ZqLeakMarker280Body, which the public issue would copy
=== SELF-TEST FAILED ===
```
(exit 1)

GREEN after the fix: `=== SELF-TEST PASSED: 132/132 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===` (exit 0).

Neuter (live file): replaced the new length clause in the `cron-non-2xx` detail with the old line `` `Body (first 200 chars): ${r.contentHead || "<empty body>"}` ``.
Command: `node scripts/prod-prober/run.mjs --self-test`
RED (exit 1):
```
SELF-TEST FAIL: no printed line carries the body marker ZqLeakMarker280Body, which the public issue would copy
=== SELF-TEST FAILED ===
```
Restore: `cp` backup back, `cmp` exit 0 (`cmp 0`). GREEN rerun: `=== SELF-TEST PASSED: 132/132 scenarios, ...`.

### Task 2: RED before the arm change (scenario count 134)

```
SELF-TEST FAIL: a transport error, not timed out, with a marker error_msg inside connection-like text: neither subject nor detail carries the marker (got response 70003
SELF-TEST FAIL: a transport error, timed out, with a marker error_msg: neither subject nor detail carries the marker (got response 70003
SELF-TEST FAIL: a 200 whose body status is a long lowercase marker token: neither subject nor detail carries the marker (got response 70003
SELF-TEST FAIL: transportErrorTag is exported from the cron-obs arm
=== SELF-TEST FAILED ===
```
(The 502 case already passed, task 1 closed it.) GREEN after: `=== SELF-TEST PASSED: 134/134 scenarios, ...`.

Neuter (i): re-added `${r.errorMsg ? ` error_msg: ${r.errorMsg}` : ""}` after the tag in the transport detail.
RED (exit 1):
```
SELF-TEST FAIL: a transport error, not timed out, with a marker error_msg inside connection-like text: neither subject nor detail carries the marker (got response 70003
SELF-TEST FAIL: a transport error, timed out, with a marker error_msg: neither subject nor detail carries the marker (got response 70003
=== SELF-TEST FAILED ===
```
`cmp` exit 0; GREEN `=== SELF-TEST PASSED: 134/134 scenarios, ...`.

Neuter (ii): swapped the `tls` and `connection` checks in `transportErrorTag`.
RED (exit 1):
```
SELF-TEST FAIL: transportErrorTag({"timedOut":false,"errorMsg":"SSL connect error"}) is tls (got connection)
=== SELF-TEST FAILED ===
```
`cmp` exit 0; GREEN `=== SELF-TEST PASSED: 134/134 scenarios, ...`.

Neuter (iii): printed the status token again, `` `the unrecognised status ${status}` `` instead of its length.
RED (exit 1):
```
SELF-TEST FAIL: a 200 whose body status is a long lowercase marker token: neither subject nor detail carries the marker (got response 70003
=== SELF-TEST FAILED ===
```
`cmp` exit 0; GREEN `=== SELF-TEST PASSED: 134/134 scenarios, ...`.

## Deviations from Plan

None - plan executed exactly as written. Notes:
- The `kindsOf` helper is scoped inside the Phase 246 block in `selfTest`, so task 2's block defines its own copy.
- Commit messages carry no attribution trailer: the project and global instructions forbid AI authorship attribution, which takes precedence over the harness reminder.

## Deferred

- `measure-fail` detail still carries redacted psql stderr into the public defect table (`scripts/prod-prober/seams.mjs`, built as `psql exited ...: <redacted stderr>`; the cron-obs fan-out and TTL measure-fail details interpolate it). It is outside OPSA-02's named kinds (T-280-04, accepted) and stays unfixed by this phase per CONTEXT "Resolved after research". The new self-test scope statement says so: it proves no BODY, `error_msg` or 2xx STATUS text reaches a cron-obs defect line, not "no remote text anywhere".
- A mis-tag by `transportErrorTag` is possible (assumption A2) and harmless: only the tag prints.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or file access; the change removes disclosure surface (T-280-01, T-280-02, T-280-03 mitigated).

## CHANGELOG themes for the ship (orchestrator writes it)

`### Security`: cron-obs defect lines no longer copy a response body, an `error_msg` or an unrecognised status into the public issue. `### Changed`: closed transport-tag vocabulary. `### Tests`: marker-leak scenarios (131 -> 134). `### Notes`: deferred psql-stderr path.

## Self-Check: PASSED

- FOUND: scripts/prod-prober/arms/cron-obs.mjs, scripts/prod-prober/run.mjs, src/__tests__/prod-prober-wiring.test.ts
- FOUND commits: 0c80398b2, ad181fe3e (ancestors of HEAD)
