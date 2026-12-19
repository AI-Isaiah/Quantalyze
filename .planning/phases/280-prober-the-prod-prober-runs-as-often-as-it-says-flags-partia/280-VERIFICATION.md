---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
verified: 2026-12-09T19:00:00Z
status: passed
score: 4/4 must-haves verified
verified_at_sha: ae44479b89bf1536916a7c90cb420932ed893c7f
drift_subjects:
  - scripts/prod-prober/arms/cron-obs.mjs
  - scripts/prod-prober/run.mjs
  - .github/workflows/prod-prober.yml
  - supabase/migrations/20261207120000_prod_prober_dispatch.sql
  - supabase/tests/test_prod_prober_dispatch.sql
  - src/__tests__/prod-prober-wiring.test.ts
  - src/__tests__/prod-prober-dispatch-wiring.test.ts
  - docs/runbooks/prod-prober-dispatch-go-live.md
behavior_unverified: 0
overrides_applied: 0
re_verification: false
human_verification:
  - test: "SC-1, delivery half (plan 06): after the ship merge, the migration applied to TEST then PROD, the founder stores the token, `prod_prober_dispatch` is scheduled, the manifest PR merges, and the first tick is delivered"
    expected: "apply-test and apply both success for the merge SHA; PROD marker query names PROD; `prod_prober_dispatch` exists (SECDEF, `search_path=public, pg_catalog`, 0 non-owner grants); `vault.secrets` count for `github_prober_dispatch_token` is exactly 1; F0 confirms `net` is not a Data API exposed schema; the minute-5 `net._http_response` row is 2xx with timed_out false; a `workflow_dispatch` run with conclusion success exists; the newest `public.cron_runs` `prod_prober` row has `metadata->>'trigger' = 'pg_cron'`"
    why_human: "Needs a merged PR, a founder-created fine-grained token, a PROD Vault write and a live `cron.schedule` write. None can exist before the ship merge."
  - test: "SC-1, measurement half (plan 07): at least 48 h after go-live, measure delivered cadence against the acceptance stated before measuring"
    expected: "Over a closed window of at least 48 h starting at the first dispatched contact, at least 90 % of clock hours carry a `trigger=pg_cron` `prod_prober` contact and no contact gap exceeds 2 h. Compare with the pre-fix baseline in 280-CONTEXT.md (12.9 % delivery, median gap 7.40 h, max 26.15 h, 10 gaps over 10 h 25 m in 2026-11-07..12-07). A miss is reported as a failure with every gap named; neither the window nor the bar moves after reading"
    why_human: "The window cannot start before go-live and cannot be compressed. Delivered cadence is runtime behavior on GitHub and PROD pg_cron that no repository check can see."
---

# Phase 280: PROBER Verification Report

**Phase Goal:** The prod-prober's delivered cadence matches what it declares, or the declaration changes to match. Its `cron-obs` arm stops counting a `partial` match-engine run with failures as healthy, and stops copying remote text into public issues.
**Verified:** 2026-12-09, HEAD `ae44479b8`, branch `phase-280-prober`
**Status:** passed (2026-12-19, founder ruling on SC-1; see "SC-1 founder ruling, 2026-12-19" below. It read gaps_found from 2026-12-18 to 2026-12-19, and human_needed before that.)
**Re-verification:** No, initial verification

Code and gates for all four success criteria are in place and were re-run here. SC-1's remaining half is a post-merge live operation (plans 06 and 07) and is reported as two human-verification items, not as a failure. SC-2, SC-3 and SC-4 are VERIFIED.

## Goal Achievement

