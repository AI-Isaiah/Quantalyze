---
phase: 248
slug: sqlgates2-sql-gate-censuses-fail-when-an-axis-drifts-and-app
status: verified
threats_open: 0
asvs_level: 1
block_on: high
audited_at_sha: eeefa6171
created: 2026-12-02
---

# Phase 248 - Security

Audit of the declared `<threat_model>` blocks of plans 248-01 to 248-05 against `git diff origin/main...HEAD -- . ':!.planning'` (22 files), plus the review fix-round mitigations and five cross-cutting checks. Result: 33 of 33 register rows closed (27 mitigate, 6 accept: T-248-22 and five T-248-SC), 0 open.

## Threat Verification

| Threat ID | Category | Severity | Disposition | Status | Evidence |
|-----------|----------|----------|-------------|--------|----------|
| T-248-01 | Info disclosure (anon route reads api_key_id/*) | medium | mitigate | CLOSED | `src/lib/anon-strategies-projection.test.ts`: route axis derived from `PUBLIC_ROUTES` (describe at :469), `ANON_GATE_LITERAL` + `IMPLICIT_PUBLIC_ROUTES` pinned (:60-71, :484-495), every route resolves or is excluded with a reason (:501). |
| T-248-02 | Tampering (stale exemption) | medium | mitigate | CLOSED | `ANON_ROUTE_EXEMPTIONS` keyed by file + select + auth literal (:90); each must match exactly one flagged select, 0 = stale, 2+ = duplicate (:548-560). |
| T-248-03 | Info disclosure (queries.ts readers) | medium | mitigate | CLOSED | `READER_CLASSES` holds 10 entries; found set equals the table both ways (:584-591); non-exported holders refused (:580); per-class rules (:622-642). |
| T-248-04 | Repudiation (empty parse) | low | mitigate | CLOSED | Floors: `PUBLIC_ROUTES` parse >= 20 (:479), scanned files > 20 (:522), queries.ts holders >= 10 (:573). |
| T-248-05 | Info disclosure (hidden-column exemption) | medium | mitigate | CLOSED | `supabase/tests/test_strategies_anon_grants.sql` GRANT 5a (:198) and 5b (:212) with RED-UNDER twins. |
| T-248-06 | Info disclosure (unpublished analytics row) | medium | mitigate | CLOSED | `test_strategy_analytics_trade_fetch_provenance.sql` arms 7-SETUP/7-OWN/7/7b (:358-415). |
| T-248-07 | Tampering (authenticated UPDATE) | medium | mitigate | CLOSED | Arms 8 and 8b (:438, :458). |
| T-248-08 | Tampering (stamp trigger) | medium | mitigate | CLOSED | Arms 9-SETUP/9-WROTE/9/9b on the real trigger (:480-543). |
| T-248-09 | Info disclosure (rollback backup table) | high | mitigate | CLOSED | `supabase/migrations/down/20261010130000-rollback.sql`: `ENABLE ROW LEVEL SECURITY` and `REVOKE ALL ... FROM PUBLIC, anon, authenticated` directly after the `CREATE TABLE`, inside the single `BEGIN ... COMMIT` (no commit between). |
| T-248-10 | Repudiation (data loss) | medium | mitigate | CLOSED | Same file: `SHARE ROW EXCLUSIVE` lock, `CREATE TABLE` (no IF NOT EXISTS), counted `$backup$` block RAISEs on mismatch before any DROP. |
| T-248-11 | Tampering (floor stale) | low | mitigate | CLOSED | `scripts/mutation-floors.mjs` `FILES_FLOOR = 103`, `ARMS_FLOOR = 1145`, `WAIVED_CEILING = 0`; `mutation-runner-floors.test.ts` passes (ran: 5 files, 243 tests green). |
| T-248-12 | EoP (seeded/recorded-only passes as crossed) | high | mitigate | CLOSED | `.github/workflows/supabase-migrate.yml` ledger-class CASE (:1068-1070), only `applied` tolerated (:1157-1166), `proven_versions` built from `$2 == "applied"` (:1183); executed by `supabase/tests/test_apply_test_ledger_class.sql` plus the workflow-text equality pin. |
| T-248-13 | Tampering (unreadable ledger = all applied) | high | mitigate | CLOSED | `exit 1` on psql failure (:1076-1080), unparseable row (:1082-1090), empty ledger (:1092-1095), `pushed-migration-files.mjs` exit 2 -> refusal (:1107-1109), name-status read failure (:1127-1131). |
| T-248-14 | Tampering (no-op tolerance widened) | high | mitigate | CLOSED | Tolerated only when `versions` is empty (:1140-1146); deleted paths kept by `pushed-migration-files.mjs` (not filtered by status); unclassifiable paths refuse (:1135-1139); exact string `no-version-changed` published (:1202). |
| T-248-15 | Info disclosure (psql stderr in public log) | medium | mitigate | CLOSED | See "Public log" check below. |
| T-248-16 | Script injection (event fields) | medium | mitigate | CLOSED | `PUSH_BEFORE_SHA` / `PUSH_FORCED` set in `env:` (:1016-1017); parsed workflow shows no `${{` in any `run:` of all 8 jobs; test pin at `supabase-migrate-test-first.test.ts:759`. |
| T-248-17 | DoS (shallow clone) | medium | mitigate | CLOSED | apply-test checkout `fetch-depth: 0` + `persist-credentials: false` (:391), setup-node SHA pin; pinned by test at :667. First live run is the merge (recorded expectation, not a gap). |
| T-248-18 | EoP (dispatch re-run applies unproven version to PROD) | high | mitigate | CLOSED | `apply` job (:1768-1782): PROD dry-run plan versions not in `PROVEN_ON_TEST` refuse before `db push`; runs on push and dispatch; empty proof set + non-empty plan refuses (awk with n=0). `apply` needs `apply-test.result == 'success'` (:1719). |
| T-248-19 | Tampering (zero-applied tolerance) | high | mitigate | CLOSED | `[ "${NOOP_VERDICT}" = "no-version-changed" ]` exact compare (:1842), every other value exits 1. |
| T-248-20 | Script injection (job outputs) | medium | mitigate | CLOSED | `PROVEN_ON_TEST` / `NOOP_VERDICT` via `env:` (:1747-1748); no `${{` in `run:`; values are validated 14-digit versions plus fixed word, newlines flattened before `GITHUB_OUTPUT` write. |
| T-248-21 | Repudiation (misleading remedy) | medium | mitigate | CLOSED | Both zero messages and the proof refusal say "ship a NEW migration version"; `docs/runbooks/migration-failure.md` Failure mode 3 forbids `repair --status applied` on TEST. |
| T-248-22 | DoS (missing proof set blocks deploy) | low | accept | CLOSED (accepted) | Fail closed is intended; remedy documented in the refusal text and plan. |
| T-248-23 | EoP (CLI reaching TEST/PROD) | high | mitigate | CLOSED (process control) | Execution-time control, no code artifact. 248-05-SUMMARY records scratch workdir, loopback `--assert-local-handoff` exit 0, marker query result, and no connection to TEST/PROD. Added tracked text holds no DSN. |
| T-248-24 | Tampering (applied migration edited) | medium | mitigate | CLOSED | `applied-migration-forward-corrections.test.ts` `APPLIED_SHA256` equals the live `sha256sum` of `20260907130000_*.sql` (`...bb98f3`); no `supabase/migrations/20*.sql` file changed in the diff (only `down/`). |
| T-248-25 | Repudiation (correction not findable) | low | mitigate | CLOSED | `docs/migration-forward-corrections.md` register parsed by the pin (SFH-4 malformed-row guard); runbook links it (`migration-failure.md:102`). |
| T-248-26 | Info disclosure (DSN/home path in tracked text) | medium | mitigate | CLOSED | See "Secrets scan" below. |
| T-248-27 | DoS (Docker left running) | low | mitigate | CLOSED (process control) | 248-05-SUMMARY:135-145: `--assert-teardown` exit 0, empty `docker ps -a` and `docker volume ls`. |
| T-248-28 | Repudiation (TODOS drift) | low | mitigate | CLOSED | Closed ids removed from `TODOS.md` (3 headings + the `164.8-APPLYTEST-CANNOT-TELL-SEEDED-FROM-APPLIED` entry removed); id has 0 hits in `TODOS.md` and `analytics-service`. |
| T-248-SC (x5, plans 01-05) | Supply chain | low | accept | CLOSED (accepted) | No package manifest or lockfile in the diff; `setup-node` uses the SHA pin already present in the file. |

## Review fix-round mitigations (248-REVIEW.md)

| Finding | Status | Evidence |
|---------|--------|----------|
| CR-01 (edited version reaches PROD) | CLOSED | `supabase-migrate.yml:1101-1199`: push range read on every push; versions with a non-A status or more than one commit (`git log -- 'supabase/migrations/<v>_*.sql'`, quoted glob) are excluded from `proven` unless this run applied them; unreadable name-status refuses. Executed scenarios with calibrations in `supabase-migrate-test-first.test.ts`. |
| WR-01 (`repair --status applied` row) | CLOSED (documented limit) | Dated comment beside the CASE (:1055-1067) and runbook Failure mode 3 rule. The CLI writes a repaired row byte-identical to an executed one, so no gate can detect it; recorded as R2-IN-05 (INFO). |
| WR-02 (backup without write lock) | CLOSED | `LOCK TABLE public.strategy_analytics IN SHARE ROW EXCLUSIVE MODE` before the `CREATE TABLE ... AS`, in-transaction under `lock_timeout = '3s'`. |
| SFH-1 | CLOSED | Dispatch scenario asserts `proven_versions` is exactly V3 with a widening calibration. |
| SFH-2 | CLOSED | `test_apply_test_ledger_class.sql` (5 arms with twins) plus the CASE-equality pin. |
| SFH-3 | CLOSED | `stripComments` applied to the owner-scope chain (`anon-strategies-projection.test.ts:306`), regression arm at :596-615 (SFH-5 guard). |
| SFH-4 | CLOSED | Malformed register rows collected and asserted empty, with a calibration. |
| SFH-5 | CLOSED | Calibration for the SFH-3 comment strip (commit f9641c24a). |

## Cross-cutting checks

- **Workflow script injection: PASS.** A YAML parse of `.github/workflows/supabase-migrate.yml` found no `${{` inside any step `run:` in any of the 8 jobs. Every `github.event.*`, `needs.*` and `steps.*.outputs.*` expression is under `env:` or `outputs:`. `PUSH_BEFORE_SHA` is validated as hex by `pushRangeFiles` before the `git diff` that uses it.
- **Public log does not print the TEST DSN, host or DB user: PASS.** The derived DSN is registered with `::add-mask::` (:475) and never echoed. The new ledger read sends stdout and stderr to `${RUNNER_TEMP}` files (:1071); on failure it emits the annotation first and then stderr through `scripts/redact-psql-stderr.sed` (workspace-rooted, `|| echo` withhold fallback, :1076-1080). The other new stderr prints (`pushed-range.err`, `pushed-status.err`) come from a node helper and local `git`, which hold no connection data. The ledger file holds only `version|class`. An executed arm asserts the host and IP are absent from the output.
- **Rollback backup table: PASS.** RLS enabled and `REVOKE ALL` from PUBLIC, anon, authenticated, in the same transaction as the `CREATE TABLE`. The `down/` file is outside the auto-apply glob.
- **Secrets, PROD ids, emails, home paths: PASS.** Scanned all 3354 added lines of the non-`.planning` diff: 0 home paths, 0 PROD project ref (the existing pin in `src/lib/test-safety.ts` is not in the diff), 0 JWT/AKIA/ghp/sk/sb_ tokens, no real hostnames. Only matches are RFC-reserved placeholders (`pooler.example.invalid`, `203.0.113.7`) and `noreply@github.com` as a test git identity.
- **Test run:** `vitest run` on the five phase test files: 5 files, 243 tests, all passed. Working tree stayed clean.

## Unregistered Flags

None. All five SUMMARY `## Threat Flags` sections read "None".

## Accepted Risks Log

| ID | Risk | Rationale |
|----|------|-----------|
| T-248-22 | A missing or empty proof set blocks a legitimate PROD deploy | Fail closed is intended; re-run after apply-test succeeds. |
| T-248-SC | No package installed or changed | Verified: no manifest or lockfile in the diff. |
| R2-IN-05 | A `migration repair --status applied` row on TEST is indistinguishable from an executed one | CLI limitation; control is the runbook rule (Failure mode 3). INFO, not blocking. |

## Notes (non-blocking)

- T-248-23 and T-248-27 are execution-time controls; the audit read their evidence from 248-05-SUMMARY and could not re-run them. No code path in the diff can reach TEST or PROD.
- The marker query in plan 05 returned PostgreSQL's default comment rather than NULL; the loopback gate was the operative control (recorded in the SUMMARY).
- T-248-17: the first live `apply-test` with the new logic is this phase's merge push.

**threats_open:** 0
