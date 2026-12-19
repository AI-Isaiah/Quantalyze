---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
reviewed: 2026-12-08T00:30:00Z
depth: standard
files_reviewed: 25
files_reviewed_list:
  - .github/workflows/prod-prober.yml
  - analytics-service/tests/test_match_router.py
  - docs/runbooks/match-engine.md
  - docs/runbooks/prod-prober-cadence-go-live.md
  - docs/runbooks/prod-prober-dispatch-go-live.md
  - scripts/baseline-content-drift-check.mjs
  - scripts/dump-sql-functions.ts
  - scripts/mutation-floors.mjs
  - scripts/prod-prober/arms/cron-obs.mjs
  - scripts/prod-prober/fixtures/cron-obs/body-allocator-failed-ok.json
  - scripts/prod-prober/fixtures/cron-obs/body-allocator-failed-partial.json
  - scripts/prod-prober/fixtures/cron-obs/ok.json
  - scripts/prod-prober/run.mjs
  - src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/lint-sql-gates.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
  - src/__tests__/prod-prober-dispatch-wiring.test.ts
  - src/__tests__/prod-prober-incident.test.ts
  - src/__tests__/prod-prober-wiring.test.ts
  - supabase/migrations/20261207120000_prod_prober_dispatch.sql
  - supabase/migrations/down/20261207120000-rollback.sql
  - supabase/schema/functions/prod_prober_dispatch.sql
  - supabase/tests/test_prod_prober_dispatch.sql
findings:
  critical: 0
  warning: 3
  info: 7
  total: 10
  necessity: 0
status: issues_found
---

# Phase 280: Code Review Report

**Reviewed:** 2026-12-08T00:30:00Z
**Depth:** standard, with cross-file tracing into `analytics-service/routers/match.py`, `scripts/prod-prober/incident.mjs`, `scripts/prod-prober/seams.mjs`, `scripts/prod-prober/arms/pyapi06.mjs`, `scripts/prod-prober/arms/mt5.mjs`, `scripts/prod-prober/cron-manifest.json` and the baseline's `public` schema grants.
**Files Reviewed:** 25
**Status:** issues_found

## Summary

Scope: `git diff 5633b72da..HEAD -- . ':!.planning'` (25 files), head `87f9ba517`.

The migration is careful work. It reads the Vault secret with the count-and-value scan and refuses a blank, multi-line or duplicate secret by name without echoing the value. The destination guard is an equality check, nothing swallows a failed post, and EXECUTE is held by the owner alone. Its catalogue-only verify block fits schema-only TEST, and the gate's eight arms D1 to D8 each target their own guard. I found no BLOCKER and no exploitable path in the SQL. The `SET search_path = public, pg_catalog` shape is the house convention (327 uses), and `public` grants only USAGE to anon, authenticated and service_role (`supabase/schema/baseline.sql:19447-19450`), so a shadowing function cannot be planted. The OPSA-02 scrub is complete inside `cron-obs.mjs`. The OPSA-05 extractor is anchored correctly, and the four-key wire order it relies on is pinned on every `cron_recompute` return path that the tests reach.

Three MEDIUM findings:
- **WR-01:** the go-live runbook lacks the Data API pre-flight that founder ruling 3 (replaced) requires.
- **WR-02:** a mid-run kill-switch abort answers `status: disabled` with the live `failed` count, so allocator failures before the flip read green. The arm's comment states the opposite.
- **WR-03:** the SC-1 query never measures the trailing gap. This adds to the fixer round's rewrite of that query.

Seven LOW or Info items follow.

**Already known and not re-reported:** a dead dispatch is masked by the `schedule:` fallback's contacts. That covers the workflow header at `.github/workflows/prod-prober.yml:96-99`, the dispatch runbook's "Rotation" and "deliberately does not cover" sentences, the cadence runbook's new line 10 ("is the alarm when dispatch stops"), and the SC-1 query counting every `prod_prober` contact rather than only `trigger=pg_cron` ones.

Verified locally: `node scripts/prod-prober/run.mjs --self-test` passed 138/138. `npx vitest run` on `prod-prober-dispatch-wiring`, `prod-prober-wiring` and `prod-prober-incident` passed 167/167. The SQL gate was not run (no lane on this host).

Reference rubrics read: `necessity-review.md` and `cicd-review-patterns.md`. No necessity finding met the evidence rule. The Vault duplicate-row guard (`v_cnt > 1`) may be an impossible state, if real Vault keeps a unique index on `name`. Nothing in this repository proves that, so it is not reported. CI/CD checks on `prod-prober.yml`: the job has `timeout-minutes: 20`, actions are SHA-pinned, and it is not a deploy workflow. No finding.

## Warnings

### WR-01 (MEDIUM, WARNING): the go-live runbook lacks the Data API pre-flight that founder ruling 3 requires