### Observable Truths (ROADMAP Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | Delivered cadence is measured over a stated window and compared with hourly; either it then matches or the declaration changes; a gap above the threshold is detected and alerted (OPSA-01) | VERIFIED by founder exception (2026-12-19): measured 98.9 % coverage, max gap 6.7 s over 2 h during Supabase maintenance; was FAILED 2026-12-18, HUMAN NEEDED before | Pre-fix measurement is recorded in CONTEXT, and I corroborated it today with `gh run list --event schedule`: 1 to 5 scheduled runs a day from 2026-11-06 to 2026-12-09, hourly never delivered. The mechanism is built and tested: `public.prod_prober_dispatch()` (migration `20261207120000`), the `trigger` input and unattended exit-0 posture in `prod-prober.yml`, the binding test, the go-live runbook, and detection (the kept 10 h 25 m `c_contact_ceiling` watchdog, plus `prober-dispatch-silent`, armed only once the manifest lists the job). `cron-manifest.json` carries no `prod_prober_dispatch` row, so nothing is live. Delivery is not observable pre-merge. See human items 1 and 2. |
| SC-2 | No `cron-obs` defect line copies remote text into a public issue; a test fails if a remote body or error string reaches an issue line (OPSA-02) | VERIFIED | `cron-obs.mjs`: `cron-non-2xx` prints `${String(r.contentHead).length} body characters read, never printed` (`:772`); `cron-transport-error` prints `timed_out=` and `tag=${transportErrorTag(...)}` from the frozen closed set `timeout\|dns\|tls\|connection\|other` (`:623`, `:761`); the unrecognised status prints its length only (`:796`). `grep` finds no `${r.errorMsg` or `Body (first` interpolation. Marker-leak scenarios run through the printed table in the self-test, which `prod-prober-wiring.test.ts` runs through `selfTest()` in vitest, and `prod-prober.yml` runs as a CI step. I put the pre-plan-01 arm (`f9190bede`) into a scratch copy: the self-test went RED on four marker lines (non-2xx body, 502 with marker body, two transport `error_msg` markers, long status token); restoring the fixed arm went GREEN 142/142. |
| SC-3 | A `partial` run with `failed > 0` raises a named defect; neither the arm header nor `MATCH_BODY_HEALTHY` counts it healthy; a fixture is RED on today's arm (OPSA-05) | VERIFIED | `bodyFailed` (anchored extractor, mandatory `,` or `}` terminator) and `judgeCronObs` raise `cron-body-allocator-failed` for `failed > 0` and `cron-body-unreadable` for an unreadable count, on all four healthy statuses (ok, partial, disabled, no_allocators; WR-02 fix). The header and `MATCH_BODY_HEALTHY` doc now state the 2026-12-07 rule and the MATCH-ARM reversal; no "accepted limit" text survives. Fixtures `body-allocator-failed-partial/ok/disabled.json` exist and are registered in every roster. I put the pre-plan-02 arm (`54d8c793e`) into a scratch copy: RED with `body-allocator-failed-partial.json exits 1 (got 0)`, `partial with failed 2 raises exactly one cron-body-allocator-failed (got nothing)` and the `ok`, `disabled` and `no_allocators` siblings. `analytics-service/tests/test_match_router.py` pins `failed` as the fourth key at every `cron_recompute` return site. |
| SC-4 | PROOF-01: each gate goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup and goes GREEN; neuter, command, RED and GREEN lines recorded verbatim in the plan SUMMARY | VERIFIED | SUMMARY 01 (three neuters plus the pre-fix RED), 02 (pre-fix RED, two extractor neuters, two `match.py` key-swap neuters), 03 (runner output, arms D1 to D8 each RED under their own twin), 04 (RED-before-edit census assertions and one full lane run), 05 (three workflow neuters, the runbook neuter) each carry the neuter edit, the command, RED lines and GREEN lines, with `cmp` exit 0 on restore. FIX-A and FIX-2 carry the review-round neuters in the same form. I independently reproduced the SC-2 and SC-3 REDs from pre-fix arms (above) and the D1 to D8 twins (below). |

**Score:** 3/4 truths verified. SC-1 is the 4th: code half verified, delivery half routed to human verification. `behavior_unverified` is 0 because SC-1's open half is a live-system measurement, tracked as human items, not a symbol-present-but-untested truth.

### Review rounds

