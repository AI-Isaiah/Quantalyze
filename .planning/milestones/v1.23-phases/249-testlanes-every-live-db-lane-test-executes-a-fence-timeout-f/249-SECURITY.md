---
phase: 249-testlanes-every-live-db-lane-test-executes-a-fence-timeout-f
audited: 2026-12-01
asvs_level: 1
block_on: high
diff_base: 779b9f4c4
head: 8e3347254
verdict: SECURED
threats_total: 28
threats_closed: 28
threats_open: 0
---

# Phase 249 TESTLANES: Security Verification

Scope: the `<threat_model>` blocks of plans 249-01..05, verified against code at HEAD (`779b9f4c4..8e3347254`, later fixes per `249-REVIEW.md`). The asvs_level and block_on values are assumed defaults (the repo config carries neither); no OPEN threat exists at any level.

## Threat register

| ID | Sev | Disp | Status | Evidence |
|----|-----|------|--------|----------|
| T-249-01 | high | mitigate | CLOSED | `analytics-service/tests/test_compute_jobs_fencing.py:791-799` `_rpc_retry_timeout` ends in `pytest.fail(...)` on any `httpx.TimeoutException` or `TransportRetryExhausted` whose `last_exc_type` is one (type-classified, no skip path). Pins at `:804-818` (sustained timeout) and the exhausted-retry arm at `:845`. |
| T-249-02 | medium | mitigate | CLOSED | Helper calls `fn()` exactly once (`:792`); no loop. `test_rpc_retry_timeout_calls_the_rpc_exactly_once` (`:822-832`) pins count == 1. `rpc` remains in `_NON_IDEMPOTENT_BUILDER_METHODS` (`analytics-service/tests/live_db_transport.py:147`, applied at `:361`). |
| T-249-03 | medium | mitigate | CLOSED | Message is `type(...).__name__` only (`:797-799`). Review WR-01 (chained-text leak) was fixed in `60d593d7b`: `pytest.fail` now runs OUTSIDE the `except` block, so `Failed` has no `__context__`. The pin asserts the `.invalid` host is absent AND `__context__ is None and __cause__ is None` (`:815-818`). |
| T-249-04 | high | mitigate | CLOSED | Non-timeout branch does a bare `raise` (`:795`), preserving the same object. `test_rpc_retry_timeout_reraises_a_non_timeout_error_unchanged` pins identity and count (`:835-849`). |
| T-249-05 | medium | mitigate | CLOSED | `package.json:11` `"lint": "eslint --no-cache src/ && ..."`. `src/__tests__/lint-gate-cache-free.test.ts` (B1 cold-vs-warm) passes (vitest run, `--cache=false`). |
| T-249-06 | medium | mitigate | CLOSED | `ci.yml` diff removes the whole "Cache ESLint" step (`actions/cache` on `.eslintcache`). `grep` of `.github/workflows/` finds no ESLint cache path or `--cache` flag; remaining `actions/cache` steps are npm and `.next`. P2/P3 pins pass. |
| T-249-07 | low | mitigate | CLOSED | `.github/workflows/contracts.yml:60` `npx eslint --no-cache src/`. |
| T-249-08 | low | mitigate | CLOSED | Added-lines sweep of the whole diff (3093 lines) finds no home path, `/private/tmp`, `/var/folders` or username. |
| T-249-09 | high | mitigate | CLOSED | `supabase/migrations/20261201150000_sanitize_user_finite_ban.sql:251` `banned_until = '9999-12-31 00:00:00+00'::timestamptz`. Self-verify rejects `'infinity'` (`:318-319`) and requires the finite literal (`:321-322`). `supabase/schema/functions/sanitize_user.sql` snapshot carries the same. S1..S4 pin passes; S3 calibration twin turns red on infinity. P916 live arm asserts GoTrue reads it. |
| T-249-10 | high | mitigate | CLOSED | Far-future literal required exactly (`:321-322`); S1 pin (`sanitize-user-finite-ban.test.ts:135`); re-login refusal asserted in `src/__tests__/sanitize-user-rpc.test.ts:316-320`. |
| T-249-11 | high | mitigate | CLOSED | Extracted function statement diffed against `20261124120700_sanitize_user_attempt_failures.sql`: differences are exactly the ban value, the new comment, and one reworded comment (3 hunks). `quantalyze.sanitize_in_progress` set_config line retained (`:61`), asserted at `:324-325`; S4 pin (`:172`). Self-verify checks erasure arms (`:329-340`). |
| T-249-12 | medium | mitigate | CLOSED | Self-verify reads only `pg_proc`/`pg_get_functiondef` (`:303-342`). The `DO $repair$` block (`:288-294`) is an idempotent UPDATE with no data-dependent RAISE. `node scripts/lint-migration-data-dependence.mjs`: `83 refusal(s), 83 allowlisted, 0 NEW`. |
| T-249-13 | medium | mitigate | CLOSED | `prod-body-ack: 74620c9c...99ec` (`:34`). Independently reproduced locally: `sql-body-normalize --diff-bodies` of the new snapshot against `779b9f4c4`'s snapshot prints `74620c9c...` in the `live` column. Migration text states it is earned only if VAC-04 on the PR reports the same hash. |
| T-249-14 | low | mitigate | CLOSED | Migration header and messages are verdict-only; sweep finds no GoTrue log specimen, PROD id, host or DSN. Skip-trailer and AI-attribution sweep of `git log 779b9f4c4..HEAD` messages: 0 hits. |
| T-249-15 | high | mitigate | CLOSED | `src/__tests__/wizard-rpcs-live-db.test.ts:253-290`: `ownerClient.rpc("create_wizard_strategy", ...)` for matching and mismatching `p_user_id` asserts `data` null, code `42501`, message `permission denied for function create_wizard_strategy`, and zero `api_keys` rows via `admin`. Added-lines sweep finds NO `GRANT EXECUTE`/`GRANT ... ON FUNCTION` anywhere; the only migrations in the diff (`20261201150000` and its rollback) contain 0 `GRANT`/`REVOKE`. |
| T-249-16 | high | mitigate | CLOSED | `scripts/live-db-execution-ledger.txt:119` `# ENTRY_COUNT = 0`; `.mjs:135` `ENTRY_CEILING = 0`; `.mjs:165` `EXECUTED_FLOOR = 425` enforced at `:447-452` (closes SFH SF-M1). `--self-test`: 23 cases, red and green observed. Contract test (RATCHET STALE F1, shrink-only F4) passes. |
| T-249-17 | medium | mitigate | CLOSED | `beforeAll` throws when a user or signed-in client is missing (`wizard-rpcs-live-db.test.ts:113-120`). Review WR-02 also fixed in `fc04868fd`: the three category-guarded arms now `throw new Error(NO_CATEGORY_MESSAGE)` (`:177-178`, `:307-309`, and the two sibling arms). |
| T-249-18 | critical | mitigate | CLOSED | No plan-04 source change reaches a database. `249-04-SUMMARY.md:71`: `--assert-local-handoff` reported loopback, exit 0; marker query on the private lane returned the stock local text (names neither PRODUCTION nor TEST); `:156-163` teardown asserted `surviving quantalyze containers -> 0`. No `supabase db push`, `--linked`, `--project-ref` or `--db-url` in any changed file. This is documentary evidence for the runtime act; the code-level evidence is the absence of any PROD/TEST path in the diff. |
| T-249-19 | low | mitigate | CLOSED | Ledger lines are module/kind/class/arm only (ledger now empty). Contract test specimen scan (`live-db-execution-ledger.contract.test.ts:194`) passes. No DSN, port, key or host in added lines (the only `host:port` strings are the fictitious `.invalid` / `HOSTMARK.example` fixtures). |
| T-249-20 | medium | mitigate | CLOSED | `249-04-SUMMARY.md:156-163` teardown asserted, 0 containers, no image pruned. Runtime act, documentary evidence. |
| T-249-21 | high | transfer | CLOSED | Measured and transferred to the founder: `249-05-SUMMARY.md` verdict (V1 crashes `.104`, survives `.113`); `CLAUDE.md` dated CORRECTED note plus the INTERIM OPERATING RULE; `TODOS.md:4274` `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` founder-owned infra entry. |
| T-249-22 | medium | transfer | CLOSED | `GRANT <role> TO CURRENT_USER` measured crashing both images; stated in `CLAUDE.md` interim rule (rule survives the upgrade); 0 executable occurrences in migrations recorded; guard booked at `TODOS.md:4297` `[249-MIGRATION-ROLE-SWITCH-GUARD]`. |
| T-249-23 | critical | mitigate | CLOSED | Plan 05 made 0 commits and changed no tracked source (`249-05-SUMMARY.md` front matter `commits: 0`). The SUMMARY states local containers with no published port and no PROD/TEST connection. Documentary evidence for the runtime act; no code path in the diff can reach PROD. |
| T-249-24 | medium | mitigate | CLOSED | SUMMARY: disk precondition enforced (stopped at the first dispatch), `lane249-` names removed by exact name, `.104` image removed, `.113` kept, no prune. |
| T-249-25 | low | mitigate | CLOSED | `249-05-SUMMARY.md` and the `CLAUDE.md`/`TODOS.md` additions carry tags, SHOW values, exit codes, counts and SQLSTATE only. The image digest quoted is a public registry digest, not a container id. No host, path or ref added. |
| T-249-SC (x5) | low | accept | CLOSED | `package.json` diff is the one `lint` script line only; no lockfile or dependency change in `git diff --stat 779b9f4c4..HEAD`. |

