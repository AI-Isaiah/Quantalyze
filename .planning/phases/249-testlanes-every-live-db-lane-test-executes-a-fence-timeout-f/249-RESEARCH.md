# Phase 249: TESTLANES - Research

**Researched:** 2026-12-01
**Domain:** test-lane integrity (vitest live-DB lane + its execution ledger, pytest fence RPC transport, ESLint cache in CI, supautils image crash exposure)
**Confidence:** HIGH on LANE-01/02/03 (measured on the lane and in code this session), MEDIUM on LANE-04 (recipe only; the executor measures)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**LANE-01 wizard arms (founder ruling, 2026-12-01)**
- Founder ruling, verbatim: "Re-seed as service (Recommended)". Each of the six `wizard-rpcs-live-db` arms re-points its seed to a `service_role` `create_wizard_strategy` call and keeps its own assertion (finalize and trigger arms still act as `authenticated` where they do today). The arm "happy path (as `authenticated` …)" becomes a `service_role` happy path, and an invariant assertion is added: an `authenticated` call to `create_wizard_strategy` is refused with "permission denied for function". No migration; `authenticated` EXECUTE is not granted back. — **Reversibility:** costly — it fixes what the live-DB corpus asserts about Migration B (`20260814120000`), and reversing it means a grant migration through the serial PROD apply lane.
- The "rejects calls where p_user_id does not match auth.uid" arm keeps 42501 for the wrong reason (the grant layer, per the module header); the plan must make it assert the reason it names or record why it stays, without weakening it.

**LANE-04 PROD facts measured at discuss time (read-only, MCP, marker query first: the marker named PRODUCTION)**
- PROD's Management API reports database version `17.6.1.104` (engine 17, release channel ga), measured 2026-12-01.
- PROD's `supautils.hint_roles` is `anon, authenticated, service_role`, and supautils is loaded through `session_preload_libraries`, measured 2026-12-01. That is the configuration under which `.104`..`.112` crashed on the lane (supautils 3.2.0), so the local measurement must run `17.6.1.104` with this exact `hint_roles` value.
- The measurement reuses `scripts/local-stack/function-denial-probe.sql` (the lane's boot probe shape) against a throwaway `supabase/postgres:17.6.1.104` container, plus a PostgREST-shaped variant (`authenticator` + `set_config('role', …)`), and records the verbatim outcome.
- If it crashes, the exposure fix is upgrading PROD's Postgres to `17.6.1.113` or later. That is a PROD infrastructure action with a restart window, so it goes to the founder as a decision with the measured verdict; the phase also records which PROD callers can reach the crash shape (PostgREST did not on the lane; the SQL editor's role impersonation and any `SET ROLE` script can).

**Decided autonomously**
- [LANE-02] Q: "What does a sustained fence RPC timeout do?" → Selected: "`_rpc_retry_timeout` ends in `pytest.fail` (type-only message, as today) instead of `pytest.skip`; `rpc` stays non-idempotent in the transport wrapper" — test-only helper, a one-function change.
- [LANE-02] Q: "Add a read-only RPC allowlist?" → Selected: "Only if research shows a fence-file RPC that is genuinely read-only and timeout-prone; the fence RPCs named in the file (`defer_compute_job`, `mark_compute_job_failed`, `advance_sync_cursor`) are writes, so an allowlist would not cover them" — test transport only.
- [LANE-03] Q: "How does the lint gate become cache-independent?" → Selected: "CI lints without the ESLint result cache (drop the `Cache ESLint` step and use a no-cache invocation in CI and `contracts.yml`), keep `--cache` for local dev only if a test pins that CI never uses it; a test asserts cold and warm runs report the same warnings" — CI config, cheap to revert.
- [LANE-01] Q: "How does P916 close?" → Selected: "Root-cause on the local-stack lane first; fix the lane's fidelity or the arm's setup so the arm asserts what it says, never weaken it; if the fix is a migration or a PROD-visible change, it goes back to the founder" — decided at research time.
- [PROOF-01] Q: "How are gates proven?" → Selected: "Each gate neutered on a copy, RED with its named arm, restored by `cp` from a byte backup and `cmp`, GREEN, verbatim in the plan SUMMARY" — ROADMAP criterion 5.

### Claude's Discretion
- Plan split and wave layout across the four requirements.

### Deferred Ideas (OUT OF SCOPE)
None — discussion stayed within phase scope
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| LANE-01 | The live-DB execution ledger reads `ENTRY_COUNT = 0` with no assertion weakened. The wizard RPC role-gate failure (42501) is resolved by a migration or by an invariant (founder ruling at plan time). | Six wizard arms: seed sites, service_role re-seed MEASURED green (7/7 pass). P916 root cause is NOT lane privileges: GoTrue cannot read an `infinity`-banned user (MEASURED + falsified). Ledger script/contract-test changes enumerated (contract test arm 3 assumes non-empty). |
| LANE-02 | A sustained read timeout on a fence RPC fails the test, never skips it green, and `rpc` is not put back on the retried side. | `_rpc_retry_timeout` is the only timeout-skip guarding a fence RPC; 6 callers; helper also REPLAYS a write RPC (hazard); current behaviour MEASURED RED by a probe; unit-test design given. |
| LANE-03 | The lint gate reports the same warnings with a cold cache and a warm one. | MEASURED: cold == warm today (4 warnings, exit 0). Real mask mechanism is a local-plugin rule edit invisible to the cache hash (demonstrated). CI cache is inert under the default metadata strategy. Fix = no-cache gate + pin tests. |
| LANE-04 | Whether PROD's Postgres image crashes a backend on a function EXECUTE denial after `SET ROLE` is measured on that image version locally, never against PROD. The verdict is recorded, and if it crashes, the exposure is fixed. | Runnable recipe for the executor (image config already equals PROD's measured config), PROD exposure paths enumerated, fix options (PROD upgrade is a founder infra action). |
</phase_requirements>

## Summary

**DECISION NEEDED BEFORE PLANNING (P916, LANE-01).** The seventh ledger line cannot be closed by a lane fix. Its cause is `sanitize_user` writing `banned_until = 'infinity'` and GoTrue being unable to read such a row. Two routes remain, and they are a founder choice, not a planner call: **Route B** (test-only: read `auth.users` through the lane DSN; no migration; but it removes the only arm that makes GoTrue read a sanitized user, so it needs a booked owner for the GoTrue/infinity defect in the same PR or it is fairly read as closing by weakening) versus **Route C** (a migration giving `sanitize_user` a finite far-future ban; fixes the defect at its root; PROD-visible, serial apply lane, migration-reviewer + rls-policy-auditor). Two read-only PROD checks pick the route: how many PROD `auth.users` rows hold `banned_until = 'infinity'`, and PROD's auth (GoTrue) version. The orchestrator should run them (marker query first) before planning. Details in Pattern 2 and Open Question 1.

Four findings change how this phase should be planned, and one of them overturns a premise recorded in the ledger.

