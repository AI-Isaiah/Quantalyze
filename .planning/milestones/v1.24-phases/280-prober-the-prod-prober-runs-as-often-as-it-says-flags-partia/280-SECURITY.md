---
phase: 280
slug: prober
status: secured
verdict: SECURED
threats_total: 33
threats_closed: 22
threats_accepted: 11
threats_open: 0
asvs_level: 2
block_on: high
audited_at_sha: ae44479b8
audited_diff: "5633b72da to HEAD, excluding .planning"
---

# Phase 280 PROBER: Security Verification

Verdict: **SECURED**. `threats_open: 0`. Every `mitigate` threat for plans 01 to 05 has its control
present in the code at HEAD `ae44479b8`, verified by reading the code and by running the gates listed
under "Evidence runs". Plans 06 and 07 (live go-live and measurement) have not run, so their threats
(T-280-21 to T-280-26) are verified as controls in the plan and the runbook only, marked
"closed (pre-live)". They must be re-verified against the SUMMARYs when those plans execute.

Config note: `.planning/config.json` carries no `asvs_level` or `block_on`. This audit used ASVS L2
(control present and at the correct boundary) and the default `block_on: high`.

Counts: 26 numbered threats plus one T-280-SC row per plan (7) = 33 register rows. Closed (mitigate):
22. Accepted: 11 (T-280-04, 07, 13, 17 and the 7 T-280-SC rows). Open: 0.

## Threat register

Status vocabulary: closed (mitigation verified), accepted (documented accepted risk verified), open.

