---
phase: 249-testlanes-every-live-db-lane-test-executes-a-fence-timeout-f
plan: 05
subsystem: testing
tags: [lane-04, supautils, function-denial, grant-to-current-user, prod-image, measurement]
requires: ["249-04"]
provides:
  - "The dated LANE-04 verdict: PROD's image version 17.6.1.104 crashes a backend on V1 (SET ROLE to a hint role, then a refused EXECUTE); 17.6.1.113 survives V1; V3 (GRANT <role> TO CURRENT_USER) crashes BOTH images; V2 (PostgREST shape) crashes neither"
  - "The PROD exposure list with repo evidence (0 executable occurrences of either shape in migrations)"
  - "The founder's routing decision: route-infra-entry"
affects: [249-testlanes]
tech-stack:
  added: []
  patterns: ["crash defined before measuring (non-zero psql exit AND a new signal-11 log line)", "two-sided control: the same probe survives once hint_roles is emptied"]
key-files:
  created: []
  modified: []
key-decisions:
  - "Founder ruling \"Rule now, upgrade later (Recommended)\" (2026-12-01) = option route-infra-entry: interim operating rule naming both shapes now, PROD upgrade to 17.6.1.113 or later is a founder-owned infrastructure item, the author-time migration guard is booked rather than built in 249"
requirements-completed: [LANE-04]
status: complete
commits: 0
plan_head_before: 201cf08e32b4880849f38ffce9091d070e14f525
plan_head_after: 201cf08e32b4880849f38ffce9091d070e14f525
actuals:
  tokens: 9000
  tasks: 3
  commits: 0
---

# Phase 249 Plan 05: LANE-04 the PROD image crash is measured, and the founder routed it Summary

PROD's image version 17.6.1.104 crashes a backend on the lane's own function-denial probe (3 of 3), 17.6.1.113 survives it (3 of 3), and `GRANT <role> TO CURRENT_USER` crashes BOTH images (3 of 3 each), so an upgrade retires one crash shape and not the other; the founder chose `route-infra-entry`.

`commits: 0` is measured and legitimate: this plan changes no tracked source file. Its only tracked output is this SUMMARY, committed after the measurement and the decision. All readings were taken in throwaway local containers; nothing connected to PROD or shared TEST.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 (tracer) | PROD's image version in a throwaway container, parity proven, V1 read three times | none (measurement only) |
| 2 | V2/V3 and the hint_roles control on `.104`, V1/V2/V3 on `.113`, exposure greps, verdict, cleanup | none (measurement only) |
| 3 (checkpoint:decision, blocking-human) | Founder routes the exposure fix | none; answered `route-infra-entry` |

## The verdict, verbatim (`verdict.md`)

# LANE-04 verdict (measured 2026-12-01 UTC, throwaway local containers, no PROD or TEST connection)

