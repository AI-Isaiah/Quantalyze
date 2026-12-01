# Phase 249: TESTLANES - Context

**Gathered:** 2026-12-01
**Status:** Ready for planning

<domain>
## Phase Boundary

Every test lane runs what it claims (ROADMAP Phase 249, requirements LANE-01..LANE-04):

- **LANE-01 Live-DB ledger.** `scripts/live-db-execution-ledger.txt` reads `ENTRY_COUNT = 0` (and `ENTRY_CEILING` moves to 0 with it) with no assertion weakened, no test deleted, no `skipIf` added. Seven lines today: six `wizard-rpcs-live-db` arms (42501 at the GRANT layer because they seed by calling `create_wizard_strategy` as `authenticated`, which Migration B `20260814120000` withdrew) and one `sanitize-user-rpc` arm (P916, K1 baseline privilege state, C8 thrown error).
- **LANE-02 Fence timeouts.** `_rpc_retry_timeout` in `analytics-service/tests/test_compute_jobs_fencing.py` ends in `pytest.skip` after a sustained read timeout. It must FAIL instead. `rpc` stays in `_NON_IDEMPOTENT_BUILDER_METHODS` (`analytics-service/tests/live_db_transport.py`); it is never put back on the retried side.
- **LANE-03 Lint cache.** `npm run lint` runs `eslint --cache` and CI restores `node_modules/.cache/.eslintcache` with a prefix `restore-keys` fallback (and `contracts.yml` also runs `eslint --cache`). The gate must report the same warnings cold and warm.
- **LANE-04 PROD image.** Measure locally, on PROD's image version, whether a function EXECUTE denial after `SET ROLE` crashes a backend. Never against PROD. Record the verdict; if it crashes, fix the exposure.

Out of scope: any other TODOS entry; the lane pin stays at `17.6.1.113` or above.

</domain>

<decisions>
## Implementation Decisions

### LANE-01 wizard arms (founder ruling, 2026-12-01)
- Founder ruling, verbatim: "Re-seed as service (Recommended)". Each of the six `wizard-rpcs-live-db` arms re-points its seed to a `service_role` `create_wizard_strategy` call and keeps its own assertion (finalize and trigger arms still act as `authenticated` where they do today). The arm "happy path (as `authenticated` …)" becomes a `service_role` happy path, and an invariant assertion is added: an `authenticated` call to `create_wizard_strategy` is refused with "permission denied for function". No migration; `authenticated` EXECUTE is not granted back. — **Reversibility:** costly — it fixes what the live-DB corpus asserts about Migration B (`20260814120000`), and reversing it means a grant migration through the serial PROD apply lane.
- The "rejects calls where p_user_id does not match auth.uid" arm keeps 42501 for the wrong reason (the grant layer, per the module header); the plan must make it assert the reason it names or record why it stays, without weakening it.

### LANE-01 sanitize_user P916 (ruling relayed by the main session, 2026-12-01)
- Research measured the 7th ledger line is NOT a lane-privilege artifact: `sanitize_user` succeeds on the lane, then GoTrue `admin.getUserById` fails ("Database error loading user") because `sanitize_user` writes `auth.users.banned_until = 'infinity'`, which GoTrue cannot scan into a Go time; `listUsers` returns 500 once any user is infinity-banned. PROD read-only 2026-12-01 (marker named PRODUCTION): 0 of 37 `auth.users` rows carry `banned_until = 'infinity'`, so no repair of existing rows is needed.
- Ruling, verbatim from the main session: "Take option C. This is a root-cause product fix, which is house policy, so it needs no founder escalation." One migration re-bases `sanitize_user` on its latest definition across all migrations and changes ONLY the ban value to a finite far-future timestamp (one value, picked in the plan), with a comment saying why 'infinity' breaks GoTrue. The P916 arm stays as it is. A test pins the finite value and goes RED when 'infinity' is put back. migration-reviewer and rls-policy-auditor must be clean; it ships through the one serial migration lane; the baseline re-dump after the PROD apply is pre-authorized. The deletion-cascade `quantalyze.sanitize_in_progress='on'` exemptions stay intact. — **Reversibility:** one-way — a migration applied to TEST then PROD on merge.

### LANE-04 verdict routing (main session, 2026-12-01)
- "LANE-04: measure it, then bring me the verdict." Measure `.104` and `.113` locally (incl. the `GRANT <role> TO CURRENT_USER` shape research found crashing `.113` in Phase 243), record verbatim, and send the verdict to the main session before any exposure fix is decided.