| Threat | Severity | Disposition | Status | Evidence |
|--------|----------|-------------|--------|----------|
| T-280-01 body in public issue | high | mitigate | closed | `scripts/prod-prober/arms/cron-obs.mjs` `judgeCronObs` non-2xx branch prints only `String(r.contentHead).length` ("body characters read, never printed"). Self-test marker scenario `ZqLeakMarker280Body` with a positive control (`scripts/prod-prober/run.mjs` about lines 2299-2436) passes in `--self-test` (142/142). |
| T-280-02 error_msg echo | high | mitigate | closed | `transportErrorTag` returns a member of the frozen `TRANSPORT_ERROR_TAGS` and never its input; the transport defect prints `tag=` only. Marker `ZqLeakMarker280Err` scenario (connection-like text, timed-out and not) passes. |
| T-280-03 unrecognised status | medium | mitigate | closed | Unrecognised-status detail prints `status.length` only; "no readable status" prints nothing. Marker `zqleakmarkerstatus` scenario passes. |
| T-280-04 measure-fail psql stderr (`seams.mjs:222`) | medium | accept | accepted | Deferred by `280-CONTEXT.md` "Resolved after research". `seams.mjs` is unchanged in the phase diff; stderr goes through `redact()`. Note: the new dispatch check adds a second caller of the same path (`res.measureFail` in `judgeDispatchSilent`); same deferral, and its query is a bare `count(*)`. |
| T-280-05 allocator-failed and unreadable details | medium | mitigate | closed | Details are built from run id, response id, timestamps, a status token that already passed `STATUS_TOKEN` and the closed healthy set, and an integer from `bodyFailed`. A self-test scenario asserts no `{` in either detail. |
| T-280-06 nested or foreign `failed` | medium | mitigate | closed | `bodyFailed` falls back to a regex anchored at head start on the key order status, processed, skipped, failed, with a mandatory `[,}]` terminator; the `JSON.parse` path requires a string `status`. Key order pinned on the wire in `analytics-service/tests/test_match_router.py` (+23 lines). |
| T-280-07 paging noise | low | accept | accepted | Base rate 0 failures in the 6 h window is recorded at `280-CONTEXT.md` line 53; paging on any failure is the founder's ruling. |
| T-280-08 token posted to a foreign host | critical | mitigate | closed | Migration `20261207120000_prod_prober_dispatch.sql`: `c_origin` and `c_path` constants, one-element `c_allowed_origins`, guard `IF NOT (c_origin = ANY (c_allowed_origins))`, URL built only as `c_origin` concatenated with `c_path`. The function takes no arguments (verify block step 1) and reads no setting for the destination. Catalogue verify step 5 asserts the one-origin allow-list text. Arm D7 rewrites the origin to a foreign host and asserts refusal, no post and no host echo, with a `RED-UNDER-M` twin. Observation: the guard compares two constants, so it is a tripwire against a future edit, not a runtime check; D7 proves it bites. |
| T-280-09 non-owner EXECUTE | high | mitigate | closed | `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role`, no GRANT. Verify block step 4 uses `aclexplode(COALESCE(proacl, acldefault(...)))` for any non-owner grantee plus `has_function_privilege` for the three API roles. Arm D1 with a post-apply `GRANT ... TO authenticated` twin. |
| T-280-10 header injection | medium | mitigate | closed | Trim with the explicit set of space, tab, CR and LF, then a regex test `v_tok ~ E'[\r\n]'` refuses an embedded break. Arm D4 (trim set narrowed twin) and arm D5 (guard-off twin; trailing break trimmed, embedded refused). |
| T-280-11 token or host echoed in RAISE | high | mitigate | closed | All RAISE texts are name-only (the duplicate message prints a row count; the destination message prints only the constant allow-list). D5, D6 and D7 assert the message carries neither token halves nor the foreign host. |
| T-280-12 swallowed post failure | medium | mitigate | closed | No `EXCEPTION WHEN` in the migration or the schema dump (only `RAISE EXCEPTION`). Arm D8 replaces `net.http_post` with a raising stub and asserts the function raises with the stub's own text; the twin wraps only the post in a handler. |
| T-280-13 token readable in `net.http_request_queue` | medium | accept | accepted | Written into `docs/runbooks/prod-prober-dispatch-go-live.md` "Blast radius" item 2 and F0, with the founder ruling `[280-PGNET-QUEUE-PUBLIC-READ]` (`280-CONTEXT.md` line 58, replaced ruling 3, 2026-12-08). Acceptance is conditional on F0 (the Data API does not expose `net`), a live founder check not yet run. |
| T-280-14 migration refuses on TEST and blocks PROD | high | mitigate | closed | The verify block reads the catalogue only (`pg_proc`, `pg_namespace`, `aclexplode`, `has_function_privilege`, `pg_get_functiondef`): no table read, no function call, no secret needed at apply. `node scripts/lint-migration-data-dependence.mjs`: 83 refusals, 83 allowlisted, 0 NEW. Plain `CREATE FUNCTION`, so a name collision fails loud. migration-reviewer and rls-policy-auditor remain a ship-loop gate, not a code artifact. |
| T-280-15 census floors by arithmetic | medium | mitigate | closed | `scripts/mutation-floors.mjs`: `FILES_FLOOR` 104, `ARMS_FLOOR` 1180, `WAIVED_CEILING` 0, each with a MEASURED comment quoting the full-run line (`arms: 1180/1180/0`, `lane-invocations: 1180`). `COMPARED_FLOOR` 151 comment records `SNAPSHOT_MISSING 1` with no allowlist row; the expected miss is a dated `snapshot-only` ratchet row in `scripts/dump-sql-functions.ts`. The `mutation-runner-floors`, `mutation-annotation-parser`, `gate-family-meta` and `lint-sql-gates` vitest files pass (one host-load timeout on the first run, green on re-run, as SUMMARY 04 records). |
| T-280-16 `inputs.trigger` into a shell body | medium | mitigate | closed | `.github/workflows/prod-prober.yml`: the only reference is `TRIGGER: ${{ inputs.trigger }}` in `env:` (line 299); the `run:` body reads `${TRIGGER:-}`. The `prod-prober-dispatch-wiring.test.ts` env-only check and its inline-injection CALIBRATION neuters pass. Downstream, `contactTrigger` maps the value onto the closed `CONTACT_TRIGGER_TOKENS`, so no environment text reaches the contact INSERT (a self-test scenario with an injection string passes). |
| T-280-17 write-access user dispatches `trigger=pg_cron` | low | accept | accepted | Stated in the workflow POSTURE LINE comment (RESEARCH Pitfall 6) and runbook Blast radius item 5. The issue step is event-agnostic. |
| T-280-18 red hourly check on main HEAD | high | mitigate | closed | The posture condition at workflow line 403 tests the event name for `schedule` OR `TRIGGER` for `pg_cron`, so the dispatched run exits 0; the migration body sends `"trigger":"pg_cron"` and the wiring test binds the two literals together. |
| T-280-19 runbook leaks token, id, email, path | high | mitigate | closed | Scan of the new runbook and the other two edited runbooks for `ghp_`, `github_pat_`, `sbp_`, `eyJ`, a home-directory path prefix, email and project-ref shapes: no hits in the Phase 280 additions. The same scan over the whole non-`.planning` phase diff and the phase's `.planning` additions finds no credential-shaped string or home path. The Vault step shows `<paste the token here>` only. |
| T-280-20 over-scoped token | medium | mitigate | closed | Runbook founder step 1: fine-grained, one repository, Actions read and write only, expiration required; step 2 records the expiry and a rotation reminder; Blast radius item 1 states it can dispatch any `workflow_dispatch` workflow in the repository. |
| T-280-21 token seen by an agent | critical | mitigate | closed (pre-live) | Runbook: the founder creates the token and stores it through the Vault UI; P2 reads `count(*)` from `vault.secrets` only ("decrypts nothing"); `decrypted_secrets` appears nowhere in the runbook's agent steps. Plan 06 acceptance criteria check the transcript. Not yet executed. |
| T-280-22 schedule write on the wrong database | high | mitigate | closed (pre-live) | Runbook P0 marker query (`shobj_description`) is first and aborts on NULL or a non-PROD answer; plan 06 repeats it. Not yet executed. |
| T-280-23 dead token silently restoring best-effort cadence | medium | mitigate | closed | The built design is stronger than the plan's Option A: `prober-dispatch-silent` (`cron-obs.mjs` `judgeDispatchSilent`, `DISPATCH_MIN_CONTACTS = 1` over 3 h on `metadata->>'trigger' = 'pg_cron'`) is armed once the committed manifest lists an active `prod_prober_dispatch` job and DISARMED (logged, no SQL) before; an unreadable manifest or count is a `measure-fail`, never green. A self-test scenario covers disarmed, armed-green, armed-red and the three measure-fail inputs. The runbook records expiry, rotation and first-tick classification. The 10 h 25 m watchdog is documented as backstop only. |
| T-280-24 `supabase db push` skipping TEST | high | mitigate | closed (pre-live) | Plan 06 Task 1 verifies the merge's `supabase-migrate.yml` run (`apply-test` then `apply`, both `success`) and forbids any CLI write in the transcript; runbook P1 verifies the function on PROD. Not yet executed. |
| T-280-25 success claimed from a post-hoc window | medium | mitigate | closed (pre-live) | The runbook measurement section fixes the acceptance (48 h, 90 percent coverage, 2 h max gap) before measuring and requires the window as two UTC instants chosen before reading. Not yet executed. |
| T-280-26 PROD read run against TEST | medium | mitigate | closed (pre-live) | The runbook measurement step runs the marker query first and it must name PRODUCTION. Not yet executed. |
| T-280-SC (plans 01 to 07, 7 rows) | low | accept | accepted | The phase diff touches no `package.json`, lockfile or `requirements*.txt`; no package was installed. |