**File:** `docs/runbooks/prod-prober-dispatch-go-live.md:117-195` (Pre-flight P0 to P5), `:103-105` (Blast radius item 2)
**Issue:** CONTEXT line 58 (the 2026-12-08 ruling 3, replaced: "Accept as named residual") makes acceptance conditional on one step: "The go-live runbook gains a founder pre-flight: confirm in the Supabase dashboard that `net` is NOT among the Data API's exposed schemas (exact click path in the runbook)." The runbook at HEAD has no such step. P0 to P5 cover the marker, the function ACL, the secret count, the workflow input, manifest agreement and a clean tree. `grep -n "PGNET-QUEUE\|exposed schemas\|Data API"` over the runbook returns nothing. The residual id `[280-PGNET-QUEUE-PUBLIC-READ]` does not appear in the runbook either.

CONTEXT line 57 records a measured ACL on both pg_net tables: `{supabase_admin=arwdDxtm/supabase_admin,=arwdDxtm/supabase_admin}`, which is ALL privileges to PUBLIC. Blast radius item 2 says the token is readable "by any role that can use pg_net". That understates it: CONTEXT measured a PUBLIC grant, so the Data API exposure of `net` is the only gate between an anon or authenticated client and the queued bearer token.

This blocks go-live (plan 06, the step that puts the token into Vault), not the merge. An operator following the runbook as written would store the token without performing the control the founder made the acceptance depend on.
**Fix:** Add a blocking pre-flight (for example P2a, before the founder stores the token) with the exact dashboard click path. In the current dashboard that is Project Settings → Data API → "Exposed schemas", or Integrations → Data API on newer layouts; confirm the path when writing. Expected: `net` absent. Abort if present. Reword Blast radius item 2 to cite CONTEXT's measured PUBLIC ACL and name `[280-PGNET-QUEUE-PUBLIC-READ]` as the founder-accepted residual. Optionally add a P1-style SQL companion: read `pgrst.db_schemas` from `pg_db_role_setting` for the authenticator role. It is not authoritative on every Supabase layout, so the dashboard check stays the gate.

### WR-02 (MEDIUM, WARNING): a mid-run kill-switch abort answers `disabled` with the live `failed` count, and the arm calls it green on a false premise

**File:** `scripts/prod-prober/arms/cron-obs.mjs:744-746` (and the header at `:88-89`, plus the `MATCH_BODY_HEALTHY` doc at `:400-403`)
**Issue:** The judge reads `failed` only for `ok` and `partial`, on the stated premise that "`disabled` and `no_allocators` come from `_early_return`, which hard-codes `failed` 0, so they need no count." That premise is false for `disabled`. In `analytics-service/routers/match.py:3389-3398` the per-allocator loop re-reads the kill switch, sets `mid_run_kill_switch_state = _mid_run_state` and breaks. The return at `match.py:3468-3487` then answers `{"status": mid_run_kill_switch_state, "processed": processed, "skipped": skipped, "failed": failed, ...}` with the LIVE counters. `_mid_run_state` can be `KILL_SWITCH_DISABLED == "disabled"` (`match.py:289`). So a run that failed N allocators before an operator flipped the kill switch answers `{"status":"disabled",...,"failed":N}`, and the arm logs it as healthy and pages nothing. The `kill_switch_unavailable` variant of the same return is already in `MATCH_BODY_FAILING`, so only the `disabled` variant leaks.

Ruling OPSA-05 names `ok` and `partial`, so whether `disabled` with `failed > 0` should page is a scope call for the caller. The false premise in three comments is a defect either way: it tells the next reader the case cannot occur.
**Fix:** Either extend the count read to `disabled` and fire `cron-body-allocator-failed` when `failed > 0`, keeping an unreadable count green for `disabled`, since the early-return form `{"status":"disabled","disabled":true}` at `match.py:2640` belongs to a different endpoint. Add a fixture `{"status":"disabled","processed":2,"skipped":0,"failed":1,...}` RED-first and a `match.py` test pinning the mid-run return's key order. Or, if the caller rules it out of scope, correct the three comments to say the mid-run abort CAN carry `failed > 0` under `disabled`, and that the arm deliberately does not page on it.

### WR-03 (MEDIUM, WARNING): the SC-1 query never measures the gap after the last contact (an addition to the fixer round's rewrite of this query)

**File:** `docs/runbooks/prod-prober-dispatch-go-live.md:311-323`
**Issue:** `gap` is `completed_at - lag(completed_at)` over the contacts inside the window, so the interval from the LAST contact to the window's end is never a row. If dispatch dies at hour 45 of a 48 h window, `max_gap` reads from the healthy part and stays under 2 h. `hours_with_contact` loses only 3 of 48 hours (93.75 %, still ≥ 90 %). Both acceptance arms pass on a window that ends in a 3 h outage. SC-1 is the phase-goal measurement (plan 07 decides it from this query), so a false pass here is a phase-goal gap. The fixer round is already changing this query to count only `trigger=pg_cron` contacts (the known item), so this belongs in the same edit.
**Fix:** Close the series at the window end, for example `UNION ALL SELECT '<window end, UTC>'::timestamptz` as a sentinel row in `c` before computing `lag`, excluded from `contacts`. State the window end explicitly instead of leaving it open-ended (`completed_at >= start` has no upper bound). Count the denominator for `hours_with_contact` from the same two bounds.