`280-REVIEW.md` raised WR-01 to WR-03 and was fixed by FIX-A and FIX-B. `280-REVIEW-2.md` raised CR-01 (HIGH, the self-test read the committed manifest and would have gone red the moment go-live Step 2 merged), WR-01 (threshold "fewer than 2" against CONTEXT's "no contact") and WR-02 (home path in FIX-A). `280-REVIEW-3.md` is clean (0 critical, 0 warning, 2 Info) after FIX-2. I confirmed the CR-01 pin and the self-test at HEAD (below). Open Info items are recorded in the review files only, as repo rule (a) requires.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `scripts/prod-prober/arms/cron-obs.mjs` | leak-free lines, `bodyFailed`, `transportErrorTag`, `judgeDispatchSilent` | VERIFIED | read in full for the touched ranges; every export wired into `run.mjs` rosters |
| `scripts/prod-prober/run.mjs` | contact INSERT with `trigger`, `contactTrigger`, rosters, 142 scenarios | VERIFIED | self-test 142/142 |
| `scripts/prod-prober/fixtures/cron-obs/*.json` | three allocator-failed fixtures, `dispatch-silent`, armed manifest | VERIFIED | present, in `git diff --name-only` for the phase |
| `supabase/migrations/20261207120000_prod_prober_dispatch.sql` | owner-only SECDEF, one-origin allow-list, no exception handler, catalogue-only verify, schedules nothing | VERIFIED | read in full; matches CONTEXT shape; rollback in `down/` |
| `supabase/tests/test_prod_prober_dispatch.sql` | eight twinned arms | VERIFIED | I re-ran the mutation runner on it: baseline exit 0, D1 to D8 `RED (identity ok)`, restore exit 0, `arms: 8/8/0`, `No defects in the narrowed scope`; `git status` stayed clean |
| `.github/workflows/prod-prober.yml` | `trigger` input, `TRIGGER` env only, posture `schedule` or `pg_cron`, `schedule:` kept | VERIFIED | lines `:115` (`- cron: "0 * * * *"`), `:129`, `:299`, `:403` |
| `src/__tests__/prod-prober-dispatch-wiring.test.ts` | function body to workflow, runbook to manifest | VERIFIED | in the 170 passing tests |
| `docs/runbooks/prod-prober-dispatch-go-live.md` | F0 `net` exposure pre-flight, founder steps, P0 to P5, Steps 1 and 2, SC-1 measurement, rotation, rollback | VERIFIED | section list confirmed; F0 carries the replaced ruling-3 residual `[280-PGNET-QUEUE-PUBLIC-READ]` |
| `supabase/schema/functions/prod_prober_dispatch.sql`, `scripts/mutation-floors.mjs` and other census files | counts moved | VERIFIED | per SUMMARY 04; the three test files that read them pass |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| migration body `inputs.trigger` / `inputs.mode` | workflow `workflow_dispatch.inputs` | binding test parses the comment-stripped migration | WIRED | `prod-prober-dispatch-wiring.test.ts` passes; neutered in SUMMARY 05 |
| workflow posture literal | function's `trigger` value | `[ "${TRIGGER:-}" = "pg_cron" ]` | WIRED | |
| contact row `metadata.trigger` | `prober-dispatch-silent` predicate | `contactTrigger(env)` and `DISPATCH_SQL` | WIRED | vitest binding ties the two; neutered in FIX-A |
| runbook `cron.schedule('prod_prober_dispatch', '5 * * * *', ...)` | committed manifest | wiring test, job name | WIRED conditionally | the manifest row is absent until go-live, so that test branch is dormant by design |
| `cron_recompute` return dicts | `bodyFailed` | key order pinned in pytest | WIRED | |

### Data-Flow Trace (Level 4)

Not applicable to rendered UI. The one data path with a real source is `DISPATCH_SQL` over `public.cron_runs`, whose rows are written by `recordProberContact` in the same run.mjs. Both are bound by the vitest binding, and the SC-1 measurement in the runbook reads the same rows.

### Behavioral Spot-Checks and Probe Execution

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Prober self-test | `node scripts/prod-prober/run.mjs --self-test` | `SELF-TEST PASSED: 142/142 scenarios`, exit 0 | PASS |
| Wiring, incident, dispatch-wiring vitests | `npx vitest run src/__tests__/prod-prober-wiring.test.ts src/__tests__/prod-prober-incident.test.ts src/__tests__/prod-prober-dispatch-wiring.test.ts` | 3 files passed, 170 tests passed | PASS |
| Dispatch gate arms D1 to D8 | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_prod_prober_dispatch.sql` | baseline 0, 8 of 8 `RED (identity ok)`, restore 0, `No defects in the narrowed scope` | PASS |
| SC-2 RED on pre-fix arm | self-test in a scratch copy of HEAD with `f9190bede`'s `cron-obs.mjs` | RED, four marker lines; fixed arm restored, `cmp` identical, GREEN 142/142 | PASS |
| SC-3 RED on pre-fix arm | same with `54d8c793e`'s `cron-obs.mjs` | RED, `partial`, `ok`, `disabled` and `no_allocators` sibling lines | PASS |
| Scheduled-run baseline today | `gh run list --workflow prod-prober.yml --event schedule` (read only) | 1 to 5 runs a day, never hourly | corroborates pre-fix baseline |

No probe script (`scripts/*/tests/probe-*.sh`) is declared by this phase. Not run: the full corpus mutation run (SUMMARY 04 records one, exit 0, `ARMS_FLOOR` 1180) and `npm run schema:functions:check`; CI is the arbiter.

### Requirements Coverage

| Requirement | Source Plans | Description | Status | Evidence |
|-------------|--------------|-------------|--------|----------|
| OPSA-01 | 03, 04, 05, 06, 07 | delivered cadence matches the declaration | NEEDS HUMAN | mechanism and detection verified; plans 06 and 07 post-merge |
| OPSA-02 | 01 | no remote text in public issue lines | SATISFIED | SC-2 |
| OPSA-05 | 02 | `partial` or `ok` with `failed > 0` raises a named defect | SATISFIED | SC-3 |

No orphaned requirements: REQUIREMENTS.md maps only OPSA-01, OPSA-02, OPSA-05 to Phase 280. Their rows still read Pending, which is the orchestrator's to move after OPSA-01 closes.

### Anti-Patterns Found

`grep` for `TBD|FIXME|XXX` over the phase's code, SQL, workflow, test and runbook files returned nothing. No stubs found.

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| `scripts/prod-prober/arms/cron-obs.mjs` | `:429` remedy | "three in a row do" understates that two missed dispatches can fire | Info (REVIEW-3 IN-01) | wording only |
| `scripts/prod-prober/run.mjs` | `:1315-1318` | comment false after go-live Step 2 | Info (REVIEW-3 IN-02) | comment only |

### Warnings for the ship and go-live (not gaps)

1. **`baseline-content-drift` step exits 1 by design** with one `SNAPSHOT_MISSING prod_prober_dispatch` finding until the post-apply baseline re-dump (SUMMARY 04). This is the SEEDHOLD precedent, covered by the founder's pre-authorized re-dump PR; it must not be answered with a `CONTENT_DRIFT_ALLOWLIST` row.
2. **Census constants must be re-read at ship.** `FILES_FLOOR` 104, `ARMS_FLOOR` 1180 and `COMPARED_FLOOR` 151 were measured on this branch; if another phase merges first, re-pick them from `origin/main` before the single CI run (SUMMARY 04 says origin/main was 2 commits ahead, none touching census inputs). The migration timestamp `20261207120000` is above the newest migration visible on the local `origin/main` ref (`20261206120000`), which can be stale.
3. **Outside OPSA-02's named kinds:** the `measure-fail` psql-stderr path (`seams.mjs`) can still carry redacted remote text into a public issue. Deferred in CONTEXT and recorded in SUMMARY 01; not a gap against SC-2 as written.
4. **Accepted residual `[280-PGNET-QUEUE-PUBLIC-READ]`** (ruling 3 as replaced 2026-12-08): no revoke migration; the founder's F0 pre-flight must be run before the token goes into Vault.
5. **Dead-token window.** After go-live, while `schedule:` still delivers, only `prober-dispatch-silent` (fires on no `trigger=pg_cron` contact in 3 h) flags a dead dispatch. It is armed by the manifest PR, not by the schedule write, so the runbook's same-session Step 2 matters.
6. **Ship records.** Per repo rules, the CHANGELOG entry and VERSION bump are written at ship, and any `TODOS.md` entry this phase closed is deleted in the same PR. OPSA-01 had no open TODOS entry, so there is nothing to delete for it. VERSION, package.json, CHANGELOG.md and TODOS.md are deliberately not in `drift_subjects`.

### Human Verification Required

#### 1. Go-live (plan 280-06)

**Test:** After the phase PR merges to main:
1. `gh run list --workflow supabase-migrate.yml --branch main` shows the merge SHA with `apply-test` and `apply` both `success`, in that order. If red, revert the merge; never edit the workflow.
2. Supabase MCP read path, one query per call, marker query first (`SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname = current_database();`, must name PROD): `public.prod_prober_dispatch()` is `prosecdef` true, `search_path=public, pg_catalog`, 0 non-owner grants, and the ledger row exists.
3. Founder: run runbook section F0 (confirm `net` is not a Data API exposed schema in the dashboard); create the fine-grained token (this repository only, Actions read and write, expiry recorded); store it in PROD Vault as `github_prober_dispatch_token`; reply "token stored, expires YYYY-MM-DD, go".
4. Agent: marker query, then `SELECT count(*) FROM vault.secrets WHERE name = 'github_prober_dispatch_token';` equals 1 (never `vault.decrypted_secrets`).
5. Runbook pre-flight P0 to P5 (main's workflow declares `trigger`, committed manifest agrees with live PROD, tree clean), then Step 1: marker query, `SELECT cron.schedule('prod_prober_dispatch', '5 * * * *', $$SELECT public.prod_prober_dispatch();$$);` after re-deriving the minute from the manifest.
6. Step 2, same session: re-capture the manifest, diff shows exactly one new row, open the manifest PR (with CHANGELOG and byte-equal 4-digit VERSION and package.json bump, nothing under `.planning`), coordinator merges on green.
7. First tick after minute 5: `net._http_response` is 2xx with `timed_out` false (401/403/404 means the token, 422 means main lacks the input, so unschedule at once per Rollback), a `workflow_dispatch` run exists with conclusion success, and the newest `public.cron_runs` `prod_prober` row has `metadata->>'trigger' = 'pg_cron'`. Record that time: it starts plan 07's window.

**Expected:** Every reading as stated; the expected transient `prober-dispatch-silent` before the first `pg_cron` contact completes clears once one exists.
**Why human:** merged PR, founder-held credential, live PROD writes, and live GitHub delivery.

#### 2. SC-1 measurement (plan 280-07)

**Test:** At least 48 h after the first dispatched contact, run the runbook's "Watching it, the SC-1 measurement" query (read only, marker first) over a closed whole-hour window `[start, end)`, and corroborate with `gh run list --workflow prod-prober.yml`.
**Expected:** `coverage_pct` at least 90 and `max_gap` at most 2 h, counting only `trigger = 'pg_cron'` contacts, compared with the baseline in `280-CONTEXT.md`. A miss is a reported failure naming every gap; the founder rules the next step, and an agent does not re-declare the cadence.
**Why human:** the window cannot be compressed and the result is live runtime behavior. Plan 07 writes no repository file; its evidence goes in its SUMMARY, and the phase stays `human_needed` until then.

### Gaps Summary

⛔ Superseded 2026-12-18 by "SC-1 measured, 2026-12-18" below: one gap is open. The 2026-12-09 text follows as lineage.

No gaps. SC-2, SC-3 and SC-4 are verified against the code and by independent re-runs of the self-test, the three vitest files, the dispatch gate's eight twins and pre-fix RED reproductions. SC-1's mechanism is built and tested, but its goal (delivered cadence matches the declaration) is only observable after go-live, so the phase stays `human_needed` until plans 06 and 07 are carried out.

### SC-1 measured, 2026-12-18 (plans 06 and 07)

Both human items have now been carried out. Item 1, the go-live, holds: see `280-06-SUMMARY.md`. The
function is SECDEF with `search_path=public, pg_catalog` and 0 non-owner grants. The ledger row is
present, and the Vault count is 1. Job 46 `prod_prober_dispatch` runs at `5 * * * *` and is active, and
the manifest carries it (#1532). The first `pg_cron` contact completed 2026-12-14 23:05:46Z. That tick's
own `net._http_response` row is past TTL, so substitute evidence is recorded in its place.

Item 2, the measurement, **fails** the bar stated before measuring: see `280-07-SUMMARY.md`. The runbook
query over `[2026-12-15 00:00Z, 2026-12-18 23:00Z)` returned `coverage_pct` 98.9 (it passes) and
`max_gap` `02:00:06.719221` (it fails, 6.7 s over 2 h). The one gap runs from 2026-12-15 13:05:35Z to
15:05:42Z. The 14:05Z dispatch tick succeeded and GitHub accepted it as run `49558399316`. That run then
failed at "Link Supabase" during Supabase's scheduled maintenance, so the prober wrote no contact. The
pre-fix baseline was 12.9 % delivery with a 26.15 h maximum gap.

**Gap (open, founder ruling):** SC-1's "delivered cadence matches the declaration" misses its own
2 h bar once, by 6.7 s, during a provider maintenance window. Under plan 07 the next step belongs to the
founder: accept it as a named exception, re-measure over a new window, or book the "Link Supabase"
maintenance fragility as a phase. The bar and the window are not moved, and the phase is not closed until
the founder rules.

### SC-1 founder ruling, 2026-12-19

Founder ruling 2026-12-19 (AskUserQuestion): "Accept as exception (Recommended)". The 2 h 00 m 06.7 s gap on 2026-12-15 from 13:05:35Z to 15:05:42Z is a named provider-maintenance exception. Supabase scheduled maintenance failed the 14:05Z run at "Link Supabase", and the dispatch itself fired. SC-1 closes on 98.9 % delivery. The bar is not changed: any later gap over 2 h is a miss. The gap above, "open, founder ruling", is closed by this ruling. The 2026-12-18 text is kept as lineage.

---

_Verified: 2026-12-09_
_Verifier: Claude (gsd-verifier)_