**(1) P916 is not a lane-privilege problem (the ledger's K1 label is wrong).** `sanitize_user` succeeds on the lane. The arm throws at `admin.auth.admin.getUserById` with "Database error loading user". GoTrue's log names the cause: it cannot scan `auth.users.banned_until = 'infinity'` (the value `sanitize_user` writes) into a Go `time.Time`. Setting a finite far-future timestamp on the same row made the read succeed (falsification, below). Because the failure is in GoTrue's reader, no lane ACL change and no baseline re-dump can close it. A side effect worth a founder's eye: on the lane's GoTrue, `GET /admin/users` (the call behind `listUsers`) returns 500 as soon as ONE user is infinity-banned, and `src/app/(dashboard)/admin/csv-status/page.tsx` calls `listUsers({ perPage: 1000 })`. Whether PROD's GoTrue behaves the same is unmeasured (see Open Questions).

**(2) The six wizard arms re-seed cleanly.** Re-pointing the six `create_wizard_strategy` seed calls from `ownerClient` to `admin` (service_role) was run on the lane: 7 passed, and the one failure was the seventh call site, the "p_user_id does not match" arm, which my sed also re-pointed. That failure is informative: Migration B deleted the `auth.uid()` ownership comparison from the database, so as service_role there is nothing left to refuse. That arm's named reason cannot be asserted in the DB any more; it must be re-aimed at the grant layer (it currently passes for exactly that reason).

**(3) LANE-03's premise is not reproducible today, and the real defect is elsewhere.** `eslint --cache` replays cached warnings (ESLint 9.39.4), so a warm cache does not hide the four current warnings (cold == warm, MEASURED). No `--max-warnings` exists anywhere in the repo (grep, git history), so the TODOS entry's "exit 1 at zero-warning tolerance" cannot be reconciled with the tree. The genuine mask is that the cache's config hash cannot see a rule-body edit in the local plugin `tools/eslint-plugin-quantalyze` (demonstrated: warm 3 problems vs cold 6). On CI the existing `Cache ESLint` step is inert because the default `metadata` strategy compares mtimes and a fresh checkout refreshes every mtime (demonstrated). The fix the context chose (no cache in the gate) is right, and it also removes a cache step that has never saved anything.

**(4) LANE-02's helper is worse than described.** Besides ending in `pytest.skip`, `_rpc_retry_timeout` re-invokes the same write RPC after a timeout, which contradicts the wrapper's own rule that `rpc` is never replayed. Removing the replay deletes code and is the safer fail-closed shape. The current helper was MEASURED RED against a probe asserting `pytest.fail` (it raises `Skipped`).

**Primary recommendation:** Four independent plans (LANE-01 ledger + arms, LANE-02 helper, LANE-03 lint gate, LANE-04 measurement + record), no new packages. Re-seed the six arms as `admin` and fold the invariant into the existing mismatch arm (no new `skipIf`); close P916 per the founder's B-or-C choice above (B = direct SQL read of `auth.users` through the lane DSN, with the GoTrue/`infinity` defect booked); make the fence helper a single call that fails on a timeout; drop `--cache` from CI and `contracts.yml`; hand the executor the LANE-04 recipe and route the PROD upgrade to the founder.

## Project Constraints (from CLAUDE.md)

Directives from `./CLAUDE.md` (project) and the user's global CLAUDE.md that bind this phase; treated as locked decisions.

- **Never touch PROD; never read Railway variables.** The lane, a throwaway local container and read-only reasoning only. The Supabase CLI link in this checkout points at PROD (`supabase/.temp/project-ref`): never unlink it, never run `db push`, `db reset --linked`, `--project-ref` or `--db-url` from it.
- **Marker query first** before any statement that writes anywhere that is not a private loopback database: `SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname = current_database();`. `current_database()` is `postgres` on both projects and proves nothing. TEST is shared with other people's CI: assert about your own rows only.
- **The lane pin stays at `17.6.1.113` or above** (`LANE_PG_VERSION` in `scripts/local-stack/run.sh`); never move it below `.113`, never unpin it to follow the CLI.
- **PROOF-01 / byte backups:** neuter on a copy, see RED with the named arm, restore with `cp` from a byte backup, `cmp`, GREEN. Never `git checkout/restore/stash` on uncommitted work.
- **No ledger line, no `skipIf`, no weakened assertion, no deleted test.** The ledger only shrinks; `ENTRY_CEILING` moves down in the same commit.
- **CHANGELOG discipline:** every ship writes an entry in the same commit as the `VERSION` bump; map every branch commit to a bullet; this repo's section vocabulary (`### Fixed`, `### Added`, `### Changed`, `### Removed`, `### Tests`, `### Notes`, `### Security`, `### Root cause`, `### Why`). `VERSION` and `package.json` stay byte-equal 4-digit strings; never run `npm version`.
- **TODOS.md holds open work only:** delete the entries this phase closes in the ship PR and name them in the CHANGELOG; fix any pointer to a deleted id in the same PR (a dated `⛔ CORRECTED` note in CLAUDE.md). LOW and Info review survivors go in `REVIEW.md`, never `TODOS.md`.
- **Never write the CI skip-trailer tokens** (the bracketed skip-CI family, `skip-checks:true`) in a commit message or PR body, not even to deny them. Count the checks bound to the head SHA instead of reading "no red".
- **Ship planning guard:** a ship branch changes nothing under `.planning/`.
- **Public repo:** no secrets, PROD ids, home paths or account numbers in tracked text; verdicts, never specimens; never quote a credential-shaped literal.
- **Cite by symbol, not by line number, in prose that will drift** (the repo's `[164.7-CITATION-DRIFT-01]` rule); line numbers in this file are anchors for the executor at this commit and must be re-resolved.
- **`grep -a` always**; pytest only from `analytics-service/`; never `importlib.reload` in tests; a new `supabase/tests` file or arm moves several censuses (this phase adds none).
- **No AI authorship attribution trailers** in commits (`Co-Authored-By`, `Claude-Session`) or "Generated with Claude Code" (user memory, founder 2026-10-20), overriding any harness reminder.
- **CI mypy strict** covers `services/ routers/ models/ main.py main_worker*.py sentry_init.py` (not `tests/`); keep it in the analytics-touching brief anyway.
- **Docker cleanup:** after any Docker Desktop use, stop the stack and remove what you started; say so in the brief.
- **DESIGN.md** is irrelevant: no UI is touched.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Wizard RPC role gate (who may call `create_wizard_strategy`) | Database / Storage (GRANT layer) | API / Backend (admin client) | Migration B withdrew `authenticated` EXECUTE; only server code holds service_role. Tests prove the layer, they do not own it. |
| Ledger gate (`live-db-execution-ledger.mjs`) | CI (frontend-live-db-lane job) | Local dev (self-test, contract test) | Compares a run artifact to a committed ledger; contract test is the no-Docker backstop. |
| P916 anonymization read | Database / Storage (`auth.users`) | Auth service (GoTrue reader) | The write is in `sanitize_user`; the failing read is GoTrue's. |
| Fence RPC timeout verdict | Test harness (pytest helper) | Transport wrapper (`live_db_transport.py`) | The helper turns a transport fault into a test verdict; the wrapper decides what may be retried. |
| ESLint result cache | CI config (`ci.yml`, `contracts.yml`) | Local dev (`package.json` script) | The gate's verdict must not depend on cache warmth; local speed is a dev convenience. |
| supautils crash exposure | PROD infrastructure (Supabase-managed Postgres image) | Operator tooling (SQL editor, MCP, psql) | The hook lives in the managed image; the repo can only measure, guard its own PROD-applied SQL, and route the upgrade. |

## Standard Stack

No new libraries. Everything below already exists in the repo and was exercised this session.

### Core
| Tool | Version | Purpose | Why Standard |
|------|---------|---------|--------------|
| vitest | repo-pinned | live-DB lane (`vitest.livedb.config.ts`), contract and pin tests | the repo's one TS runner |
| pytest | 9.0.2 [VERIFIED: ran `python3 -c "import pytest"` this session] | fence tests and the helper unit tests | the analytics-service runner |
| eslint | 9.39.4 [VERIFIED: `node -e "require('eslint/package.json').version"`] | lint gate | repo-pinned |
| Supabase CLI | 2.84.2 locally, 2.98.2 in CI [VERIFIED: `supabase --version`; CI pin read at `.github/workflows/ci.yml` setup-cli step `version: 2.98.2`] | local-stack lane | `scripts/local-stack/run.sh` |
| psql | /opt/homebrew/bin/psql locally; installed by the lane job in CI | LANE-04 probe, P916 Route B | already a lane dependency |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| psql in the TS arm (P916 Route B) | add a `pg` npm dependency | new dependency, needs the package legitimacy gate; psql is already installed by the lane job |
| deleting `--cache` entirely | keep a `lint:fast` dev script | local lint goes from ~3 s warm to ~79 s cold; a second script is optional, pin tests make it safe |

**Installation:** none.

## Package Legitimacy Audit

No external package is installed by this phase, so the audit is not applicable.

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
LANE-01
  run.sh up (lane Postgres 17.6.1.113 + GoTrue + PostgREST)
        |
        v
  npm run test:live-db:ledger --> vitest (51 files) --> .live-db-lane-execution.json (gitignored)
        |                                                        |
        |                                  classifySignature / routeKind (per failure)
        v                                                        v
  scripts/live-db-execution-ledger.txt  --->  evaluate(): NEW / STALE / GREW / VACUOUS ...
  (ENTRY_COUNT = 0 after phase)                      exit 0 only if failing set == ledger (empty)

LANE-02
  fence test --> admin.rpc(...).execute() --> wrapper (rpc = non-idempotent, run ONCE)
        |                                        |
        v                                        v  httpx.TimeoutException
  _rpc_retry_timeout(fn)  <---- raises ----------+
        |  timeout? --yes--> pytest.fail (type-only message)   [was: replay, then pytest.skip]
        |  other   --------> re-raise (the asserted 55006 etc. still reaches the test)

LANE-03
  frontend-lint job: checkout --> restore node_modules --> npm run lint (eslint --no-cache src/ && tsx checks)
  contracts job:     checkout --> restore node_modules --> npx eslint --no-cache src/
  pin test: package.json + ci.yml + contracts.yml carry no --cache / .eslintcache; fixture run proves a
            rule edit is seen immediately

LANE-04
  docker run .104 (default config == PROD's measured supautils config)
     |-- V1 postgres session: SET ROLE authenticated + denied EXECUTE  (SQL-editor shape)
     |-- V2 authenticator session: set_config('role', ...) + denied EXECUTE (PostgREST shape)
     |-- control: same V1 on the running .113 lane image
     v
  verdict (verbatim exit status + log line) --> SUMMARY, CLAUDE.md note, founder decision on PROD upgrade
```

### Recommended Project Structure (files this phase touches)
```
scripts/live-db-execution-ledger.txt           # header + ENTRY_COUNT = 0, no entry lines
scripts/live-db-execution-ledger.mjs           # ENTRY_CEILING 7 -> 0; K3_ARMS `why` text
src/__tests__/live-db-execution-ledger.contract.test.ts   # drop the non-empty assumption
src/__tests__/wizard-rpcs-live-db.test.ts      # six re-seeds + invariant arm + reworded mismatch arm + header
src/__tests__/sanitize-user-rpc.test.ts        # P916 arm (Route B)
vitest.livedb.config.ts, vitest.livedb.globalsetup.ts      # only if Route B passes the lane DSN through
analytics-service/tests/test_compute_jobs_fencing.py       # _rpc_retry_timeout + unit arms
package.json (lint script), .github/workflows/ci.yml (frontend-lint), .github/workflows/contracts.yml
src/__tests__/lint-gate-cache-free.test.ts     # NEW pin (keep it OUT of src/__tests__/contracts/, see Pitfall 7)
TODOS.md, CLAUDE.md, CHANGELOG.md, VERSION, package.json version   # ship-time bookkeeping
```

### Pattern 1: LANE-01 — the six wizard arms

**What (exact current seeding, all via `ownerClient`, a JWT-bearing `authenticated` client built in `createAuthedClient`; `admin` is `createLiveAdminClient()`):**
[VERIFIED: src/__tests__/wizard-rpcs-live-db.test.ts:195-290, 292-427, 428-630]

| # | Arm (current title, abridged) | Seed call | Asserts | After re-seed |
|---|---|---|---|---|
| 1 | `happy path (as \`authenticated\` — grant withdrawn by 20260814120000): inserts api_keys + strategies …` (line 202) | the call under test is `ownerClient.rpc("create_wizard_strategy")` | `error` null, row ids, then `admin` reads `strategies`/`api_keys` discriminators | call `admin.rpc`; retitle to a `service_role` happy path; assertions unchanged |
| 2 | `finalize … happy path: flips draft … to status=pending_review` (299) | seed by `ownerClient` | `finalize_wizard_strategy` as `ownerClient` returns the id, status flips | seed via `admin`; finalize stays `ownerClient` |
| 3 | `rejects finalize on someone else's draft (SQLSTATE 42501)` (366) | seed by `ownerClient` | `strangerClient` finalize -> 42501 | seed via `admin`; finalize stays `strangerClient` |
| 4 | `blocks a direct authenticated UPDATE that would flip wizard draft status` (435) | seed by `ownerClient` | direct `ownerClient.from("strategies").update` errors, status still `draft` | seed via `admin` |
| 5 | `Migration 126: SECURITY DEFINER finalize_wizard_strategy path passes the guard` (499) | seed by `ownerClient` | finalize as `ownerClient` succeeds | seed via `admin` |
| 6 | `Migration 127 (Finding 1): authenticated session cannot smuggle the wizard_rpc_active GUC` (570) | seed by `ownerClient` | direct UPDATE errors, status still `draft` | seed via `admin` |

**Current behaviour, MEASURED on the lane 2026-12-01:** all six fail with `"code": "42501", "message": "permission denied for function create_wizard_strategy"` at the `expect(createErr).toBeNull()` line; the gate printed `OK — the failing set is EXACTLY the ledger (7/7)` with `executed: 436 test(s) (429 passed, 7 failed), 81 skipped, 517 collected, across 51 file(s)`.

**Re-seed measured:** with the six `ownerClient.rpc("create_wizard_strategy"` sites changed to `admin!.rpc(`, a run of that file on the lane gave `Tests 1 failed | 7 passed (8)`; the single failure was the seventh site (the mismatch arm, below). I did that in a throwaway copy that I deleted; the repo is unchanged. So the six pass with no other edit.

**Function facts the plan needs** (latest definitions are carried by `supabase/schema/baseline.sql`; the carried-migrations marker ends at `20261201090000_okx_legacy_fill_fee_sign.sql`, so the baseline is current):
- `create_wizard_strategy` signature [VERIFIED: baseline.sql:3840]: `("p_user_id" "uuid", "p_exchange" "text", "p_label" "text", "p_api_key_encrypted" "text", "p_api_secret_encrypted" "text", "p_passphrase_encrypted" "text", "p_dek_encrypted" "text", "p_nonce" "text", "p_kek_version" integer, "p_placeholder_name" "text", "p_wizard_session_id" "uuid", "p_venue_account_id" "text" DEFAULT NULL::"text", "p_venue_server" "text" DEFAULT NULL::"text") RETURNS TABLE("strategy_id" "uuid", "api_key_id" "uuid")`. The two venue args default, so the existing 11-key payload stays valid. Gate (baseline.sql, body after `v_jwt_role := auth.role()`): `IF v_jwt_role IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'create_wizard_strategy: caller role (%) may not write wizard drafts'` with `ERRCODE = 'insufficient_privilege'`; it carries NO `auth.uid()` comparison (Migration B header (v): "The auth.uid() comparison is DELETED here, not relaxed").
- Grants [VERIFIED: baseline.sql:19342-19343]: `REVOKE ALL ON FUNCTION "public"."create_wizard_strategy"(…) FROM PUBLIC;` then `GRANT ALL ON FUNCTION … TO "service_role";`. Hence an `authenticated` caller is stopped at the GRANT layer, before the body.
- `finalize_wizard_strategy` [VERIFIED: baseline.sql:6948, 19507-19509]: grants include `TO "authenticated"` and `TO "service_role"`; its body still compares `auth.uid()` with `p_user_id` and the strategy owner (42501 on mismatch). So arms 2, 3, 5 keep acting as `authenticated`.
- `guard_wizard_draft_updates` [VERIFIED: baseline.sql:7996]: `COMMENT … 'Blocks direct authenticated-role updates that would flip a wizard draft out of (source=wizard, status=draft). Gated on current_user=authenticated. See migrations 031, 125, 126, 127.'`

**Measured calls through PostgREST on the lane (curl, cleaned up afterwards):**
- service_role: HTTP 200, body `[{"strategy_id":…,"api_key_id":…}]`.
- authenticated (any `p_user_id`): HTTP 403, `{"code":"42501","details":null,"hint":null,"message":"permission denied for function create_wizard_strategy"}`.

**The invariant assertion and the non-ledgered mismatch arm are ONE existing arm.** ROADMAP criterion 5 says "no `skipIf` either", and the ruling says an invariant *assertion* is added. So do not add a new `it.skipIf`; host the assertion in the existing arm at line 263 (title "rejects calls where p_user_id does not match auth.uid (SQLSTATE 42501) — ⚠️ becomes a false green after 20260814120000"). That arm already carries the file's pre-existing `it.skipIf(!HAS_LIVE_DB)` env gate, which the lane satisfies (`vitest.livedb.config.ts` injects `NEXT_PUBLIC_SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`); it is the same gate on all eight arms, not a new one. Also state in the SUMMARY that the collected-arm count stays 517 (no arm added).

MEASURED for that arm: as `service_role` the same call succeeds (HTTP 200), so the database no longer has an ownership refusal to assert (Migration B deleted the `auth.uid()` comparison); as `authenticated` it is refused by the grant whatever `p_user_id` says (HTTP 403, `42501`, `permission denied for function create_wizard_strategy`). So the arm keeps calling as `ownerClient`, retitles to what it proves, and makes two calls, one with a matching `p_user_id` (the founder's invariant) and one naming the stranger (today's arm):
```typescript
// Inside the EXISTING arm; no new it(), no new skipIf.
for (const target of [ownerId, strangerId]) {                      // matching and mismatching p_user_id
  const label = `grant-refusal-${crypto.randomUUID()}`;
  const { data, error } = await ownerClient.rpc("create_wizard_strategy", {
    p_user_id: target, p_exchange: "binance", p_label: label,
    p_api_key_encrypted: PLACEHOLDER_ENCRYPTED, p_api_secret_encrypted: null,
    p_passphrase_encrypted: null, p_dek_encrypted: null, p_nonce: null,
    p_kek_version: 1, p_placeholder_name: "grant-refusal", p_wizard_session_id: crypto.randomUUID(),
  });
  expect(data).toBeNull();
  expect((error as { code?: string }).code).toBe("42501");
  expect((error as { message?: string }).message).toMatch(/permission denied for function create_wizard_strategy/);
  const { data: rows } = await admin.from("api_keys").select("id").eq("label", label);
  expect(rows ?? []).toHaveLength(0);                              // and nothing was written
}
```
The message text is the one the ledger's own classifier keys on (`/permission denied for function create_wizard_strategy\b/`, [VERIFIED: scripts/live-db-execution-ledger.mjs, `K3_ARMS` entry `evidence`]) and the lane run printed it verbatim. This is strictly stronger than today (adds the message, the matching-`p_user_id` case and a no-write check) and weakens nothing. Guards at the top of the arm need `!admin` added.

**When to use / pitfalls:** the six edits are mechanical; add `!admin` to the early-return guards of arms 1, 4, 6 (they currently guard only `ownerClient`/`ownerId`).

### Pattern 2: LANE-01 — the seventh line, `sanitize-user-rpc` P916

**Root cause (measured, with a falsification).** [VERIFIED: ran on the lane 2026-12-01]
1. Lane run error text, verbatim: `Error: admin.getUserById failed: Database error loading user` at `src/__tests__/sanitize-user-rpc.test.ts:303` (the arm's own `throw new Error(\`admin.getUserById failed: …\`)`). The ledger's class `C8-thrown-error-not-assertion` is this throw.
2. The `sanitize_user` RPC itself returned `true`; `auth.refresh_tokens` and `auth.sessions` went 1 -> 0 and 1 -> 0 (psql count before/after). So the function has every privilege it needs on `auth.refresh_tokens`, `auth.sessions` and `auth.users` on the lane. K1 ("privilege state absent") is false for this arm.
3. GoTrue's log line for the failing read, verbatim: `error finding user: sql: Scan error on column index 1, name "banned_until": unsupported Scan, storing driver.Value type string into type *time.Time` (image `gotrue:v2.188.1`).
4. The row after sanitize [VERIFIED: psql]: `email_null t | pw_null t | raw_user_meta_data {} | raw_app_meta_data {} | banned_until infinity | email_confirmed_at (null)`.
5. Falsification: `UPDATE auth.users SET banned_until='9999-12-31 00:00:00+00'` on that row, then `GET /auth/v1/admin/users/<id>` returned 200 with `"email":""`. So the infinity value is the sole cause.
6. Same call path, other reads: `GET /auth/v1/admin/users?per_page=50` returned `{"code":500,…,"msg":"Database error finding users"}` with the same Scan error while 9 of the lane's 12 users were infinity-banned; `GET /auth/v1/user` with the pre-sanitize access token returned 500. Re-login with the old password returned 400 `invalid_credentials`; refreshing with the pre-sanitize refresh token returned 400 `refresh_token_not_found`.

`sanitize_user` writes `banned_until = 'infinity'::timestamptz` [VERIFIED: baseline.sql, body of `public.sanitize_user`, the `UPDATE auth.users SET … banned_until = 'infinity'::timestamptz …` statement]. The lane's supabase CLI 2.84.2 boots GoTrue v2.188.1 [VERIFIED: `docker inspect`]; CI (CLI 2.98.2) may boot another GoTrue, but CI's own log shows the same throw (see the CI cross-check below).

**Reachability of the green-skip path.** The arm's `if (signInErr || !signIn.session) { console.warn(...); return; }` (sanitize-user-rpc.test.ts, just before "Call sanitize_user") is NOT reached on the lane: sign-in succeeded, which is how the arm got as far as `getUserById`. It stays a silent green path wherever password grant is off. Turning it into a hard failure strengthens the arm and is safe on the lane.

**Options for the plan (the arm must keep asserting what it says; the context forbids weakening):**

| Route | What changes | PROD-visible? | Keeps every assertion? |
|---|---|---|---|
| **B (cheapest; conditional on a booked owner for the GoTrue defect): read `auth.users` through the lane's own DSN with psql** | test reads `email`, `encrypted_password`, `banned_until` from `auth.users`, and counts of `auth.refresh_tokens`/`auth.sessions` rows for the user; keeps re-login failing; adds `refreshSession` with the pre-sanitize refresh token failing; asserts the RPC result is `true`; replaces the silent `return` with a failing guard | no | yes, and stronger: it asserts the title's claims (purge + anonymize) which today's arm never reads |
| A: API-only (refreshSession + re-login + profiles row) | drops the `getUserById` email read | no | NO: the `auth.users.email` assertion disappears; this is a weakening |
| C: migration changing `banned_until` to a finite far-future timestamp | `CREATE OR REPLACE sanitize_user`; arm unchanged and GREEN | YES (GDPR erasure function, serial PROD apply lane, migration-reviewer + rls-policy-auditor) | yes; would also make `listUsers` safe on affected GoTrue |

Route B plumbing: `readLaneEnvOrNull()` in `vitest.livedb.globalsetup.ts` returns only `API_URL`, `ANON_KEY`, `SERVICE_ROLE_KEY` [VERIFIED: vitest.livedb.globalsetup.ts:113-129], and `vitest.livedb.config.ts` injects only those three into `test.env` [VERIFIED: vitest.livedb.config.ts:107-117]. Route B needs `DB_URL` (present in `scripts/local-stack/.stack-env` as `DB_URL="postgresql://…@127.0.0.1:<port>/postgres"`) read the same way, injected under a lane-only name, and a loopback assertion beside `assertLocalApiUrl` (same duplicated-on-purpose idiom). The TS test shells out with `execFileSync("psql", [dsn, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql])`; psql is installed by the lane job ("Install psql client" step in `frontend-live-db-lane`) and by developers (`resolve_psql` in `run.sh`). No new npm dependency (`package.json` has no `pg`/`postgres`; checked by grep). The arm remains `it.skipIf(!HAS_LIVE_DB)` and must refuse (not skip) when the DSN variable is absent but `HAS_LIVE_DB` is true.

**Recommendation, and it is conditional.** Route B is the cheapest honest route only if (a) the founder accepts that it stops exercising GoTrue's read of a sanitized user, and (b) the GoTrue/`infinity` defect gets a booked owner and trigger in the same PR (TODOS rule: open work is booked, not lost). Route B keeps every assertion the arm has today (the `auth.users.email` read moves from GoTrue to SQL and gets stronger), but a reviewer can fairly say it closes the ledger line by removing the one arm that surfaces the defect; booking the defect answers that. If the two PROD checks show PROD is affected (`infinity` rows present and a GoTrue that cannot read them), prefer Route C: it fixes the root, leaves the arm unchanged, and also makes `listUsers` safe. Per CONTEXT, a migration or any PROD-visible change goes back to the founder; Route B is neither. Ledger line 7 is DELETED in either case, never re-kinded.

**CI cross-check, done:** the latest main `frontend-live-db-lane` job (run on head `90f5c9ceb`, conclusion success) printed the same arm failure on CI's own GoTrue: `Error: admin.getUserById failed: Database error loading user` at the arm's `throw new Error(...)` for `admin.getUserById failed`, with `executed: 436 test(s) (429 passed, 7 failed), 81 skipped, 517 collected, across 51 file(s)` and `OK — the failing set is EXACTLY the ledger (7/7)`. So CI (CLI 2.98.2) fails at the same line as the lane here (CLI 2.84.2): Route B will zero the ledger on both. [VERIFIED: `gh run view` of that run's log for the `frontend-live-db-lane` job, grep of the P916 lines]

### Pattern 3: LANE-01 — ledger script and contract test at `ENTRY_COUNT = 0`

[VERIFIED: scripts/live-db-execution-ledger.mjs, live-db-execution-ledger.contract.test.ts, read in full]

| Item | Today | Change needed | Why nothing else breaks |
|---|---|---|---|
| `ENTRY_CEILING` (mjs:131) | `export const ENTRY_CEILING = 7;` | `0`, plus a dated `// SHRUNK 2026-12-01 (Phase 249 …)` line in the comment block above it (the established idiom) | `evaluate` only compares `ledger.entries.length > Number(context.entryCeiling)`; `Number.isFinite(0)` is true, so the GATE MISCONFIGURED guard does not trip on 0 |
| ledger `.txt` | line 103 `# ENTRY_COUNT = 7` + 7 TAB lines | `# ENTRY_COUNT = 0`, delete the seven lines, add a dated SHRUNK paragraph; keep EXACTLY ONE line that is exactly `# ENTRY_COUNT = N` (the contract test regex is `^# ENTRY_COUNT = (\d+)$` with the `m` flag and takes the first match) | `parseLedger` regex `^#\s*ENTRY_COUNT\s*=\s*(\d+)\s*$` matches `0`; `declaredCount === null` is false for 0, so "LEDGER HAS NO ENTRY_COUNT" does not fire |
| `K3_ARMS` (mjs:206-226) | one evidence-keyed wizard entry with a `why` that says the arms still need re-pointing | **Keep the rule and the two classifier self-test cases** (they exercise `routeKind`'s module-scoped evidence branch, and the branch comment already says it "stays for any future entry"); only rewrite the now-false `why` string to say the arms were re-seeded 2026-12-01 and the rule now only labels a regression. `why` is documentation: nothing in `routeKind` reads it. Emptying `K3_ARMS` instead would turn the self-test case "a GRANT-layer refusal of create_wizard_strategy in the wizard module routes to K3" RED and force deleting a gate case, which reads as weakening. | `routeKind` is only called on failures; with no failures nothing is routed |
| `--self-test` (mjs `selfTest()`) | builds its own fixture ledgers with `ctx.entryCeiling = 3` | no change | none of its cases reads the shipped ledger or the shipped ceiling |
| contract test arm 3 (test file line 121) | `expect(entries.length).toBeGreaterThan(0);` | delete that line. It was the anti-vacuity guard for the per-entry loop and is now false by design. Replace the lost guarantee with a small non-vacuity proof: import `parseLedger` (already exported by the gate) and assert a synthetic well-formed line parses to 1 entry and a 3-field line throws `LEDGER MALFORMED`, so the validator is shown able to fail | arms 4 and 5 are loops or comparisons that hold for 0: `ENTRY_CEILING` must `toBe(entries)` (0 === 0) and `entries <= ENTRY_CEILING` |
| `DESTINATION` constant (mjs:99, test:77) | `"[164.9-LIVEDB-LANE-EXECUTION-CENSUS]"` | keep it as a class label (it names where a future founder-authorised entry would route); the TODOS entry is deleted at ship, so add a dated CORRECTED note in CLAUDE.md in the same PR per the "TODOS.md holds open work only" rule | `formatEntry` and `--generate` still use it; the contract test compares fields of entries only |

Add one `--self-test` case so the post-phase steady state is exercised: GREEN for an EMPTY ledger against an artifact with zero failures (`evaluate(artifactOf([]), parseLedger(ledgerOf([])), ctx).ok === true`). Today no case covers it, and it is the only state the shipped ledger will be in. (`ledgerOf([])` already renders `# ENTRY_COUNT = 0`.)

`--generate` with zero failures prints no lines and `generated 0 entr(y/ies). ENTRY_COUNT = 0` [VERIFIED: mjs `main`]. The gate's success line becomes `OK — the failing set is EXACTLY the ledger (0/0).` Nothing in `evaluate` assumes a non-empty ledger: the `STALE` and `NEW` sets are computed by `filter`, and the VACUOUS guards read the artifact's counts, not the ledger.

### Pattern 4: LANE-02 — the fence helper

[VERIFIED: analytics-service/tests/test_compute_jobs_fencing.py:767-835, analytics-service/tests/live_db_transport.py:147-149]

- Current helper: `def _rpc_retry_timeout(fn, attempts: int = 2):` loops `for attempt in range(attempts)`, calls `fn()`, and on an exception whose `str(exc).lower()` contains `"timed out"` sleeps `0.5 * (attempt + 1)` and CALLS `fn()` AGAIN; after the loop it calls `pytest.skip(...)` (line 827). Any other exception re-raises.
- Callers (all writes through `admin.rpc(...).execute()`): `mark_compute_job_failed` (line 1257), `defer_compute_job` (1359, 1380, 1417), `advance_sync_cursor` (3106, 3176). Nobody passes `attempts=` (grep).
- Transport wrapper: `_NON_IDEMPOTENT_BUILDER_METHODS = frozenset(\n    {"insert", "upsert", "update", "delete", "rpc"}\n)` (live_db_transport.py:147-149). A timeout on an `rpc` chain therefore surfaces as a raw `httpx.ReadTimeout` whose text contains "timed out", which is why the helper's skip is reachable again (the 164.9 review-round correction in its own docstring).
- `TransportRetryExhausted` only arises on retried (read) chains; its text is `"live-DB transport retry exhausted after N attempt(s); last exception type: ReadTimeout"`, which does not contain "timed out", so the helper already re-raises it.
- **Replay hazard: yes, remove it.** The helper re-calls a write RPC after a timeout that may already have committed, exactly what the wrapper forbids for `rpc`. Worst case today is a misleading failure (the replay hits the post-commit state), never a false green; with the loop gone a timeout is one visible, correctly attributed red. The python job now runs on a lane private to its runner [VERIFIED: ci.yml `python` job comment "runs pytest against the local-stack lane private to this …"], so the "shared TEST contention" premise the retry was written for no longer exists.
- Why a helper at all (keep it): `pytest.fail` raises `Failed`, a `BaseException` (`OutcomeException`), so an enclosing `with pytest.raises(Exception)` (used at lines 1359 and 1417 style call sites) does NOT swallow it, and the failure message names the timeout instead of surfacing as a bare `code != "55006"`. [CITED: pytest outcome exceptions derive from BaseException; the file's own docstring states the same for `Skipped`]
- `rpc` stays in the set: the existing pin `test_non_idempotent_chains_execute_exactly_once_and_do_not_retry` carries an `id="rpc"` parameter [VERIFIED: tests/test_live_db_transport.py:324-330]; putting `rpc` back would execute that chain twice and redden it. No new pin is needed; the plan may cite it.
- No read-only fence RPC exists in the file: all six call sites are writes, so no allowlist (matches the CONTEXT decision).
- Every other timeout-skip: grepped `analytics-service/tests/*.py` for `timed out|ReadTimeout|TimeoutException|_rpc_retry_timeout`: the only fence-RPC timeout skip is this helper. The skip at line 2964 is a precondition skip ("persistent normal/high backlog"), not a timeout. Three `@pytest.mark.skip` fence tests (`test_late_mark_done_with_stale_token_raises_serialization_failure`, `test_late_mark_failed_with_stale_token_raises_serialization_failure`, `test_late_mark_done_after_w2_completed_raises_serialization_failure`) are permanently skipped for the same ReadTimeout story; they are a NAMED, reviewed set in `tests/test_live_db_reach_roster.py` (`CANNOT_RUN_ON_LANE`, size floor 9) and are out of scope. Their skip-reason text says "re-enable via the `_rpc_retry_timeout` guard" and "a genuine timeout becomes pytest.skip"; after this phase that sentence is stale. Do not edit the roster keys.

**Minimal change (recommended code):**
```python
def _rpc_retry_timeout(fn):
    """Call a live-DB RPC exactly once. A read timeout FAILS the test; it never skips it
    and the call is never replayed (rpc is non-idempotent in live_db_transport.py)."""
    try:
        return fn()
    except Exception as exc:  # noqa: BLE001
        if isinstance(exc, httpx.TimeoutException) or (
            isinstance(exc, TransportRetryExhausted)
            and issubclass(exc.last_exc_type, httpx.TimeoutException)
        ):
            # TYPE ONLY, never the rendered exception: this log is public (T-164.9-05-01).
            pytest.fail(
                f"live-DB RPC read timed out; last exception type: {type(exc).__name__}",
                pytrace=False,
            )
        raise
```
The fence module does NOT import `httpx` today and imports only `wrap_live_db_client` from `tests.live_db_transport` [VERIFIED: test_compute_jobs_fencing.py:41-62, :699]; the edit must add `import httpx` and `TransportRetryExhausted` to that import. Classifying by exception type, not by `"timed out" in str(exc)`, removes the string match that would not catch a `PoolTimeout` with empty text. The docstring can drop the three superseded paragraphs.

**How to prove RED/GREEN.** Unit arms that need no database (they can sit in the same file; they take no `admin` fixture, so they run everywhere):
1. `fn` raises `httpx.ReadTimeout("The read operation timed out")` every time; `with pytest.raises(BaseException) as ei: _rpc_retry_timeout(fn)`; assert `isinstance(ei.value, pytest.fail.Exception)`. (Use `pytest.raises(BaseException)`, not `pytest.raises(Failed)`: against the OLD helper the call raises `Skipped`, which `pytest.raises(Failed)` would not catch, so the test would report SKIPPED instead of RED.)
2. The same `fn` is called exactly once (a call counter) — RED on the old helper (2 calls).
3. A non-timeout exception (an `APIError` with `code` "55006") re-raises unchanged on the first call.
4. `TransportRetryExhausted(attempts=3, last_exc_type=httpx.ReadTimeout)` fails, message contains `ReadTimeout` and not a host.
**MEASURED RED on the current helper:** a probe test asserting arm 1 (written as a throwaway file, deleted) ended `1 failed in 14.62s` (the conftest import dominates the 14 s). Neuter for PROOF-01: copy the file, change `pytest.fail(` back to `pytest.skip(` in the copy path (or restore the loop), expect arms 1 and 2 RED by name, `cp` back from the byte backup, `cmp`, GREEN. Run with `python3 -m pytest tests/test_compute_jobs_fencing.py -k rpc_retry_timeout -p no:cacheprovider` from `analytics-service/` (pytest only from there).

### Pattern 5: LANE-03 — lint gate

**Facts** [VERIFIED unless tagged]:
- `package.json:11`: `"lint": "eslint --cache --cache-location node_modules/.cache/.eslintcache src/ && tsx scripts/check-admin-route-manifest.ts && tsx scripts/check-route-contract.ts && tsx scripts/check-planning-hygiene.ts && tsx scripts/check-canonical-domain.ts && tsx scripts/check-demo-credential-digests.ts"`.
- `ci.yml` `frontend-lint` (lines 285-295): comment block, then `- name: Cache ESLint` with `path: node_modules/.cache/.eslintcache`, `key: ${{ runner.os }}-eslintcache-${{ hashFiles('package-lock.json', 'eslint.config.*', '.eslintrc*') }}-${{ hashFiles('src/**') }}`, a prefix `restore-keys`, then `- run: npm run lint`. `tools/**` (the local plugin) is in neither key.
- `contracts.yml:60`: `run: npx eslint --cache --cache-location node_modules/.cache/.eslintcache src/` with no cache-restore step of its own.
- No `--max-warnings` anywhere: `grep -rn max-warnings` over the repo (excluding node_modules, .planning) hit only TODOS.md; `git log --oneline -S"max-warnings" -- package.json .github/workflows/ci.yml` returned NOTHING (the three commits printed by the neighbouring `git log -5` were not part of that search). ESLint exits 0 on warnings (observed: `exit=0` with 4 warnings). The TODOS entry's "exit 1 at zero-warning tolerance" on a planning-only PR therefore cannot have come from ESLint's own exit code. A plausible alternative, UNVERIFIED because the 2026-09 CI log is not in the repo: a later link of the `&&` chain failed (`check-planning-hygiene.ts` is in it, and a planning-only PR is the class it polices), while the two ESLint warnings merely appeared above it in the log [ASSUMED].
- **Cold vs warm today, MEASURED** (private cache path, so the main checkout's `node_modules/.cache` was not touched; `node_modules` here is a symlink to the main checkout): cold run and warm run both printed the same four warnings (`MetricsColumn.tsx` `nativeUnitReason`, `composite-read-path.ts` `isRankableAnalyticsRow`, `queries.stale-analytics-detail.test.ts` `WARNED_ROW` and `COMPUTING_ROW`) and `✖ 4 problems (0 errors, 4 warnings)`, exit 0. The outputs differed only by a Babel `[BABEL] Note: … deoptimised the styling of …ScenarioComposer.test.tsx` stderr line that appears on the cold run. Warm took 3 s versus the 78.8 s the orchestrator measured cold.
- Cross-file rules: none found. No file in `tools/eslint-plugin-quantalyze/rules/` imports `fs` (grep for `readFileSync|existsSync|node:fs` returned nothing), the config's `quantalyze/*` rules are per-file, and the surviving per-file path-allowlist for `no-raw-analytics-fetch` lives in the config, not in rule code. `eslint-config-next`'s rules are single-file. So a cached verdict for an UNCHANGED file can only go stale through the config/plugin-body route below, not through another file's content.
- Why a cache cannot hide a warning by itself: `LintResultCache.setCachedLintResults` stores the whole result including messages and `getValidCachedLintResults` replays it when the file entry is unchanged and `hashOfConfig` matches [VERIFIED: node_modules/eslint/lib/cli-engine/lint-result-cache.js]. `hashOfConfigFor(config)` is `hash(\`${pkg.version}_${nodeVersion}_${stringify(config)}\`)`; `json-stable-stringify` drops functions, so a plugin rule's `create` body is invisible to it.
- **The real mask, demonstrated** in a scratch fixture (flat config + local plugin whose rule flags `foo`; file untouched between runs): run 1 `--cache` cold: 3 problems. Rule edited to also flag `bar`, same file, `--cache`: still 3 problems. `--no-cache`: 6 problems. So any edit to `tools/eslint-plugin-quantalyze/rules/*` leaves unchanged files reporting the old verdict locally.
- **Why CI's cache is inert today, demonstrated:** with the default `metadata` strategy, refreshing the file's mtime (what a fresh checkout does) made the same fixture report all 6 problems from a warm cache; with `--cache-strategy content` and the same refresh it reported the stale 3. So the CI step saves nothing, and the only way it could ever mask is someone switching to the content strategy to "make it work".

**Recommended fix (matches the context decision):**
1. `package.json` `lint`: `eslint --no-cache src/ && tsx …` (unchanged tail). Optional discretion: add a dev script `"lint:fast": "eslint --cache --cache-location node_modules/.cache/.eslintcache src/"` only if the pin below also forbids any workflow from naming it; recommended to skip it unless the founder wants the 3 s local loop (Rule 2).
2. `ci.yml` `frontend-lint`: delete the `PR-C` comment block and the whole `Cache ESLint` step; `- run: npm run lint` stays.
3. `contracts.yml:60`: `npx eslint --no-cache src/`.
4. ci.yml is 406,544 bytes against `CEILING = 460_800` in `scripts/check-workflow-size.mjs` [VERIFIED: `ls -l`; check-workflow-size.mjs:52]; this edit removes bytes, so the size gate is not at risk. Phase 248 SQLGATES2 also edits ci.yml: rebase on `origin/main` right before the single CI run and keep this edit to the one job.
5. The four current warnings are on main and are NOT a LANE-03 requirement (the requirement is "same warnings cold and warm", and they are the same). No warning tolerance exists to "raise". Making the gate fail on warnings (`--max-warnings 0`) would first require fixing the four (each is an unused identifier) and is a scope decision for the founder; do not smuggle it in.

**How a test pins it** (new file `src/__tests__/lint-gate-cache-free.test.ts`, vitest shard, plain `readFileSync`, same style as the other workflow pins):
- (structural) `scripts.lint` in `package.json` does not contain `--cache` and contains `eslint --no-cache`; no `.github/workflows/*.yml` contains `.eslintcache` or `--cache ` on an `eslint` line; `ci.yml`'s `frontend-lint` job text has no `actions/cache` step.
- (behavioural, the "cold equals warm" proof) take the gate's eslint command from `package.json` (the segment before the first `&&`), swap the leading `eslint` for the absolute `node_modules/.bin/eslint` path, run it twice in a temp directory holding a one-file `src/`, a flat config and a local plugin, editing the plugin's rule between the two runs; assert the second run reports the edited rule's finding. GREEN with `--no-cache`, RED if `--cache` is restored (the demonstration above, ~2 s of eslint spawns). Give it a generous timeout (30 s).
- Neuter for PROOF-01: copy `package.json`, put `--cache` back, expect the structural arm and the behavioural arm RED by name; `cp` back, `cmp`, GREEN.
- No existing test pins the cache step: grep for `eslintcache|Cache ESLint|actions/cache@` over `src` and `scripts` found no pin; `contracts-registry.test.ts` only asserts `contracts.yml` contains the substring `eslint`; the merge-path workflow list pin is unaffected.

### Pattern 6: LANE-04 — measurement recipe for the executor

**What is already known (so the measurement is a confirmation, with a new dated verdict).**
- The pinned lane image `17.6.1.113` has `session_preload_libraries = 'supautils'` and `supautils.hint_roles = 'anon, authenticated, service_role'` as its DEFAULT config [VERIFIED: `docker exec supabase_db_quantalyze psql -U postgres -Atc "show session_preload_libraries; show supautils.hint_roles"` this session, plus `/etc/postgresql/postgresql.conf:688` `session_preload_libraries = 'supautils'` and `/etc/postgresql-custom/supautils.conf`]. That equals the PROD values measured at discuss time, so a vanilla `.104` container needs no config edit; the recipe asserts it with `SHOW` rather than assuming.
- Prior evidence on `.104` itself: Phase 164.4.2 plan 08 recorded "The crash shape killed the backend on every attempt on `.104`/`.106`, 7 of 7 … It never crashed on `.113`, `.095`, or with `hint_roles` emptied" and the log line `server process (PID …) was terminated by signal 11: Segmentation fault` [CITED: .planning/milestones/v1.20-phases/164.4.2-subsetsplit-…/164.4.2-08-SUMMARY.md lines 425-464]. supautils 3.2.2 "Fix crash in supautils_executor_start" (PR #190) [CITED: https://github.com/supabase/supautils/releases]; `.104`..`.112` ship 3.2.0 and `.113` is the first with 3.2.2 [CITED: same SUMMARY, line 428]. So the expected verdict is CRASH on `.104`; the phase must still record a fresh, dated, verbatim reading.
- **A SECOND crash shape exists on `.113` itself, and it changes the "upgrade to `.113`" framing.** Phase 243 plan 10 recorded: `GRANT <role> TO CURRENT_USER` in a `postgres` session on the lane (pinned `.113`) segfaults the backend ("server process … was terminated by signal 11: Segmentation fault"; the same `GRANT` to the role's name is fine; "component not isolated (the stack ships supautils)"; whether PROD's image does the same "UNMEASURED") [CITED: `.planning/phases/243-*/243-10-SUMMARY.md` Deviations item 1, and `supabase/tests/test_api_keys_insert_not_client_writable.sql` comment above arm 2c, "MEASURED 2026-11-27 on the local stack's PostgreSQL 17.6.1.113 image, `GRANT <role> TO CURRENT_USER` segfaults the backend (signal 11, component not isolated)"]. supautils 3.2.2 fixed the `SET ROLE`/EXECUTE-denial shape only; this one is unfixed on `.113`, so upgrading PROD to `.113` does NOT retire it. It is PROD-reachable by the same operator paths (an editor or psql session, or a migration, that writes the keyword form), and the repo's migrations should be grepped for it (I ran `grep -a -n -i "to current_user" supabase/migrations/*.sql` and filtered comment lines: zero executable hits; the only `supabase/tests` file naming it is `test_api_keys_insert_not_client_writable.sql`, in a comment that warns against it, so no PROD-applied migration carries it today). LANE-04 as written names the first shape; this second shape is adjacent and must be either probed too (recipe V3, on `.104` AND `.113`) or explicitly routed by the founder. It is not covered by any open TODOS id I found.
- Container access works without a password: on the lane image, `docker exec <c> psql -U postgres` succeeds through `local all all peer map=supabase_map`, and `host all all 127.0.0.1/32 trust` allows `psql -h 127.0.0.1 -U authenticator` from inside the container [VERIFIED: `pg_hba.conf` read from the running container; roles `postgres` (login, non-super), `authenticator` (login), `authenticated` (nologin) exist].

**Recipe** (the executor runs it; I did not pull or run `.104`):
```bash
# 0. disk: image ~1.7 GB; need >= 6 GB free (this box had 9.3 GB free after the lane teardown)
df -h / | tail -1
IMG=public.ecr.aws/supabase/postgres:17.6.1.104
C=lane249-prod-image-probe
docker pull "$IMG"
docker run -d --name "$C" -e POSTGRES_PASSWORD=probe-local-only "$IMG"      # no published port
# Readiness over TCP, NOT the unix socket: the entrypoint runs an init-time server first, and a socket
# check can pass against it; a later restart would then read as a crash.
ready() { until docker exec "$C" psql -h 127.0.0.1 -U postgres -Atc 'select 1' >/dev/null 2>&1; do sleep 2; done; sleep 5; \
          until docker exec "$C" psql -h 127.0.0.1 -U postgres -Atc 'select 1' >/dev/null 2>&1; do sleep 2; done; }
ready
# DEFINITION. CRASH = psql exits non-zero AND `docker logs` gains a NEW "terminated by signal 11" line
# during that attempt (count the lines before and after). Anything else is "no observation", never "survived".

# 1. PROVE config parity with PROD before any verdict (record verbatim)
docker exec "$C" psql -U postgres -Atc "select version()"
docker exec "$C" psql -U postgres -Atc "show session_preload_libraries"
docker exec "$C" psql -U postgres -Atc "show supautils.hint_roles"          # expect: anon, authenticated, service_role

# 2. V1 (the SQL-editor / lane shape): the lane's own probe, verbatim, 3 times
v1() {
  for i in 1 2 3; do
    before=$(docker logs "$C" 2>&1 | grep -a -c "terminated by signal 11")
    docker exec -i "$C" psql -h 127.0.0.1 -U postgres -X -v ON_ERROR_STOP=1 -q < scripts/local-stack/function-denial-probe.sql
    rc=$?
    after=$(docker logs "$C" 2>&1 | grep -a -c "terminated by signal 11")
    echo "V1 attempt $i psql_exit=$rc new_signal11_lines=$((after-before))"
    ready                                                         # wait out crash recovery
  done
}
v1

# 3. V2 (PostgREST shape): the function is created and committed by postgres, then called by an
#    `authenticator` session that switches role the way PostgREST does
docker exec "$C" psql -U postgres -X -v ON_ERROR_STOP=1 -q -c "
  CREATE FUNCTION public.lane249_probe() RETURNS integer LANGUAGE sql AS 'SELECT 1';
  REVOKE ALL ON FUNCTION public.lane249_probe() FROM PUBLIC, anon, authenticated;"
before=$(docker logs "$C" 2>&1 | grep -a -c "terminated by signal 11")
docker exec -i "$C" psql -h 127.0.0.1 -U authenticator -d postgres -X -v ON_ERROR_STOP=0 -q <<'SQL'
BEGIN;
SELECT set_config('role', 'authenticated', true);
SELECT public.lane249_probe();      -- expect: ERROR 42501 permission denied for function lane249_probe, NO crash
ROLLBACK;
SQL
echo "V2 psql_exit=$? new_signal11_lines=$(( $(docker logs "$C" 2>&1 | grep -a -c 'terminated by signal 11') - before ))"
ready
docker exec "$C" psql -h 127.0.0.1 -U postgres -X -q -c "DROP FUNCTION IF EXISTS public.lane249_probe()"

# 3b. V3 (the second shape, Phase 243 plan 10): GRANT <role> TO CURRENT_USER in a postgres session. Run on .104 AND on .113.
#     [ASSUMED repro shape, from the 243-10 bisect; adjust if the first attempt does not reproduce on .113]
before=$(docker logs "$C" 2>&1 | grep -a -c "terminated by signal 11")
docker exec -i "$C" psql -h 127.0.0.1 -U postgres -X -v ON_ERROR_STOP=1 -q <<'SQL'
BEGIN;
CREATE ROLE zz_lane249_probe NOLOGIN;
GRANT zz_lane249_probe TO CURRENT_USER;
ROLLBACK;
SQL
echo "V3 psql_exit=$? new_signal11_lines=$(( $(docker logs "$C" 2>&1 | grep -a -c 'terminated by signal 11') - before ))"
ready

# 4. CONTROL (confirms the cause; matches how 164.4.2 isolated it): empty hint_roles and reload, rerun V1.
#    [ASSUMED command shape; 164.4.2-08 did this by editing the container's supautils.conf and reloading]
docker exec "$C" sed -i "s/^supautils.hint_roles = .*/supautils.hint_roles = ''/" /etc/postgresql-custom/supautils.conf
docker exec -u postgres "$C" sh -c 'pg_ctl reload -D "$PGDATA"'
docker exec "$C" psql -h 127.0.0.1 -U postgres -Atc "show supautils.hint_roles"   # must now print an empty value
v1                                                                                  # V1 again: expect psql_exit=0 and new_signal11_lines=0

# 5. CONTROL B: the same V1 against the already-pinned image (.113), if the lane is up
#    (run.sh up already runs this probe at every boot and prints "EXECUTE refused (42501) and the backend survived")

# 6. CLEANUP (Docker cleanup memory rule)
docker rm -f -v "$C"; docker rmi "$IMG"
docker ps -a --format '{{.Names}}' | grep "$C" || echo "probe container gone"
```
**Verdict to record, verbatim** (public repo: verdicts, never specimens): image tag, the three `SHOW` outputs, per-attempt `psql_exit` and `new_signal11_lines` for V1, V2 and V3 on `.104` and V1 and V3 on `.113`, the control result (V1 with `hint_roles` emptied, which must read exit 0 and 0 new lines), V2's SQLSTATE line, and the date; CRASH only by the stated definition, otherwise "no observation". No hosts, ids or paths. Put it in the plan SUMMARY, and replace the sentence in `CLAUDE.md` (the paragraph ending "…is UNMEASURED; `TODOS.md` `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` owns it") with a dated `⛔ CORRECTED` note.

**Which PROD paths can reach the crash shape** (crash shape = a session that is `postgres` (or any role other than a hint role), `SET ROLE`s to a hint role, then hits a refused EXECUTE on a function):
- The Supabase dashboard SQL editor with role impersonation, and any operator `psql`/MCP `execute_sql` session that issues `SET ROLE authenticated|anon|service_role` and then calls a function that role cannot execute. These are the only live paths found. [Reasoned; the editor's impersonation mechanism is not documented in-repo: ASSUMED.]
- `supabase db push` migrations: `grep -nE "^\s*(execute\s+')?set (local )?role|^\s*set_config\('role'|^\s*reset role"` over `supabase/migrations/*.sql` found zero executable role switches (one hit, `20260716120000_backfill_staff_role_both.sql:73`, is `SET role = 'both'`, a column assignment). The twelve files an unanchored grep matched carry the phrase only in comments or error strings (five read). Variants such as `EXECUTE format('SET LOCAL ROLE %I', …)` are not covered by that pattern.
- pg_cron jobs run as the job owner with no role switch in any migration that schedules them (same grep); no hit.
- The SQL self-test corpus (45 files under `supabase/tests` use `SET ROLE anon|authenticated|service_role`) runs only on the private lane (`sql-tests`) and on the throwaway pg-lane PG16 for `sql-mutation` (no supautils there), never on PROD. TEST is also not PROD; TEST's image version is not recorded here (Open Question 3).
- PostgREST traffic: not the crash shape on the lane (`authenticator` + `set_config('role', …)`; recorded in the TODOS entry as measured on the lane image); the recipe's V2 re-measures it on `.104`.
- Standing hazard: since the founder removed the `Production` environment's reviewer (CLAUDE.md, 164.4.2 note), a future migration whose post-verify does `SET LOCAL ROLE <hint role>` plus a refused call would crash PROD's backend during an auto-applied PROD migration. Today none does. A cheap guard is a refusal of executable `SET [LOCAL] ROLE` in `supabase/migrations/*.sql` (the repo already refuses data-reading guards at author time); that is optional scope for the founder, not required by LANE-04.

**Fix-the-exposure options if the verdict is CRASH:**
1. PROD Postgres upgrade to `17.6.1.113` or later (Supabase infrastructure upgrade, restart window). Founder infra action; the phase hands the founder the measured verdict and records the routing. [Per CONTEXT.] ⚠️ It retires the `SET ROLE`/EXECUTE-denial shape (supautils 3.2.2) and, per Phase 243 plan 10, NOT the `GRANT <role> TO CURRENT_USER` shape, which segfaulted `.113` on the lane. State both in the founder handoff so the upgrade is not read as closing the whole class.
2. Operational rule until then: no `SET ROLE <hint role>` plus a possibly-refused function call in PROD sessions (SQL editor impersonation, MCP, psql). Record it in CLAUDE.md beside the verdict.
3. A hosted-config override of `supautils.hint_roles` is not a repo-side option [ASSUMED: managed setting].
4. Optional guard (above) for PROD-applied SQL.
If the founder routes the upgrade rather than doing it, the TODOS entry cannot just be deleted: convert it to a founder-owned infra entry (id, trigger, owner), since TODOS deletion is for CLOSED entries only, and the old entry text says a confirmed crash moves to `## 🔴 FIX NOW`.

### Anti-Patterns to Avoid
- **Adding a ledger line or `skipIf`:** forbidden by ROADMAP criterion 5; the ledger only shrinks.
- **Granting `authenticated` EXECUTE back:** the founder's ruling; it would also re-open the browser-callable wizard RPC Migration B closed.
- **Putting `rpc` on the retried side of the wrapper:** replaying a claim RPC corrupts a fence silently.
- **`pytest.raises(Failed)` in the helper unit test:** the old helper raises `Skipped`, so the test would be reported skipped, not RED.
- **Raising or removing a warning tolerance to "fix" LANE-03:** none exists.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Reading `auth.users` in a lane arm | a test-only SECURITY DEFINER RPC or a new migration | psql through the lane DSN | a migration is PROD-visible and goes through the serial apply lane; psql is already a lane dependency |
| Classifying a timeout | `"timed out" in str(exc).lower()` | `isinstance(exc, httpx.TimeoutException)` plus the `TransportRetryExhausted.last_exc_type` check | the string is empty or different for some timeout types |
| Proving a gate can fail | a prose claim | neuter on a copy, `cp` back, `cmp` (PROOF-01) | the repo's established proof; the self-test and mutation runner follow it |
| Detecting a stale lint cache | a cache key that hashes `tools/**` | no cache in the gate | a key can always miss one more input (the `.eslintcache` hash already misses plugin bodies) |

**Key insight:** every defect here is a control that could not fail (a ledger line that mislabeled a GoTrue bug, a skip that read as green, a cache that replayed an old verdict, a probe nobody ran on the image PROD uses). The fixes are about making each reading able to come out red.

## Runtime State Inventory

Not a rename/refactor/migration phase. Omitted.

## Common Pitfalls

### Pitfall 1: Reading K1 as true and "fixing the lane"
**What goes wrong:** a plan that changes `reset-public-default-acl.sql`, `nonpublic-objects.mjs` or the baseline to close P916 changes nothing; the failure is GoTrue's reader.
**How to avoid:** the plan's P916 task starts from the measured GoTrue log line and the `infinity` falsification, not from the ledger's kind label.
**Warning signs:** `sanitize_user` returning `true` while the arm throws on a later GoTrue call.

### Pitfall 2: Re-pointing the mismatch arm to `admin`
**What goes wrong:** it then asserts a refusal the database no longer has (measured: service_role succeeds), so the arm goes RED.
**How to avoid:** keep that arm calling as `ownerClient` and assert the grant-layer refusal with the message.

### Pitfall 3: A contract test that assumes a non-empty ledger
**What goes wrong:** arm 3's `toBeGreaterThan(0)` reds the no-Docker suite the moment the ledger reaches 0, in every shard.
**How to avoid:** change the contract test in the SAME commit as the ledger (Pattern 3).

### Pitfall 4: Silent early returns in the wizard module
**What goes wrong:** every arm starts `if (!ownerClient || …) return;` and finalize arms `if (!categoryId) return;`. A failed sign-in or an empty `discovery_categories` makes an arm pass having asserted nothing. On the lane both preconditions held (sign-in worked; `discovery_categories` has 5 rows, [VERIFIED: psql]), so today's arms do execute.
**How to avoid:** low-cost hardening, planner's discretion: assert the clients and ids in `beforeAll` when `HAS_LIVE_DB`, and make `pickCategoryId` failure fail. Not required by LANE-01, but it is the same class this phase exists to end.

### Pitfall 5: Stale prose beside the fix
**What goes wrong:** the wizard module header says "THIS FILE IS NOT A GATE … CI supplies neither variable, so none of it has ever run in CI". That has been false since Phase 164.9 put the file in the lane corpus. The K3 `why` string, the ledger header's "THIS FILE MUST ONLY SHRINK" example counts, and the P916 arm's header ("Skips gracefully otherwise") also age.
**How to avoid:** rewrite those lines as part of the same edits; CLAUDE.md records this file's own history of prose beside constants going stale.

### Pitfall 6: Censuses a test or ledger change moves
- Collected arms: the lane run reports `517 collected` and this phase adds no arm (the invariant lives inside an existing arm), so the count stays 517. `ARM_FLOOR = 460` (mjs:144) is a lower bound and is already stale-low versus 517 (no ratchet test exists for it; not this phase's scope).
- Corpus files: `liveDbLaneCorpus()` printed 51 files; the floor is `CORPUS_FLOOR = 48` with `RATCHET_SLACK = 3` in the contract test. Do NOT add a new live-DB test file (it would move the corpus count and the slack); put the invariant in the existing wizard file.
- `CHANGELOG.md` entry per the repo's mechanism (every commit mapped), `VERSION` and `package.json` byte-equal 4-digit strings, never `npm version`.
- `TODOS.md` deletions in the ship PR (below), with CLAUDE.md pointer fixes in the same PR.

### Pitfall 7: Where the new lint pin lives
`src/__tests__/contracts/` carries a hand-maintained registry (`contracts-registry.test.ts` entries plus `REGISTRY.md`, with a documented set of still-unregistered files). A pin placed there invites a registry edit and a census move for no gain. Put `lint-gate-cache-free.test.ts` directly under `src/__tests__/`.

### Pitfall 8: `node_modules` is a symlink to the main checkout in this worktree
`node_modules -> ../quantalyze/node_modules`. `npm run lint` with the default cache location would write the MAIN checkout's `node_modules/.cache/.eslintcache`. Use `--cache-location` into a scratch path for any warm-cache measurement from the worktree (I did).

### Pitfall 9: ci.yml coordination
Phase 248 SQLGATES2 edits `.github/workflows/ci.yml` too. Keep the `frontend-lint` edit to that job, rebase on `origin/main` before the one CI run, and never write the skip-trailer tokens in a commit message (CLAUDE.md).

## Code Examples

### Ledger header after the shrink (shape only; keep one exact `# ENTRY_COUNT = N` line)
```text
# ⭐ SHRUNK 2026-12-01 (Phase 249 TESTLANES): 7 -> 0. Verbatim readings go in the plan SUMMARY.
#   * six wizard-rpcs-live-db arms re-seeded through service_role (founder ruling "Re-seed as service")
#   * sanitize-user-rpc P916 closed by an arm that reads auth.users directly; ledger kind K1 was wrong
#     (the cause is GoTrue's reader and the infinity ban, not baseline privilege state)
#
# ENTRY_COUNT = 0
```

### Fixture for the cold-equals-warm behavioural pin (shape)
```typescript
// Source: demonstrated this session with the repo's eslint 9.39.4
const eslintBin = join(REPO_ROOT, "node_modules/.bin/eslint");
const gateCmd = scripts.lint.split("&&")[0].trim().replace(/^eslint\b/, "");   // flags only
// write tmp/src/x.ts, tmp/eslint.config.mjs (local plugin rule flags `foo`), run once,
// then edit the rule to also flag `bar` WITHOUT touching x.ts, run again with the same flags,
// and expect the second run to report the new rule's finding.
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| supautils 3.2.0 (`17.6.1.104`..`.112`) | supautils 3.2.2 (`17.6.1.113`+) fixes `supautils_executor_start` | upstream release v3.2.2 | lane already pinned at `.113`; PROD is on `.104` |
| Live-DB lane with a known-bad ledger | lane green with an empty ledger | this phase | the aim stated in the ledger header since 2026-09-21 |

**Deprecated/outdated:** the `Cache ESLint` CI step (never effective under the metadata strategy).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | (retired: verified. CI's main run fails the P916 arm at the same `getUserById` line; see Pattern 2) | Pattern 2 | none |
| A2 | The dashboard SQL editor's role impersonation issues `SET ROLE` from a `postgres` session (so it is the crash shape) | Pattern 6 | If it uses a different mechanism the live exposure list is shorter; the measurement still stands |
| A3 | The hosted `supautils.hint_roles` cannot be overridden by the customer | Pattern 6 | A repo-side mitigation option would exist that this research omitted |
| A6 | The V3 repro (`CREATE ROLE` then `GRANT … TO CURRENT_USER` in a `postgres` session) crashes `.113` and `.104` as the 243-10 bisect describes | Pattern 6 | V3 reads "no observation"; the executor adapts the statement, and the second shape stays routed rather than closed |
| A4 | The control step (`sed` on `/etc/postgresql-custom/supautils.conf` + `pg_ctl reload -D "$PGDATA"`) works as written on `.104` | Pattern 6 | The executor adapts the command; 164.4.2-08 isolated the cause the same way |
| A5 | (retired: the fence module does not import `httpx`; the edit adds it, see Pattern 4) | Pattern 4 | none |

## Open Questions (RESOLVED)

1. **Does PROD's GoTrue also fail on `banned_until = 'infinity'`?**
   - What we know: the lane's GoTrue v2.188.1 fails `getUserById`, `listUsers` and `GET /user` for such a row; `csv-status/page.tsx` calls `listUsers({ perPage: 1000 })` and degrades to "—" emails on error (it ignores `usersResult.error`); `alert-digest` skips a group on a `getUserById` error (its test arm (c)).
   - What's unclear: PROD's GoTrue version, and whether any PROD user is infinity-banned.
   - Recommendation: the orchestrator runs two read-only checks (marker query first): `select count(*) from auth.users where banned_until = 'infinity'` and the project's auth version. If PROD is affected, that is a user-facing defect needing a founder decision on Route C (migration). Not a blocker for the arm.
   - RESOLVED 2026-12-01: PROD read 0 of 37 infinity-banned rows; Route C ruled (CONTEXT "LANE-01 sanitize_user P916"), plan 03.
2. **Fold the two overlapping wizard invariant arms into one `it.each`, or keep two titled arms?** Recommendation: keep two (no test deleted).
   - RESOLVED: plan 04 keeps both arms and folds the invariant into the existing mismatch arm.
3. **TEST project's Postgres image version.** `apply-test` runs migrations on shared TEST before PROD; if TEST is also on `.104` it is the first place a crash-shaped migration would hit. Read-only check via the TEST MCP; not in scope to change.
   - RESOLVED: out of scope for this phase; recorded as an unmeasured item in plan 05's founder handoff with the LANE-04 verdict.
4. **Keep a `lint:fast` local script?** Recommendation: no (Rule 2); founder may ask for it, and the pin test makes it safe.
   - RESOLVED: no `lint:fast` script (plan 02).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Docker Desktop | lane boot, LANE-04 | yes | 29.9.2 | none |
| Supabase CLI | `run.sh up` | yes | 2.84.2 (CI 2.98.2) | none |
| psql | lane, P916 Route B, LANE-04 | yes | /opt/homebrew/bin/psql | none |
| Python + pytest | LANE-02 | yes | 3.14.3, pytest 9.0.2 (also httpx, postgrest, supabase importable) | none |
| node / eslint | LANE-03 | yes | eslint 9.39.4 | none |
| `postgres:17.6.1.104` image | LANE-04 | not pulled (by instruction) | ~1.7 GB | none; the executor pulls it |
| Disk | LANE-04 pull | 9.3 GB free after my teardown | | `docker rmi` the probe image afterwards |

**Lane state:** I booted the lane (`run.sh up`, replay of 2 migrations), ran the ledger gate, ran probes, then `run.sh down` and `run.sh --assert-teardown` (`surviving quantalyze containers -> 0`). No container or repo file of mine remains; `git status` is clean in the worktree.

**Missing dependencies with no fallback:** none.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest (TS, root + live-DB lane config), pytest 9.0.2 (analytics-service) |
| Config file | `vitest.config.ts`, `vitest.livedb.config.ts`, `analytics-service/pytest.ini` |
| Quick run command | `node scripts/live-db-execution-ledger.mjs --self-test` ; `npx vitest run src/__tests__/live-db-execution-ledger.contract.test.ts src/__tests__/lint-gate-cache-free.test.ts` ; `cd analytics-service && python3 -m pytest tests/test_compute_jobs_fencing.py -k rpc_retry_timeout -p no:cacheprovider` |
| Full suite command | `bash scripts/local-stack/run.sh up && npm run test:live-db:ledger` then `bash scripts/local-stack/run.sh down` ; `npm run lint` ; `cd analytics-service && python3 -m pytest` |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| LANE-01 | ledger reads 0; failing set == empty ledger on the lane | lane gate | `npm run test:live-db:ledger` (prints `OK — the failing set is EXACTLY the ledger (0/0)`) | yes (gate), contract test edit needed |
| LANE-01 | contract test holds at 0 (ENTRY_COUNT, ceiling not stale, well-formedness validator can fail) | unit | `npx vitest run src/__tests__/live-db-execution-ledger.contract.test.ts` | yes, edit |
| LANE-01 | six arms pass as service_role seed; invariant arm refuses `authenticated`; mismatch arm asserts the grant | lane | `npm run test:live-db -- src/__tests__/wizard-rpcs-live-db.test.ts` (lane up) | yes, edit |
| LANE-01 | P916 arm reads `auth.users` + purge counts | lane | `npm run test:live-db -- src/__tests__/sanitize-user-rpc.test.ts` | yes, edit |
| LANE-02 | sustained timeout FAILS, call count 1, non-timeout re-raises, exhausted wrapper fails | unit (no DB) | `python3 -m pytest tests/test_compute_jobs_fencing.py -k rpc_retry_timeout` | no, Wave 0 |
| LANE-02 | `rpc` stays non-idempotent | unit | existing `test_non_idempotent_chains_execute_exactly_once_and_do_not_retry[rpc]` | yes |
| LANE-03 | gate carries no cache; a rule edit is seen immediately | unit + spawn | `npx vitest run src/__tests__/lint-gate-cache-free.test.ts` | no, Wave 0 |
| LANE-04 | verdict recorded from a `.104` container | manual (recipe), recorded verbatim | recipe in Pattern 6 | n/a |

### PROOF-01: RED then GREEN, per gate (neuter on a copy, `cp` back from a byte backup, `cmp`)
For every gate: `cp file $SCRATCH/file.orig` (byte backup), neuter, run and capture the RED line naming the arm, `cp $SCRATCH/file.orig file`, `cmp file $SCRATCH/file.orig` (silent), run GREEN. Never use `git checkout/restore/stash` on uncommitted work.

| Gate | Neuter | Expected RED, named | GREEN after restore |
|---|---|---|---|
| ledger NEW direction | in a COPY of the wizard test, change one re-seeded call back to `ownerClient.rpc(` and run the lane gate against it | `NEW: 1 failing arm(s) the ledger does not carry` naming that arm's full title | `OK … (0/0)` after `cp` back |
| ledger GREW | in a copy of the `.mjs`, set `ENTRY_CEILING` to 0 and give a copy of the ledger one line | `LEDGER GREW:` | self-test already carries this case and stays green |
| contract test ratchet | set `ENTRY_CEILING` back to 7 in a copy | `RATCHET STALE: the ledger is down to 0 entr(y/ies) but ENTRY_CEILING is still 7` | green at 0 |
| invariant arm | neuter by re-granting nothing; instead make the call as `admin` in a copy | the invariant arm fails: expected `42501`/message, got success | green |
| mismatch arm | change the expected message regex in a copy | RED naming the arm | green |
| P916 Route B | in a copy, drop the `UPDATE auth.users … banned_until` read or invert the `email IS NULL` expectation | RED naming the P916 arm | green |
| LANE-02 helper | in a copy of the fence file, change `pytest.fail(` to `pytest.skip(` | `test_…sustained_read_timeout_fails…` outcome is skipped/failed-to-assert RED, plus the call-count arm if the loop is restored | green |
| LANE-03 | in a copy of `package.json`, restore `--cache` | structural arm and behavioural arm RED by name | green |
| LANE-04 | n/a (measurement): include the V1 control on `.113` showing survival, so the probe is shown able to read both ways | `.104`: psql exits non-zero and the log carries signal 11; `.113`: `backend survived` | n/a |

### Sampling Rate
- **Per task commit:** the quick run command of the touched requirement.
- **Per wave merge:** `npx vitest run src/__tests__/live-db-execution-ledger.contract.test.ts src/__tests__/lint-gate-cache-free.test.ts`, the pytest unit arms, `node scripts/live-db-execution-ledger.mjs --self-test`.
- **Phase gate:** lane up, `npm run test:live-db:ledger` green at `0/0`, `npm run lint` cold, then `run.sh down` and `--assert-teardown`.

### Wave 0 Gaps
- [ ] `analytics-service/tests/test_compute_jobs_fencing.py` — the four unit arms for the helper (LANE-02)
- [ ] `src/__tests__/lint-gate-cache-free.test.ts` — structural and behavioural pins (LANE-03)
- [ ] contract-test non-vacuity arm using `parseLedger` (LANE-01)
- [ ] `--self-test` case: GREEN for an empty ledger and a zero-failure artifact (LANE-01)
- [ ] if Route B: DSN pass-through in `vitest.livedb.globalsetup.ts` and `vitest.livedb.config.ts` with a loopback assertion (LANE-01)

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no auth flow changes) | n/a |
| V3 Session Management | yes, the P916 arm asserts session and refresh-token purge | assert via DB counts and a refused refresh |
| V4 Access Control | yes, the wizard RPC grant layer is the control under test | keep `authenticated` EXECUTE withdrawn; invariant arm pins it |
| V5 Input Validation | no | n/a |
| V6 Cryptography | no | n/a |
| V14 Configuration | yes, CI cache and public-repo disclosure | no-cache gate; verdicts only in tracked text |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Browser calling a service-role-only RPC directly | Elevation of privilege | GRANT layer (Migration B); invariant arm asserts the refusal and that no row was written |
| Public-repo leakage in a ledger line or a verdict | Information disclosure | contract test's specimen scan; record `SHOW` values and exit codes, never hosts, DSNs, paths |
| Lane DSN reaching a non-local database (Route B) | Tampering | duplicate the loopback assertion beside `assertLocalApiUrl`; the lane refuses a non-loopback DSN |
| A crash-shaped statement in a PROD-applied migration | Denial of service | optional author-time refusal of executable `SET [LOCAL] ROLE`; PROD image upgrade |
| Replaying a write RPC after a timeout | Tampering (fence state) | single-call helper; `rpc` stays non-idempotent |

**Never against PROD:** nothing in this research touched PROD or Railway variables. The lane's keys in `.stack-env` are the CLI's public demo credentials for a loopback stack and are not reproduced here.

## Sources

### Primary (HIGH confidence)
- Repo files read this session with line citations above: `src/__tests__/wizard-rpcs-live-db.test.ts`, `src/__tests__/sanitize-user-rpc.test.ts`, `scripts/live-db-execution-ledger.{mjs,txt}`, `src/__tests__/live-db-execution-ledger.contract.test.ts`, `supabase/schema/baseline.sql` (create/finalize/guard/sanitize bodies and grants), `supabase/migrations/20260814120000_wizard_rpcs_revoke_authenticated.sql`, `analytics-service/tests/{test_compute_jobs_fencing,live_db_transport,test_live_db_transport,test_live_db_reach_roster}.py`, `package.json`, `.github/workflows/{ci,contracts}.yml`, `scripts/local-stack/{run.sh,function-denial-probe.sql,reset-public-default-acl.sql}`, `vitest.livedb.config.ts`, `vitest.livedb.globalsetup.ts`, `node_modules/eslint/lib/cli-engine/lint-result-cache.js`.
- Measured on the local lane this session: ledger gate `OK … (7/7)` with `executed: 436 test(s) (429 passed, 7 failed), 81 skipped, 517 collected, across 51 file(s)`; GoTrue log lines; psql row reads; PostgREST status codes; the `infinity` falsification; ESLint cold/warm and the cache-mask fixtures; the pytest RED probe.

### Secondary (MEDIUM confidence)
- https://github.com/supabase/supautils/releases — v3.2.2 lists "Fix crash in supautils_executor_start" (#190). [CITED]
- `.planning/milestones/v1.20-phases/164.4.2-subsetsplit-…/164.4.2-08-SUMMARY.md` lines 403-476 — the earlier lane measurement of the crash on `.104`/`.106`.

### Tertiary (LOW confidence)
- The SQL editor's impersonation mechanism and hosted-config override limits (A2, A3).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — existing tools only, versions read from the machine.
- Architecture: HIGH for LANE-01/02/03 (measured), MEDIUM for LANE-04 (recipe unrun).
- Pitfalls: HIGH — each was hit or demonstrated this session.

**Research date:** 2026-12-01
**Valid until:** 2026-12-15 (lane images, GoTrue version and the PROD version can move; re-read before the executor starts LANE-04).

## TODOS.md entries this phase closes (delete in the ship PR; name them in the CHANGELOG entry)

Regenerate line numbers with `grep -n` on each id; the starts at this commit are:

| Id | TODOS.md start | Other places that cite it |
|---|---|---|
| `[164.9-LIVEDB-LANE-EXECUTION-CENSUS]` | line 1234 | `docs/ci-yml-notes.md` (comment block above the `frontend-live-db-lane` notes, "18 arms … the dated, shrink-only record of exactly those 18": stale prose, refresh it in the same PR); `.planning/WINDOWS.md` rows 63 and the JSON mirror (planning, not touched by the ship PR); `DESTINATION` in `scripts/live-db-execution-ledger.mjs:99`, `src/__tests__/live-db-execution-ledger.contract.test.ts:77`, header comments in `scripts/live-db-execution-ledger.{mjs,txt}` and `scripts/live-db-execution-reporter.mjs`; `TODOS.md:4321` (inside the wizard entry, deleted together). Keep the id as a class label in code; add a dated `⛔ CORRECTED` note in CLAUDE.md. |
| `[164.4.2-WIZARD-ARMS-SEED-AS-AUTHENTICATED]` | line 4311 | none outside TODOS.md and `.planning`/CHANGELOG history |
| `[164.9-RPC-RETRY-NARROWED-SKIP-REOPENED]` | line 2514 (ends with the `⭐ Owned by Phase 249 … LANE-02` line) | none outside TODOS.md and history |
| `[LINT-CACHE-MASKS-WARNINGS]` | line 4139 (+ its `Owned by` line) | none outside TODOS.md and history; its "exit 1 at zero-warning tolerance" premise is not reproducible (say so in the CHANGELOG `### Root cause`) |
| `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` | line 4328 (+ the lead-in sentence at line 4267, "The one exception to watch is …") | `CLAUDE.md:195-197` ("`TODOS.md` `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` owns it"): replace with a dated `⛔ CORRECTED` note carrying the measured verdict. Delete only once measured and fixed or explicitly routed by the founder; if routed, replace with a founder-owned infra entry. |

Per the repo's rule, LOW and Info review survivors from this phase go in its `REVIEW.md`, not in `TODOS.md`.