Images: supabase/postgres 17.6.1.104 (PROD's image version; pulled from Docker Hub because the ECR Public registry was unreachable from Docker Desktop; same tag) and public.ecr.aws/supabase/postgres 17.6.1.113 (the lane pin). Both ran as aarch64 Linux containers with no published port.

CRASH definition (fixed before measuring): psql exits non-zero AND the container log gains a NEW `terminated by signal 11` line during that attempt. Anything else reads "no crash observed", never "safe".

## Parity (identical on both images, no config change needed)
- version: PostgreSQL 17.6 on aarch64-unknown-linux-gnu, gcc 15.2.0
- session_preload_libraries: supautils
- supautils.hint_roles: anon, authenticated, service_role (equals PROD's value measured read-only at discuss time)
- postgres rolsuper: f (the session is not a superuser, so it exercises the hook like the lane's does)

## Results (3 attempts each; psql_exit / new signal-11 log lines per attempt)
| shape | 17.6.1.104 | 17.6.1.113 |
|---|---|---|
| V1 lane probe verbatim (postgres session, SET LOCAL ROLE authenticated, refused EXECUTE) | CRASH 3/3 (exit 2, +1 signal 11 each; psql "server closed the connection unexpectedly") | no crash observed in 3 attempts (exit 0, +0; NOTICE "EXECUTE refused (42501) and the backend survived" printed 3/3) |
| V2 PostgREST shape (authenticator session, set_config('role','authenticated',true), refused call) | no crash observed in 3 attempts (exit 0, +0; ERROR: permission denied for function lane249_probe, SQLSTATE 42501 class) | no crash observed in 3 attempts (exit 0, +0; same ERROR line) |
| V3 `GRANT <role> TO CURRENT_USER` (postgres session, inside BEGIN..ROLLBACK, after CREATE ROLE ... NOLOGIN) | CRASH 3/3 (exit 2, +1 signal 11 each) | CRASH 3/3 (exit 2, +1 signal 11 each) |
| V1 control, hint_roles emptied (SHOW printed an empty value after reload) | no crash observed in 3 attempts (exit 0, +0; survived NOTICE printed 3/3) | not run (control was .104 only) |

The no-transaction V3 variant was not needed (V3 already crashed .113 inside a transaction).

## Did the probe read both ways?
Yes. V1 crashed 17.6.1.104 3/3, and the same probe survived 3/3 on 17.6.1.104 once `supautils.hint_roles` was emptied, and survived 3/3 on 17.6.1.113. The crash is therefore caused by the hint_roles hook, not by the probe or the container. The 164.4.2 reading is reproduced on PROD's image version.

## Reading
- PROD's image version 17.6.1.104 CRASHES a backend on V1: a `postgres` session that SET ROLEs to a hint role and is then refused EXECUTE on a function. Upgrading to 17.6.1.113 or later retires V1 (3/3 survived).
- V2 (the PostgREST shape, an `authenticator` session with set_config role) did NOT crash either image in 3 attempts. That is evidence, not proof, for ordinary API traffic.
- V3 (`GRANT <role> TO CURRENT_USER` in a `postgres` session) CRASHES BOTH images, 3/3 each. An upgrade to 17.6.1.113 does NOT retire V3.

## Repo exposure (read-only greps over supabase/migrations/*.sql)
- Executable role switches: 1 hit, `20260716120000_backfill_staff_role_both.sql:73` `SET role = 'both'`, a column assignment inside an UPDATE, not a role switch. Pattern: `^[[:space:]]*(execute[[:space:]]+')?set[[:space:]]+(local[[:space:]]+)?role|set_config\('role'|reset role`. Dynamic variants such as `EXECUTE format('SET LOCAL ROLE %I', ...)` are not matched by that pattern; a separate grep for `SET [LOCAL] ROLE` followed by `%`, a quote or a double quote found 0 hits.
- Executable `GRANT ... TO CURRENT_USER`: 0 hits (0 files contain the phrase, comments included).
- Net: no migration today contains either crash shape, so an auto-applied migration cannot hit them now.

## PROD paths that can reach a crash shape
- Dashboard SQL editor role impersonation, and any operator psql or MCP session that switches to a hint role and then calls a function that role cannot execute (V1). The editor's exact mechanism is an assumption (RESEARCH A2), not measured.
- Any operator session that runs `GRANT <role> TO CURRENT_USER` (V3), on PROD today and still after an upgrade to .113.
- A future auto-applied migration whose body or post-verify switches role or grants a role to CURRENT_USER. There is no human gate between a merge and the PROD apply (the Production reviewer gate was removed 2026-09-23), so the only defence is author-time review.
- PostgREST traffic: V2 read no crash on either image. pg_cron jobs: no role switch in any scheduling migration. The SQL self-test corpus runs only on private lanes, never PROD.

## Unmeasured
- Shared TEST's Postgres image version was not read (RESEARCH Open Question 3). TEST runs apply-test before PROD, so a crash-shaped migration would hit it first.
- PROD's CPU architecture was not read; the containers ran aarch64. The crash reproduced on the same tag and config, but arch parity with PROD is unverified.

## Fix options framed by the readings
- upgrade-prod: PROD to 17.6.1.113 or later retires V1. V3 stays exposed, so an interim rule must still name V3 (no `GRANT <role> TO CURRENT_USER` in a PROD session).
- route-infra-entry: founder-owned infrastructure entry for the upgrade, plus an interim operating rule naming BOTH shapes (V1: no SET ROLE to a hint role followed by a possibly refused function call; V3: no GRANT of a role TO CURRENT_USER).
- no-crash-record: NOT available. V1 crashed 17.6.1.104 by the definition and the probe read both ways.
- Optional add-on: an author-time refusal of executable role switches and GRANT TO CURRENT_USER in supabase/migrations/*.sql.

## Every attempt line (`readings.txt`, verbatim)

Parity readings, `17.6.1.104`:

```
version 17.6.1.104: PostgreSQL 17.6 on aarch64-unknown-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit
session_preload_libraries 17.6.1.104: supautils
supautils.hint_roles 17.6.1.104: anon, authenticated, service_role
postgres_rolsuper 17.6.1.104: f
```

Parity readings, `17.6.1.113`:

```
version 17.6.1.113: PostgreSQL 17.6 on aarch64-unknown-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit
session_preload_libraries 17.6.1.113: supautils
supautils.hint_roles 17.6.1.113: anon, authenticated, service_role
postgres_rolsuper 17.6.1.113: f
```

Attempts, `17.6.1.104`:

```
V1 17.6.1.104 attempt 1 psql_exit=2 new_signal11_lines=1
V1 17.6.1.104 attempt 2 psql_exit=2 new_signal11_lines=1
V1 17.6.1.104 attempt 3 psql_exit=2 new_signal11_lines=1
V2 17.6.1.104 attempt 1 psql_exit=0 new_signal11_lines=0
V2 17.6.1.104 attempt 2 psql_exit=0 new_signal11_lines=0
V2 17.6.1.104 attempt 3 psql_exit=0 new_signal11_lines=0
V3 17.6.1.104 attempt 1 psql_exit=2 new_signal11_lines=1
V3 17.6.1.104 attempt 2 psql_exit=2 new_signal11_lines=1
V3 17.6.1.104 attempt 3 psql_exit=2 new_signal11_lines=1
control supautils.hint_roles 17.6.1.104 after reload: []
V1-control 17.6.1.104 attempt 1 psql_exit=0 new_signal11_lines=0
V1-control 17.6.1.104 attempt 2 psql_exit=0 new_signal11_lines=0
V1-control 17.6.1.104 attempt 3 psql_exit=0 new_signal11_lines=0
```

Attempts, `17.6.1.113`:

```
V1 17.6.1.113 attempt 1 psql_exit=0 new_signal11_lines=0
V1 17.6.1.113 attempt 2 psql_exit=0 new_signal11_lines=0
V1 17.6.1.113 attempt 3 psql_exit=0 new_signal11_lines=0
V2 17.6.1.113 attempt 1 psql_exit=0 new_signal11_lines=0
V2 17.6.1.113 attempt 2 psql_exit=0 new_signal11_lines=0
V2 17.6.1.113 attempt 3 psql_exit=0 new_signal11_lines=0
V3 17.6.1.113 attempt 1 psql_exit=2 new_signal11_lines=1
V3 17.6.1.113 attempt 2 psql_exit=2 new_signal11_lines=1
V3 17.6.1.113 attempt 3 psql_exit=2 new_signal11_lines=1
```

The V2 SQLSTATE line on both images, all six attempts: `ERROR:  permission denied for function lane249_probe`. The control's SHOW value: empty (`[]`) after the reload and before the three `V1-control` attempts. The V1 survived NOTICE printed 3/3 on `.113` and 3/3 under the control.

## Recipe adaptations

- The `.104` image was referenced as `supabase/postgres:17.6.1.104` (Docker Hub), digest `sha256:5deba92e50cd17bfacf8603834d317cdf3bfc1c016ec8293991997fa3b55fa3d`, because the ECR Public registry was unreachable from Docker Desktop. The orchestrator pulled it; this plan did not. The `.113` image is `public.ecr.aws/supabase/postgres:17.6.1.113`, already local.
- The disk precondition (at least 4 GiB) read 2.9 GiB at the first dispatch, so the first run stopped at a checkpoint without pulling or starting anything. On resume it read 3.7 GiB with the pull already done and the orchestrator waived the floor.
- Plan 04's teardown assertion: `SELF-TEST: surviving quantalyze containers -> 0`, exit 0. The plan-anchor check passed (2 claims, no stale claim).
- Host-loopback trust worked on both images; no `PGPASSWORD` was needed. `V3-notx` was not run (V3 crashed `.113` inside a transaction). The control used the `sed` plus `pg_ctl reload` form from RESEARCH against the setting's line in the image's custom supautils config; no further adaptation.

## Cleanup and disk readings

- `docker rm -f -v lane249-pg104 lane249-pg113` done; `docker ps -a` shows 0 `lane249-` names.
- `docker rmi supabase/postgres:17.6.1.104` done. The only postgres image left is `public.ecr.aws/supabase/postgres:17.6.1.113`; no other image was touched and nothing was pruned.
- `docker system df` after: Images 13, 8.82GB; Containers 0; Local Volumes 0; Build Cache 0B. Before the pull: the same 13 images and 8.82GB.
- `df -h` Avail on the data volume: 2.9Gi at first dispatch, 3.7Gi at resume, 3.6Gi after cleanup.

## Founder decision

Relayed through the main session, verbatim: "Rule now, upgrade later (Recommended)". Chosen option id: **`route-infra-entry`**. As relayed:

1. A dated interim operating rule in CLAUDE.md naming both shapes, banned in any PROD or TEST session: `SET [LOCAL] ROLE` to a hint role followed by a possibly refused function call, and `GRANT <role> TO CURRENT_USER`.
2. The TODOS entry stays as a founder-owned infrastructure item: upgrade PROD Postgres to 17.6.1.113 or later when a restart window suits. V3 stays exposed even after the upgrade.
3. The author-time migration guard is booked as a TODOS entry, not built in Phase 249.

No exposure fix, PROD connection, TODOS edit or CLAUDE.md edit was made by this plan.

## Deviations from Plan

None. The plan executed as written, apart from the recipe adaptations listed above (image registry, waived disk floor on resume). The first dispatch stopped at the unmet disk precondition as the plan requires; it changed nothing.

## Known Stubs

None.

## Threat Flags

None. The plan changed no source and opened no new surface; the exposure it measured is recorded above and routed by the founder's decision.

## Ship notes for the orchestrator

These are ship-time edits that follow from the founder's answer (`route-infra-entry`). This plan made none of them, and `TODOS.md` and `CLAUDE.md` stay untouched until the orchestrator does.

1. **CLAUDE.md, the 2026-09-23 lane-pin bullet.** Replace its last sentence ("Whether PROD's own image (`.104` per the drift-check log) crashes the same way is UNMEASURED; `TODOS.md` `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` owns it.") with a dated `⛔ CORRECTED 2026-12-01 (Phase 249 LANE-04)` note, keeping the sentence as lineage. The note states: measured locally on `17.6.1.104` and `17.6.1.113` (3 attempts per cell, crash = non-zero psql exit plus a new signal-11 log line): V1 (the lane probe) crashes `.104` 3/3 and survives `.113` 3/3 and survives `.104` with `hint_roles` emptied 3/3; V2 (PostgREST shape) crashes neither; V3 (`GRANT <role> TO CURRENT_USER` in a `postgres` session) crashes BOTH images 3/3. The entry `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` is converted rather than deleted (item 2).
2. **CLAUDE.md interim operating rule (new, dated 2026-12-01).** Suggested text: "In any PROD or shared-TEST session (SQL editor, psql, MCP) never run `SET [LOCAL] ROLE` or `set_config('role', …)` to `anon`, `authenticated` or `service_role` and then call a function that role may not execute, and never run `GRANT <role> TO CURRENT_USER`. Measured 2026-12-01 (Phase 249 LANE-04): the first crashes a backend on PROD's image `17.6.1.104`; the second crashes it on `17.6.1.104` AND `17.6.1.113`, so an image upgrade does not retire it. No migration today contains either shape (0 executable occurrences); a migration or post-verify must not introduce one." Place it beside the lane-pin bullet.
3. **TODOS.md, convert `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]`** into a founder-owned infrastructure entry (keep the id or repoint it in the same commit): owner the founder; trigger a restart window that suits; action upgrade PROD Postgres to `17.6.1.113` or later; note that V1 is retired by the upgrade, V3 is NOT, and the interim rule stays after the upgrade. Do not delete it: the exposure is neither fixed nor closed. Fix any pointer to the old "UNMEASURED" wording in the same commit (the lead-in sentence in CLAUDE.md is item 1).
4. **TODOS.md, new entry for the author-time migration guard** (founder item 3): refuse executable role switches (`SET [LOCAL] ROLE`, `set_config('role', …)`, `RESET ROLE`, and dynamic `EXECUTE format('SET LOCAL ROLE …')`) and `GRANT <role> TO CURRENT_USER` in `supabase/migrations/*.sql`, in the style of `scripts/lint-migration-data-dependence.mjs`. Reason: no human gate stands between a merge touching `supabase/migrations/**` and its PROD apply, and TEST applies first. Not built in Phase 249.
5. **Unmeasured items to carry into the TODOS wording:** shared TEST's Postgres image version (RESEARCH Open Question 3) and PROD's CPU architecture (the containers ran aarch64).
6. **CHANGELOG at ship:** name LANE-04 as measured and routed (no source change), and name the TODOS entries converted or added above. No `TODOS.md` entry is closed by this plan, so none is deleted.

## Self-Check: PASSED

- This SUMMARY exists at its path, and the only tracked change from this plan is this file.
- `commits: 0` matches `git rev-list --count 201cf08e32b4880849f38ffce9091d070e14f525..HEAD` taken before this commit.
- No `lane249-` container exists and `public.ecr.aws/supabase/postgres:17.6.1.113` is still present (`.104` removed).
- No host, DSN, container id, scratch path or home path appears in this file.