## Specific checks requested

- Public-repo disclosure: none of home paths, hosts, DSNs, PROD refs, UUIDs, JWT-shaped strings, or skip-ci trailers in any added line, SUMMARY, ledger, CLAUDE.md or TODOS diff. A shared-TEST project ref string appears in `test_compute_jobs_fencing.py` docstring; it is PRE-EXISTING (3 occurrences at `779b9f4c4`, 0 in added lines), not introduced here.
- Type-only failure messages: closed, see T-249-03 (chain removed by moving the fail out of `except`).
- `sanitize_user`: SECURITY DEFINER and `SET search_path = public, pg_catalog` unchanged (`:42-43`, verified again in self-verify `:314-316`); no GRANT/REVOKE in migration or rollback, so `CREATE OR REPLACE` keeps the ACL; `sanitize_in_progress` intact. Rollback function statement is byte-identical to `20261124120700`'s.
- Wizard GRANT invariant: closed, T-249-15.
- LANE-04 never touched PROD: no tracked change; see T-249-18/23 for the limit of this evidence.

## Informational (not threats, not counted)

- Unregistered flags: none (plan SUMMARYs list none; plan 05 states "Threat Flags: None").
- Recorded SFH LOW/INFO items (non-timeout transport errors interpolated into `pytest.raises` messages in the fence file; loopback lane only; self-verify regex scope) remain below threshold per repo rule and are not tracked here.
- Residual transition notice: the rollback script (manual, never auto-applied) reinstates the infinite ban by design.

## Not measured by this audit

- Python unit tests for `_rpc_retry_timeout` were not executed here (no analytics venv in this worktree); closure rests on code reading plus the pin text, and on review's own measured chain check.
- Plan 04/05 runtime acts (loopback handoff, container-only measurement, teardown) are verified through SUMMARY readings and the absence of any PROD-reaching change, not re-run (Docker and DB access were out of scope).
- VAC-04's live PROD hash comparison is a PR-time gate and was not run here (pending in `249-VERIFICATION.md` human item).