## Info

### IN-01 (LOW): `cron-body-allocator-failed` remedy says "a minority of allocators failed", which is false for a `partial` slice

**File:** `scripts/prod-prober/arms/cron-obs.mjs:361-362`
**Issue:** `partial` is decided before the ratio block in `match.py:3496-3527` ("never conflated with it"), so a `partial` body can carry `processed: 0, failed: N`, which is a total failure of the slice. The remedy text then misleads the operator about the size of the fault.
**Fix:** Say "one or more allocators failed their recompute (a `partial` slice can carry any ratio, including all of them)".

### IN-02 (LOW): a dispatch with `trigger=pg_cron` and a non-empty `arm` exits 0 and files no issue

**File:** `.github/workflows/prod-prober.yml:315-319, 389-393, 442`
**Issue:** A narrowed `--arm` run exits 2 by design. The posture line then exits 0 for `TRIGGER=pg_cron` regardless of `ARM`, and the incident step is skipped by `inputs.arm == ''`. That combination reads `success` and files nothing, which contradicts the `arm` input's description ("can never be mistaken for a pass") and the T-280-17 note at `:366-369` ("the issue is still filed or updated"). It is reachable only by a hand dispatch. PROD's body never sends `arm`.
**Fix:** Guard the posture on an empty `ARM` as well: `{ [ "${GITHUB_EVENT_NAME:-}" = "schedule" ] || [ "${TRIGGER:-}" = "pg_cron" ]; } && [ -z "${ARM:-}" ]`. Update the two posture pins in `prod-prober-wiring.test.ts`, `prod-prober-incident.test.ts` and the `postureLiteral` regex in `prod-prober-dispatch-wiring.test.ts`.

### IN-03 (LOW): the `run.mjs` header now claims no response body reaches a defect line, which is false prober-wide

**File:** `scripts/prod-prober/run.mjs:52-54`
**Issue:** The rewritten sentence reads "Phase 280, OPSA-02: no response body, no pg_net error text and no unrecognised status token reaches a defect line". OPSA-02 is scoped to `cron-obs.mjs` (REQUIREMENTS.md:127, ROADMAP SC-2), and other arms still print remote text into the public table: `pyapi06.mjs` has `Body: ${bodyExcerpt(...)}` at `:131, 139, 164, 172, 180, 201, 209, 238`, and `mt5.mjs:261-290` prints the first stderr line. Separately, `seams.mjs:222` carries psql stderr into `measure-fail` (deferred per CONTEXT).
**Fix:** Scope the sentence to the `cron-obs` arm and name the remaining sites as outside OPSA-02.

### IN-04 (Info): the rest of the prober still copies remote text into the public issue (outside OPSA-02)

**File:** `scripts/prod-prober/arms/pyapi06.mjs:91-94` (and the call sites in IN-03), `scripts/prod-prober/arms/mt5.mjs:261`
**Issue:** The phase title promises "copies no remote text into public issues", but the requirement covers `cron-obs` only. The pyapi06 bodies come from this project's own analytics service, and the mt5 line is the Railway CLI's stderr. Both still land verbatim in the public incident issue through `incident.mjs` `parseLog`.
**Fix:** Book a follow-up if the founder wants the title's promise to hold prober-wide. Per the repo rule this is not booked in TODOS.

### IN-05 (Info): `transportErrorTag`'s timeout pattern over-matches

**File:** `scripts/prod-prober/arms/cron-obs.mjs:578`
**Issue:** `/time(?:d)?[\s_-]?out/i` also matches inside unrelated text such as "runtime output". This only causes a mis-tag; nothing leaks, because only the tag prints.
**Fix:** Anchor it with word boundaries: `/\btime(?:d)?[\s_-]?out\b/i`.

### IN-06 (Info, unverified platform behaviour): two triggers on one concurrency group can cancel a pending run

**File:** `.github/workflows/prod-prober.yml:124-126`; runbook `docs/runbooks/prod-prober-dispatch-go-live.md:109-110`
**Issue:** The runbook says the two triggers "queue rather than overlap". GitHub documents that a group with `cancel-in-progress: false` keeps at most ONE pending run and cancels an older pending run when a newer one queues. Three runs inside one run's duration (a late `schedule:` burst plus the minute-5 dispatch) would cancel one, possibly the `trigger=pg_cron` one, and leave a `cancelled` run on main's HEAD. Not verified from this tree.
**Fix:** Reword the runbook sentence, or use a separate group per trigger if the SC-1 count moves to `trigger=pg_cron` only.

### IN-07 (Info): the rollback uses session-level `SET lock_timeout` inside its transaction

**File:** `supabase/migrations/down/20261207120000-rollback.sql:43`
**Issue:** `SET` (not `SET LOCAL`) leaves `lock_timeout = 3s` on the operator's session after `COMMIT`. This is harmless in a throwaway session and surprising in a long-lived SQL-editor tab.
**Fix:** `SET LOCAL lock_timeout = '3s';`, matching the forward migration.

---

_Reviewed: 2026-12-08T00:30:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