### LANE-04 PROD facts measured at discuss time (read-only, MCP, marker query first: the marker named PRODUCTION)
- PROD's Management API reports database version `17.6.1.104` (engine 17, release channel ga), measured 2026-12-01.
- PROD's `supautils.hint_roles` is `anon, authenticated, service_role`, and supautils is loaded through `session_preload_libraries`, measured 2026-12-01. That is the configuration under which `.104`..`.112` crashed on the lane (supautils 3.2.0), so the local measurement must run `17.6.1.104` with this exact `hint_roles` value.
- The measurement reuses `scripts/local-stack/function-denial-probe.sql` (the lane's boot probe shape) against a throwaway `supabase/postgres:17.6.1.104` container, plus a PostgREST-shaped variant (`authenticator` + `set_config('role', …)`), and records the verbatim outcome.
- If it crashes, the exposure fix is upgrading PROD's Postgres to `17.6.1.113` or later. That is a PROD infrastructure action with a restart window, so it goes to the founder as a decision with the measured verdict; the phase also records which PROD callers can reach the crash shape (PostgREST did not on the lane; the SQL editor's role impersonation and any `SET ROLE` script can).

### LANE-04 founder ruling on the measured verdict (relayed by the main session, 2026-12-01)
- Verdict (plan 05, throwaway local containers): 17.6.1.104 crashes 3/3 on V1 (postgres session SET LOCAL ROLE to a hint role, then refused EXECUTE); 17.6.1.113 survives V1 3/3; V2 (PostgREST shape) survived both; V3 (`GRANT <role> TO CURRENT_USER`) crashes BOTH .104 and .113 3/3.
- Founder ruling, verbatim: "Rule now, upgrade later (Recommended)". (1) A dated interim operating rule in CLAUDE.md names both shapes, banned in any PROD or TEST session: SET [LOCAL] ROLE to a hint role followed by a possibly-refused function call, and GRANT <role> TO CURRENT_USER. (2) The TODOS entry `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` stays as a founder-owned infra item: upgrade PROD Postgres to 17.6.1.113 or later when a restart window suits; V3 stays even after the upgrade. (3) The author-time migration guard (refusing executable role switches and GRANT ... TO CURRENT_USER in supabase/migrations) is booked as a TODOS entry, not built in 249. — **Reversibility:** costly — an operating rule every session reads, and an infra item owned by the founder.

### Decided autonomously
- [LANE-02] Q: "What does a sustained fence RPC timeout do?" → Selected: "`_rpc_retry_timeout` ends in `pytest.fail` (type-only message, as today) instead of `pytest.skip`; `rpc` stays non-idempotent in the transport wrapper" — test-only helper, a one-function change.
- [LANE-02] Q: "Add a read-only RPC allowlist?" → Selected: "Only if research shows a fence-file RPC that is genuinely read-only and timeout-prone; the fence RPCs named in the file (`defer_compute_job`, `mark_compute_job_failed`, `advance_sync_cursor`) are writes, so an allowlist would not cover them" — test transport only.
- [LANE-03] Q: "How does the lint gate become cache-independent?" → Selected: "CI lints without the ESLint result cache (drop the `Cache ESLint` step and use a no-cache invocation in CI and `contracts.yml`), keep `--cache` for local dev only if a test pins that CI never uses it; a test asserts cold and warm runs report the same warnings" — CI config, cheap to revert.
- [PROOF-01] Q: "How are gates proven?" → Selected: "Each gate neutered on a copy, RED with its named arm, restored by `cp` from a byte backup and `cmp`, GREEN, verbatim in the plan SUMMARY" — ROADMAP criterion 5.

### Claude's Discretion
- Plan split and wave layout across the four requirements.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `scripts/live-db-execution-ledger.mjs` (`--generate`, `--self-test`, `routeKind`, `K3_ARMS`, `ENTRY_CEILING`) and `src/__tests__/live-db-execution-ledger.contract.test.ts`.
- `scripts/local-stack/run.sh` (`LANE_PG_VERSION=17.6.1.113`, `probe_function_denial_survives`) and `scripts/local-stack/function-denial-probe.sql`.
- `analytics-service/tests/live_db_transport.py` (`wrap_live_db_client`, `_NON_IDEMPOTENT_BUILDER_METHODS`, `TransportRetryExhausted`).
- `src/lib/test-helpers/live-db` (`createLiveAdminClient`, `createTestUser`, `cleanupLiveDbRow`).

### Established Patterns
- Shrink-only ledgers with a dated header note per change; ceiling moves down in the same commit.
- Public repo: verdicts, never specimens; no PROD ids or hosts in tracked text.

### Integration Points
- `.github/workflows/ci.yml` `frontend-lint` job (`Cache ESLint` step), `frontend-live-db-lane`, `python`; `.github/workflows/contracts.yml` eslint step. ci.yml is about 406 KB against a 460,800-byte gate; coordinate ci.yml edits with Phase 248 SQLGATES2.

</code_context>

<specifics>
## Specific Ideas

- The six wizard arms' module header already prescribes the closing act ("re-point it at a service_role client, or delete it in favour of the SQL gate").
- TODOS entries closed by this phase, to delete in the ship PR and name in the CHANGELOG: `[164.9-LIVEDB-LANE-EXECUTION-CENSUS]`, `[164.4.2-WIZARD-ARMS-SEED-AS-AUTHENTICATED]`, `[164.9-RPC-RETRY-NARROWED-SKIP-REOPENED]`, `[LINT-CACHE-MASKS-WARNINGS]`, `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` (the last only once the exposure is measured and, if crashing, fixed or explicitly routed by the founder).

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope

</deferred>