## Accepted risks log

| Id | Risk | Accepted by | Conditions |
|----|------|-------------|------------|
| `[280-PGNET-QUEUE-PUBLIC-READ]` (T-280-13) | The dispatch bearer token is readable in `net.http_request_queue` through pg_net's PUBLIC grant for the seconds the row is queued | Founder, 2026-12-08, replaced ruling 3 (`280-CONTEXT.md` line 58) | Token fine-grained, single repository, Actions only, expiring; the row lives at most the 10 s timeout; the Vault analytics service key has the same exposure. Holds only while F0 reports `net` absent from the Data API exposed schemas; re-run F0 on any Data API change and on every token rotation. |
| T-280-04 | Redacted psql stderr can appear in a `measure-fail` detail (`seams.mjs:222`) | Deferred in `280-CONTEXT.md` "Resolved after research" | Outside OPSA-02's named kinds; the runner's redactor scrubs secrets. Now also reachable from the dispatch check's count query (bare `count(*)`, no remote text). |
| T-280-07 | Hourly paging if match-engine failures are routine | Founder ruling; base rate 0 in the 6 h window on 2026-12-07 | Revisit if the measured rate rises. |
| T-280-17 | A write-access user can soften one run's exit code with `trigger=pg_cron` | Plan 05 | The issue is still filed; documented in the workflow and the runbook. |
| T-280-SC | No packages installed | Plans 01 to 07 | Re-check if a later plan adds a dependency. |

## Unregistered flags

None. Every SUMMARY `## Threat Flags` section (plans 01 to 05) reads "None" or maps to a registered
threat; plans 06 and 07 have no SUMMARY yet. Auditor observations, none a threat-model gap:

1. The T-280-04 deferred path has one new caller (`judgeDispatchSilent`); covered by the same acceptance.
2. `docs/runbooks/match-engine.md` lines 20 and 149 carry a founder contact email. Both lines pre-date
   this phase (the phase's edit to that file adds only the OPSA-05 correction notes), so they are out of
   scope for T-280-19, but the repository is public.
3. T-280-21 to T-280-26 and the F0 precondition of the accepted residual are unproven until the live
   steps run. Re-verify against `280-06-SUMMARY.md` and `280-07-SUMMARY.md`: marker output verbatim, a
   `count(*)`-only Vault read, the `supabase-migrate.yml` run id, and the window written before the reading.

## Evidence runs (no PROD or TEST access used)

- `node scripts/prod-prober/run.mjs --self-test`: `SELF-TEST PASSED: 142/142 scenarios`.
- `npx vitest run` on `prod-prober-dispatch-wiring`, `prod-prober-wiring`, `prod-prober-incident`: 3 files, 170 tests passed.
- `npx vitest run` on `mutation-runner-floors`, `mutation-annotation-parser`, `gate-family-meta`, `lint-sql-gates`: passed on re-run (the first run had one host-load timeout).
- `node scripts/lint-migration-data-dependence.mjs`: 83 refusals, 83 allowlisted, 0 NEW.
- SQL arms D1 to D8 in `supabase/tests/test_prod_prober_dispatch.sql` were read, not executed (the lane needs a local Postgres). Their mutation twins are the `RED-UNDER-M` lines; the 1180/1180/0 measurement is quoted from the plan 04 SUMMARY, not re-run here.
