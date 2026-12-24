---
gsd_state_version: "1.0"
milestone: v1.25
milestone_name: PORTFOLIO
status: executing
last_updated: "2026-12-22T15:28:00.093Z"
last_activity: 2026-12-24
progress:
  total_phases: 29
  completed_phases: 7
  total_plans: 137
  completed_plans: 131
  percent: 24
---

## ⭐ STATE lineage

Census-Methode, Clobber-Protokoll und historische Notizen stehen in
[`STATE-LINEAGE.md`](STATE-LINEAGE.md). ⛔ Nicht hierher zurückholen — jeder
STATE-Handler zerstört `#`-Zeilen, auch unterhalb des Frontmatters (gemessen 2026-09-17).

# Project State — Quantalyze

> ⚠️ **2026-07-16 recovery note (standing):** `ROADMAP.md`, `STATE.md`, `REQUIREMENTS.md` (gitignored local ledgers) were once deleted during a `git checkout` flake-test and reconstructed. Never `git checkout` between commits with live `.planning` ledgers — `git stash -u` / isolated worktree / `git show` instead. Also (v1.15 close lesson): never rewrite these ledgers with `head|sed` pipes — BSD sed truncation destroyed ROADMAP.md once.

## Project Reference

See: .planning/PROJECT.md (updated 2026-12-19)

**Current focus:** v1.25 PORTFOLIO — a book with several keys you can trust (roadmapped 2026-12-20): Phases 287–299 after the carried 155.2, 157, 228, 271, 276 and 286

**Core value:** Allocators act on Bridge recommendations and see whether those suggestions actually worked — and can model the impact of composition changes before they make them.

⛔ **v1.17 CLOSED 2026-08-14 as "MT5 — ingested, wizardable, surfaced" (Phases 147–154, 156).**
Its original title claimed *"usable end-to-end"*. Phase 155 (MT5-VERIFY — the live trading-day
parity run) was **REMOVED from scope and carried to v1.18**, taking MT5-06..10, MT5-15 and the
umbrella acceptance MT5-GOAL-01 with it. A bounded alternative — move 155 to TODOS and tick v1.17
complete — was offered and **declined**, precisely because it would leave every ledger reading
"usable end-to-end" while our numbers had never been compared to the broker's.
⚠️ **This paragraph was itself a v1.17-MILESTONE-AUDIT blocker (B1).** The amendment landed in
`ROADMAP.md` only; this file went on asserting the refused claim for several hours. If you are
amending scope, `git show --stat` the commit — one file is almost always wrong.

⭐ **PARKED milestone: v1.18 — MT5-VERIFY & founder confirmations (Phases 155, 157).** EVERY
phase in it is founder-gated. Blocked on (1) new MT5 investor passwords — the founder changed them
~2026-08-14, so stored credentials are stale and the three PROD keys will flip to `error`, which
is **EXPECTED, not a regression** — and (2) the founder at the MT5 terminal on a **trading day**.
Phases 143–146 became **v1.19, CLOSED 2026-08-20** (audit tech_debt, 9/9 requirements — see `.planning/milestones/v1.19-ROADMAP.md`). v1.18 waits on the founder; agent-deliverable work is **v1.20 Backlog Burndown (Phases 158–165)** — see ROADMAP.md § Current Milestone.

**Historical scope statement for v1.17, retained:**
Founder verbatim (2026-08-04, minutes after MT5-05 was discharged on PROD): *"The goal is that
MT5 works. And at the moment, maybe it ingests the data, but I cannot use it in the scenario,
and I can still not produce a factsheet."* Scope = **SCEN** (the series actually reaches the
engine — SCEN-01 is a silent money-path bug: `strategy_analytics.daily_returns` has NO
production writer, 0/27 real strategies vs 15/15 demo seeds; fix the READER via the existing
`resolveDailyReturnSeries`, difference the wealth-index `returns_series`, never backfill against
migration 087), **OWN/NAV** (owner factsheet without cache disclosure — adversarial anon-404
acceptance — plus "my strategies" nav, preview link, and the own-capital-vs-verifying-a-team
wizard question, money-path reviewed — THREE phases 148/149/150 since the 2026-08-04 revision: NAV-01 was sharpened to a RANKING at discovery parity and split out, OWN-03's money-path write isolated), **AUM** (direct AUM input; non-ccxt holdings-sync crash
fixed as a CLASS incl. latent sFOX; all-or-nothing book gate + cross-role contamination; honest
copy), **WIZ** (inline field errors, honest codes, absorbed transient failures, continuity,
token-less dedup, MT5 declarable + preselected), **STALE** (root cause NOT established —
investigate before fixing), **MT5-VERIFY** (live trading-day external-oracle verification,
MT5-10 UNCAPPED, `complete_with_warnings` explained; MT5-GOAL-01 umbrella acceptance gate).
⭐ Almost NONE of this is an MT5 defect — MT5 is the first venue through the whole path from a
cold start; a fix scoped to `exchange === 'mt5'` is the wrong fix for nearly all of it.
Research SKIPPED (every requirement already root-caused with PROD evidence + file:line).

Requirements: `.planning/REQUIREMENTS.md` (29 in-scope IDs — SCEN-01..05, AUM-01..05, NAV-01,
OWN-02..04, MT5-06..10, MT5-14, MT5-15, WIZFORM-01..04, WIZCONT-01..02, STALE-01 + MT5-GOAL-01
umbrella — 29/29 mapped to Phases 147–155, Traceability updated; OWN-01 excluded, already met).
Roadmap: `.planning/ROADMAP.md` (v1.17 section, Phases 147–155).

⏸️ **v1.16 Production Resilience & Reliability is PARKED at 68%** (13/19 phases, 119/127 plans)
— NOT shipped, NOT complete. Outstanding: 143 (dropped-enqueue sweep), 144 (WR-02 — carries the
LIVE TEST-DELETE/PROD-reset founder decision, same migration), 145 (csv-finalize,
reproduce-first), 146 (RATE). **Resume at Phase 143 after v1.17.** All 29 phase directories
preserved (`phases.clear` skipped by founder call). Phase 142.3's scope (MT5-06..10) and MT5-14
are re-homed into v1.17 (Phases 155 / 153); 142.3 will not run as a v1.16 phase.

## Scope Amendments (in force)

⚖️ **Phase 164.4 REDUNDER-BACKFILL — criterion 1 NARROWED, founder decision 2026-09-02.**
Original: "every arm in `supabase/tests/*.sql` carries a `RED-UNDER`". Amended: **every arm in the
44 `TEST FAILED (` idiom files**, with the **27 non-idiom files PRINTED BY NAME by the runner on
every run**. Measured basis: 1398 `RAISE EXCEPTION` sites across all 71 files (zero files have
none), of which only 890 use the idiom the runner keys on (`run.mjs:544`; identity defined once at
`run.mjs:947`); 27 files / 334 raises assert through their own message prefixes and are
structurally unreachable. Rejected alternatives, both measured: renaming the 27 into the idiom
(authoring, not mechanical — 321 raises carry only 139 distinct prefixes, so identities must be
INVENTED) and generalising the identity grammar to a per-file prefix (weakens primitives 3a/3b that
164.3.1 just closed, and buys no precision since prefixes are SHARED across arms).
**Arm unit = SECTION** (not per-raise, not per-identity): **252 sections / 262 twins over the 39
reachable files** (MEASURED at the phase end state 2026-09-04: `coverage: files 39/71`,
`arms: 262/262/0`, 0 waivers, exit 0); 100 sections in 4 lane-blocked files owed to
`[REDUNDER-PGCRON]`, plus a 5th file under `pending:` owed to Phase 164.4.1. ⛔ The `255 sections /
~265 twins over the 40 reachable files` this sentence carried until 2026-09-04 is SUPERSEDED by the
ARITHMETIC CORRECTION below — it predates plan 09's founder-decided deferral. Kept here as lineage,
not as a live claim. The identity unit would have been 516 and pushed CI past the 20-minute split threshold.
⚠️ Recorded in FOUR places on purpose — `ROADMAP.md` § Phase 164.4 (goal, SCOPE AMENDMENT block,
criterion 1, progress table), here, and `TODOS.md` `[REDUNDER-NONIDIOM]`. The v1.17 lesson is that
an amendment landing in ONE file leaves the refused claim alive in the others.
⚠️ Also measured: the reference file `test_strategy_shares_rls.sql` holds 103 identities in **35
sections with only 30 twins — 15 sections have no twin**, so the "1 file fully annotated" baseline
was never true. Closing those 15 is inside this phase, not a precondition of it.

⚖️ **SCOPE AMENDMENT #2 — ARITHMETIC CORRECTION, 2026-09-04 (Plan 164.4-11).** #2's count below
was 40 files / 255 sections reachable. MEASURED at the phase's end state it is **39 files / 252
sections / 262 twins** (`coverage: files 39/71`, `arms: 262/262/0`, `biting: 262`, 0 waivers, exit
0). No new decision: this is the arithmetic consequence of the founder decision already taken in
Plan 09. A FIFTH idiom file, `test_compute_jobs_error_kind_copy_parity.sql`, is equally
un-baselineable without pg_cron — its blocker is migration `20260826140000` in its APPLY LIST rather
than its own text, so `gateNeedsPgCron` cannot see it and the runner prints it under `pending:`
rather than `lane-blocked:` (TODOS `[REDUNDER-LANEBLOCKED-BLIND]`). It is owed to Phase 164.4.1
PGCRON-LANE with the other four. ⛔ The runner's `pending:` line names exactly ONE file at the end
of this phase and must not be read — or made — empty; the parser test pins it as a one-name SET.

⚖️ **SCOPE AMENDMENT #2** (founder 2026-09-03, Plan 164.4-03): of the 44 idiom files, 4 probe
`pg_extension` for pg_cron and the pg-lane has no pg_cron — 40 files / 255 sections are reachable
(⛔ SUPERSEDED by the ARITHMETIC CORRECTION above; this paragraph stays as the dated record);
the 4 (100 sections) are printed by the runner as `lane-blocked:` every run, probed against the lane
every run, and owed to `[REDUNDER-PGCRON]`. Criterion 1's standard is unchanged. Measured mechanism,
which CORRECTS the earlier all-files-RAISE record: `reconcile_dropped_enqueue_sweep.sql:268` (39
sections) and `retention_orphaned_running.sql:212` (25) RAISE EXCEPTION on the absent extension, so
their baseline can never be GREEN; `strategy_analytics_stuck_computing_reaper.sql:282/326/483` (29)
and `derive_allocator_keys_fanout.sql:159/169` (7) baseline GREEN but withhold whole Parts behind a
pg_cron-conditional `RAISE NOTICE`, so those arms are un-falsifiable on the lane. All four deferred
together under CONTEXT's no-half-annotated-file rule.
⚠️ Recorded in EIGHT places on purpose — `ROADMAP.md` (goal line, narrowing goal sentence,
section-unit paragraph, criterion 1, progress table row, and its own amendment block), here (this
paragraph and the arm-unit line above), and `TODOS.md` `[REDUNDER-PGCRON]`. Same v1.17 lesson: an
amendment landing in ONE file leaves the refused claim alive in the others.

## Deferred Verification

Phases whose code is complete but whose verification is gated on a human action. Autonomous
re-entry SKIPS these — resume each only through its recorded command, so the gate cannot be
silently absorbed by a later phase.

| Phase | Status | Blocked on | Resume with |
|-------|--------|-----------|-------------|
| ~~300~~ | ✅ **COMPLETE 2026-12-21, verification passed** (was: 🟡 SHIPPED v0.133.162.6, #1550, merge `da6c589d0`, verification human_needed) | ⭐ 2026-12-21: closed. Railway ran code containing the merge through the 2026-12-21 nightly; after the derive and compose id-17 reads trustworthy with no `out_of_window_flow`, the other five books match the pre-merge reading, and the Overview draws the curve, factsheet and risk section (`300-VERIFICATION.md` § Closing readings). Lineage: The Railway deploy of the merge, then the next nightly derive and compose read on PROD over the MCP: id-17-BYBIT-1's book composes trustworthy with no `out_of_window_flow`; the other five books keep their verdict, reasons and returns against the pre-merge baseline; the linked strategy's rows move by the same cause; the Overview leaves "rebuilding". Items H-2..H-4 in `300-VERIFICATION.md`. | `/gsd-verify-work 300` |
| ~~286~~ | ✅ **COMPLETE 2026-12-20, verification passed** (was: 🟡 SHIPPED v0.133.161.0, #1536, merge `78b05e4ba`, verification human_needed; carried into v1.25) | ⭐ 2026-12-20: closed. The 2026-12-20 daily recompute wrote trade metrics and both panel series for all 4 strategies with fills; the PROD re-measure and the signed-in factsheet look passed the same day (`286-VERIFICATION.md` § Closing readings). Lineage: ⭐ 2026-12-19: the founder paid Railway, and the analytics service serves `0d59ecebc` (v0.133.161.3) on `/health`, so Railway no longer blocks this phase. What remains: the next daily recompute, the PROD re-measure after it, and one signed-in factsheet look. (Until 2026-12-18 the blocker was the undeployed merge: analytics `/health` still on `6c1329242`, no deployment record after 2026-12-14 22:22Z.) Readings in `286-VERIFICATION.md` § Post-ship readings. | `/gsd-verify-work 286` |
| ~~160~~ | 🟡 **PARTIAL 2026-08-25 21:38Z — arm PROVEN, 1 of 3 surfaces smoked** | **PROD persist smoke (Part A) PASSED.** Founder connected a real OKX read-only key through `ApiKeyManager` at `/strategies/<id>/edit` on production. BOTH confirmations hold: `api_keys` census 32 → 33 with the new row's `attested_venue` EQUAL to its `exchange` (`okx`/`okx` — the 160-02/RANK-03 invariant), and prod request logs show `/api/keys/validate-and-encrypt`, so the write went through the persist arm and not the Phase-156 RPC path. ⚠️ The gate was not merely untested — the arm was DEAD: Vercel's `ANALYTICS_SERVICE_KEY` did not match Railway's `SERVICE_KEY`, so every guarded analytics route refused and key-connect was impossible in production (TODOS 0.05, resolved; detection gap 0.04 → Phase 164.1). Evidence in `160-UAT.md`. ⚠️ NOT 32/32: the prescribed test names THREE converted surfaces; only `ApiKeyManager` was smoked. `StrategyForm` is un-smoked (own fetch at `StrategyForm.tsx:161`) and `AllocatorExchangeManager` is un-smoked. ⚠️ CORRECTED 2026-08-26: an earlier note here said it is UNREACHABLE and that no page mounts it. That is FALSE — `profile/page.tsx` populates `exchanges` for allocators, `ProfileTabs` renders `ExchangesTabContent`, and that renders `AllocatorExchangeManager`. The whole branch is `isAllocator`-gated and the 160 QA ran on a MANAGER account, which is almost certainly why it looked unmounted. It is a live surface and 160 can be closed by smoking it with an ALLOCATOR login — it does NOT need mounting, and the component must NOT be deleted. The shared arm is proven, which retires the large risk; per-surface payload risk remains unmeasured. NO LONGER SKIPPED on autonomous re-entry. | `/gsd-verify-work 160` for the remaining surfaces |
| 252 | 🟡 **Probe PASSES, verification `human_needed`** — gap G252-PROBE-M3 closed. Gap plan 07 (v0.133.101.0, #1390) named the refusal; gap plan 08 (v0.133.107.0, #1400), on founder decision 2026-11-27 (partial reversal of D-09), accepts the measured exercise shape. PROD probe 2026-11-27 18:36Z: verdict pass, 3/3 members. | The MTM promotion plan (the 2026-11-25 ruling: switch the headline to market-price valuation once the measurement passes), plus the other `252-VERIFICATION.md` human items. | `/gsd-plan-phase 252 --gaps` (promotion) |
| 230 | 🟡 **SHIPPED v0.133.91.0 (#1358), verification `human_needed`**. Code verified 7/10. The cross-process MT5 terminal lease is deployed 2026-11-26, and migration `20261126140000` was applied to TEST and PROD in `supabase-migrate.yml` run 45807605366 | Items from `230-VERIFICATION.md`: (1) SC-2 / MT5D-02, seven consecutive clean nights, counted from the first 00:40Z derive after BOTH the backfill worker and the API service carry the lease (plan 09, runbook `docs/runbooks/mt5-terminal-lease.md` section 6); (2) plan 09's lane proof of the nightly query; (3) SC-3 / MT5D-03, the coordinator's read-only capture and the clock replay (plan 10, `docs/runbooks/mt5-clock-replay.md` section 10); (4) the post-deploy checks (a) to (d) of the lease runbook section 5. The CI readings at the PR head (run 45804955452) are recorded in the ship record of `230-VERIFICATION.md`; the items stay open for the verifier. | `/gsd-verify-work 230` |
| 225 | 🟡 **IN PROGRESS 19/21; plan 21 SHIPPED v0.133.95.0 (#1374), verification `human_needed`** | (1) plan 21 Task 3: one post-deploy MT5 poll cycle read showing the three poll reads refuse a terminal session on another broker server (`225-21-SUMMARY.md`); (2) ~~the founder's plan 18 post-deploy positive control~~ PASSED on PROD 2026-11-26 (`225-VERIFICATION.md`); only (1) remains, the poll-cycle read on 2026-11-27 | finish both reads, update `225-VERIFICATION.md`, then `/gsd-verify-work 225` |
| 228 | 🟡 **SHIPPED v0.133.98.0 (#1377), verification `human_needed`** — CONN-02 and CONN-04 verified in code | (1) a live MT5 reconnect with a changed investor password: the wizard says "updated" and the next sync signs in (the unchanged-password case was seen on PROD 2026-11-26; the changed, mistyped and master cases are open); (2) the connect-step wizard at 320px (`228-VERIFICATION.md`) | `/gsd-verify-work 228` |

Part B of that phase (the PROD `STALE_CLIENT` refusal) is ✅ CLOSED — measured on PROD 2026-08-23
after #705 deployed. See `160-VERIFICATION.md` § PROD smoke record.

## Needs Human

| Phase | State | Resume with |
|-------|-------|-------------|
| 161 | `needs_human` — **planning incomplete, 7 of 13 requirements** | resolve the model-quota blocker below, then `/gsd-plan-phase 161` (it will see `has_plans: true` — the six uncovered requirements must be planned explicitly) |

**Blocker (2026-08-24): the `gsd-planner` subagent terminated on a Fable 5 quota limit** after 288k
tokens / 33 tool uses. This is a resource limit, not a planning failure — the five plans it finished
are complete and well-formed.

Planned: WIZERR-01, -02, -03, -04, -11, -12, -13 (commit `40cc9383`).
**NOT planned — no plan file exists:** WIZERR-05, -06, -07, -08, -09, -10.

⛔ **Do NOT run `/gsd-execute-phase 161` against this state.** `has_plans` reads `true`, so execution
would silently deliver 7 of 13 requirements and seal the phase.

⚠️ The whole remaining pipeline is Fable-assigned under the 2026-08-18 model policy — `gsd-planner`,
`gsd-plan-checker`, AND `gsd-verifier` are all `fable`. Finishing Phase 161 therefore needs either
Fable quota to reset, or a founder decision to run those three roles on Opus for this phase. That is
a cost decision against a different quota, so it was not taken autonomously.

Completed and committed before the blocker: `161-UI-SPEC.md` (checker-approved 6/6, both curated-message
fences re-verified first-hand, `## UI Considerations` rebuilt from the state probe — 52 considerations,
zero unclassified) and `161-VALIDATION.md` (Nyquist strategy, 4 Wave-0 gaps, anti-vacuity clause).

## Deferred Items

Items acknowledged and deferred at milestone close, most recent first.

**v1.24 close, 2026-12-19.** Founder ruling, relayed by the coordinator: acknowledge and proceed, recording the six open phases (155.2, 157, 228, 271, 276, 286) and their requirements as carried into v1.25. The four rows below went through the `audit-open acknowledge` writer. ⚠️ The same 86 archived table-row deferred items listed under the v1.22 close below were refused again ("cannot anchor a safe write") and stay open in `audit-open`; the files were not rewritten. Known verification overrides: 4 newly acknowledged, 206 carried forward.

| Category | Item | Status | Deferred At | Milestone |
|----------|------|--------|-------------|-----------|
| verification_gaps | 155.2/155.2-VERIFICATION.md (carried into v1.25) | human_needed | 2026-12-19 | v1.24 |
| verification_gaps | 286/286-VERIFICATION.md (carried into v1.25) | human_needed | 2026-12-19 | v1.24 |
| deferred_items | v1.24/282/deferred-items.md: compute.conventions.test.ts fixtures B and C differ in the last float digit on the local arm64 host; load-sensitive 5 s timeouts pass alone | acknowledged | 2026-12-19 | v1.24 |
| deferred_items | v1.24/285.1/deferred-items.md: compute.conventions.test.ts fixtures B and C and four upstash-ratelimit pin assertions fail identically before plan 01 on the local host; one load flake | acknowledged | 2026-12-19 | v1.24 |

**v1.22 close, 2026-12-01.** Founder decision, verbatim: "Acknowledge, resolve 2 debug (Recommended)". "Acknowledge the archived history and the v1.23 carry-overs. Mark the debug sessions okx-headline-drop and deribit-implausible-returns resolved. Carry reset-password-no-session as a v1.23 check." Two debug sessions were marked resolved and are not listed. The 209 rows below went through the `audit-open acknowledge` writer. `reset-password-no-session` is carried as a v1.23 check: it awaits one signed-out password reset on PROD, after the fixes shipped in #1373 and #1375. On 2026-12-07, Phase 281 (LEFT-02) resolved the 141.1 teaser-prose item at its source and removed its row, so 208 rows remain below.

⚠️ **Not acknowledged: 86 deferred items.** They are table rows or table-shaped entries in archived `deferred-items.md` files. The CLI writer refuses them by design ("cannot anchor a safe write"), and the archived files were not rewritten to force it. They stay open in `audit-open`, grouped here by file:

| Archived file | Items |
|---|---|
| v0.15.0.0/06/deferred-items.md | 6 |
| v1.16/140.3/deferred-items.md | 15 |
| v1.16/140.5/deferred-items.md | 6 |
| v1.16/141.2/deferred-items.md | 8 |
| v1.17/153.1/deferred-items.md | 5 |
| v1.19/145/deferred-items.md | 5 |
| v1.19/146.2/deferred-items.md | 4 |
| v1.20/158/deferred-items.md | 10 |
| v1.20/164/deferred-items.md | 4 |
| v1.20/164.2/deferred-items.md | 1 |
| v1.20/164.5.4/deferred-items.md | 10 |
| v1.20/164.7/deferred-items.md | 1 |
| v1.20/164.8.1/deferred-items.md | 5 |
| v1.20/167/deferred-items.md | 6 |

| Category | Item | Status | Deferred At | Milestone |
|----------|------|--------|-------------|-----------|
| debug_sessions | reset-password-no-session | awaiting_human_verify | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/158/158-UAT1-PER-SPEC-EVIDENCE.md | unknown | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/159/159-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/161/161-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/161.1/161.1-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/164/164-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/164.1/164.1-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/164.4.2/164.4.2-UAT.md | testing | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/164.5.3/164.5.3-UAT.md | testing | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/164.6.6.3.1/164.6.6.3.1-UAT.md | testing | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/167.1.2/167.1.2-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/169.2/169.2-UAT.md | testing | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/170/170-UAT.md | unknown | 2026-12-01 | v1.22 |
| uat_gaps | v1.20/190/190-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.19/146.2/146.2-UAT.md | unknown | 2026-12-01 | v1.22 |
| uat_gaps | v1.17/147/147-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.17/148/148-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.17/150/150-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.17/151/151-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.17/152/152-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.17/153.4/153.4-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.16/142.1/142.1-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.16/142.2/142.2-HUMAN-UAT.md | passed | 2026-12-01 | v1.22 |
| uat_gaps | v1.4/52/52-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.3/47/47-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.3/48/48-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.2.2/43/43-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.2.1/37/37-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.2.1/38/38-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.2/31/31-HUMAN-UAT.md | passed | 2026-12-01 | v1.22 |
| uat_gaps | v1.2/32/32-HUMAN-UAT.md | passed | 2026-12-01 | v1.22 |
| uat_gaps | v1.2/33/33-HUMAN-UAT.md | passed | 2026-12-01 | v1.22 |
| uat_gaps | v1.1.0/21/21-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.1.0/25/25-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| uat_gaps | v1.0.0/16/16-HUMAN-UAT.md | partial | 2026-12-01 | v1.22 |
| verification_gaps | active/155.2/155.2-VERIFICATION.md | gaps_found | 2026-12-01 | v1.22 |
| verification_gaps | active/228/228-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | active/230/230-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/147/147-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/148/148-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/149/149-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/150/150-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/151/151-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/152/152-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/153/153-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/153.1/153.1-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/153.2/153.2-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/153.3/153.3-VERIFICATION.md | gaps_found | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/153.4/153.4-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/153.6/153.6-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/153.7/153.7-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.17/154/154-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.16/140/140-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.16/140.1/140.1-VERIFICATION.md | gaps_found | 2026-12-01 | v1.22 |
| verification_gaps | v1.16/140.1.1/140.1.1-VERIFICATION.md | gaps_found | 2026-12-01 | v1.22 |
| verification_gaps | v1.16/140.3/140.3-VERIFICATION.md | gaps_found | 2026-12-01 | v1.22 |
| verification_gaps | v1.16/140.4/140.4-VERIFICATION.md | gaps_found | 2026-12-01 | v1.22 |
| verification_gaps | v1.16/142/142-VERIFICATION.md | gaps_found | 2026-12-01 | v1.22 |
| verification_gaps | v1.16/142.1/142.1-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.15/134/134-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.15/139/139-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.13/125/125-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.13/126/126-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.13/127/127-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.12/118/118-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.12/119/119-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.12/120/120-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.11/109/109-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.11/110/110-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.11/117/117-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.10/103/103-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.8/76/76-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.8/77/77-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.7/72/72-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.4/49/49-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.4/51/51-VERIFICATION.md | gaps_found | 2026-12-01 | v1.22 |
| verification_gaps | v1.4/52/52-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.4/53/53-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.4/54/54-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.3/44/44-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.3/45/45-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.3/46/46-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.3/47/47-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.3/48/48-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.2.2/43/43-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.2.1/37/37-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.2.1/38/38-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.1.0/23/23-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.1.0/24/24-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.1.0/25/25-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.0.0/16/16-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.0.0/18/18-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.0.0/19/19-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v1.0.0/20/20-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v0.17.0.0/12/12-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v0.17.0.0/14a/14a-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v0.17.0.0/14b/14b-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| verification_gaps | v0.16.0.0/11/11-VERIFICATION.md | human_needed | 2026-12-01 | v1.22 |
| context_questions | v1.20/161.1/161.1-CONTEXT.md | 7 questions | 2026-12-01 | v1.22 |
| context_questions | v1.20/183/183-CONTEXT.md | 3 questions | 2026-12-01 | v1.22 |
| context_questions | v1.20/184/184-CONTEXT.md | 5 questions | 2026-12-01 | v1.22 |
| context_questions | v1.20/185/185-CONTEXT.md | 5 questions | 2026-12-01 | v1.22 |
| context_questions | v1.16/141.2/141.2-CONTEXT.md | 5 questions | 2026-12-01 | v1.22 |
| deferred_items | active/236/deferred-items.md: 236-01 - src/lib/factsheet/compute.conventions.test.ts fixtures B ("a series with zero-return days") and C ("… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | active/262/deferred-items.md: Deferred items (Phase 262) - src/lib/factsheet/compute.conventions.test.ts , "compute() with no conventions a… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.21/194/deferred-items.md: Found by 194-02 (2026-11-07) - src/lib/factsheet/compute.conventions.test.ts , "fixture B" and "fixture C" (D… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.21/194/deferred-items.md: Found by 194-21 (2026-11-07) - src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.tsx… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.21/194/deferred-items.md: Found by 194-06 (2026-11-07) - src/app/factsheet/[id]/v2/MetricsColumn.arithmetic-windows.test.tsx (2 tests: … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.21/194/deferred-items.md: Found by 194-08 (2026-11-07) - OG share card ( src/app/api/og/factsheet/[id]/route.tsx , census row B3, assig… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.21/197/deferred-items.md: 197-06 (logged 2026-11-08) - src/lib/factsheet/compute.conventions.test.ts , fixtures B and C ("compute() wit… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/158/deferred-items.md: Why it was NOT fixed in 158-04 1. Out of scope. Plan 158-04 owns OPS-11 — the MultiKeyConnectStep flake. The … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/161/deferred-items.md: D-161-05-A — no manager-facing surface can release an ORPHANED api_key Found during: 161-05 Task 1, while che… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/162/deferred-items.md: D2 — Two SQL writers put operator jargon in portfolio_analytics.computation_error Both are pre-existing, neit… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.1.1.1/deferred-items.md: 2. verify-plan-anchors.test.ts — two failures against "the real tree" - --pending prints its scan counts and … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.2/deferred-items.md: From plan 03 (criterion 9), 2026-09-06 - src/app/factsheet-share/[token]/page.tsx:252 makes the time promise … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.2/deferred-items.md: From plan 06 (2026-09-06) - .planning/WINDOWS.md row 37 is out of sync with its fenced JSON. gsd_run windows … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.3/deferred-items.md: From plan 02 (VAC-04 / VAC-08 drift gates) - actionlint SC2001 in .github/workflows/migration-drift-check.yml… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.4/deferred-items.md: 2026-09-04 (plan 164.4-11) — a full-suite-only vitest timeout in drift-check-scripts.test.ts MEASURED, twice,… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.5.1/deferred-items.md: Full-suite npx vitest run is NOT green at HEAD — 4 pre-existing, unrelated failures The plan's own verificati… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.5.2.1/deferred-items.md: [164.5.2.1-02-KEPT-ROW-COMPUTED-AT] PRE-MERGE DECISION (found by plan 02, 2026-10-03) Status: RESOLVED 2026-1… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.5.4/deferred-items.md: [164.5.4-SESSIONMONITOR-ORDER-FLAKE] — order-dependent failure in test_mt5_session_monitor.py - Found during:… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.5.4/deferred-items.md: D-164.5.4-02-2 — two PRE-EXISTING time-dependent flakes, observed both green and red at the same HEAD Both we… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.5.4/deferred-items.md: [164.5.4-ANCHOR-PENDING-SUMMARY] plan 06 @-references SUMMARYs that do not exist yet Found during: plan 03, t… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.6.3/deferred-items.md: 1. [164.6.3-MW02-DOCSONLY-BLIND] — BLOCKING for wave 2 Severity: high. It is this phase's own named failure m… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.6.3/deferred-items.md: 2. [WINDOWS-LEDGER-COUNT-DRIFT] — the defect register refuses every append What. gsd-tools windows append fai… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.6.3/deferred-items.md: 3. Vercel-plugin deployments-cicd hook recommendation — REFUSED, not deferred The editor hook recommended, on… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.6.3/deferred-items.md: 5. Vercel-plugin bootstrap / next-upgrade hook injection — REFUSED, not deferred Recorded during plan 03 (wav… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.6.4/deferred-items.md: [164.6.4-WINDOWS-LEDGER-TABLE-JSON-DISAGREE] — the broken-windows ledger REFUSES every append Found during: p… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.6.6.2/deferred-items.md: From plan 05 (2026-10-07) - src/lib/factsheet/compute.conventions.test.ts , "compute() with no conventions ar… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.6.6.2.2/deferred-items.md: src/lib/factsheet/compute.conventions.test.ts: two FROZEN inline snapshots differ in the last digit of skew -… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.8/deferred-items.md: 1. .planning/WINDOWS.md frontmatter counts disagree with its own entries — PRE-EXISTING gsd-tools windows app… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.8/deferred-items.md: 4. The broken-windows ledger STILL refuses every write (re-confirmed 2026-09-08 by 164.8-03) node gsd-tools.c… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.8/deferred-items.md: 6. restore-test-from-baseline.sh:1090 — the extension guard fires on a GAIN and reports it as a LOSS Found by… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.8.1/deferred-items.md: 1. Shared TEST's cron can POST to the PRODUCTION analytics service — PRE-EXISTING system_settings.analytics_s… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.8.4/deferred-items.md: 1. supabase-migrate.yml 's two ci.yml/test-restore-copied blocks were never re-synced after Plan 02's redacti… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.9/deferred-items.md: 1. src/__tests__/lint-sql-gates.test.ts — four execution-oracle legs time out locally - What: Four legs under… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.9/deferred-items.md: 2. src/__tests__/gdpr-export-coverage-hook.test.ts — fails at import inside a git worktree - What: The suite … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.9.2/deferred-items.md: Plan 04, 2026-09-25 - ci.yml sql-gate-lint , step "Assert the data-dependence scan PRINTED its corpus census"… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.9.6/deferred-items.md: From plan 04 (found 2026-10-03, out of plan 04's scope) - npx tsc --noEmit reports TS2769 at src/__tests__/mu… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/164.9.6/deferred-items.md: From plan 05 (found 2026-10-03, out of plan 05's scope) - src/lib/factsheet/compute.conventions.test.ts fixtu… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/166.1/deferred-items.md: From plan 166.1-01 (2026-09-26) Two full-suite ( pytest -q -n auto ) failures, one per run, in files this pla… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/166.1/deferred-items.md: From plan 166.1-01b (2026-09-26) Full-suite run 1 on the plan's final tree had 2 failures, both in files this… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/166.4.1/deferred-items.md: AlertsList timestamp has no fixed time zone (hydration mismatch) - Where: src/components/portfolio/AlertsList… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/167/deferred-items.md: 2. test_mt5_session_monitor.py::test_CRITERION_3_... flakes under -n auto --dist loadgroup Found: plan 05, Ta… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/167.1.2/deferred-items.md: The two Python writers still read the pre-D-18 "working holder" rule (found by plan 11, 2026-09-29) status: c… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/167.1.2/deferred-items.md: /compare per-holding analytics have no owning phase (D-13, decided by plan 11 on 2026-09-29) status: open Wha… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/167.1.2/deferred-items.md: Nine src/__tests__ census tests in four files fail on the C2 branch, and they predate plan 11 (measured 2026-… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/167.1.2.1.1/deferred-items.md: Plan 01 - src/lib/factsheet/compute.conventions.test.ts (2 inline snapshots, "fixture B: a series with zero-r… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/167.1.2.1.2/deferred-items.md: Plan 01 (found 2026-10-20) - src/lib/factsheet/compute.conventions.test.ts , fixtures B and C ("byte-identica… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/167.2/deferred-items.md: Found during the round-2 review fix (2026-09-24) - An RLS-filtered membership read lets a Delete cascade a ke… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/167.2/deferred-items.md: Found during 167.2-07 (2026-09-24) - The discovery-detail fallback still says "still computing". src/app/(das… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/167.2/deferred-items.md: Found during 167.2-06 (2026-09-24) - The locked KCS23-COMPOSITE line can be false on an owner with keys outsi… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/169.3/deferred-items.md: 2026-09-30, found while executing 169.3-03 - src/__tests__/verify-plan-anchors.test.ts : 2 cases fail on the … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/170/deferred-items.md: 1. assertNoReflow prints offender= unknown for every document-level overflow on a dashboard page - File: e2e/… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/170/deferred-items.md: 2. Unattributed document overflow on the composed scenario, every viewport - Rows: composed scenario — N-FOOT… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.20/170.1.3/deferred-items.md: Phase 170.1.3 deferred items (out of scope, found by plan 07) - src/lib/factsheet/compute.conventions.test.ts… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.17/151/deferred-items.md: DEF-151-05-B — ✅ RESOLVED at phase close (code-review fix pass, 2026-08-07) Closed by: commit 9e9694e1 — fix(… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.17/153.1/deferred-items.md: DEF-153.1-05-A — METADATA_DESCRIPTION_REQUIRED derives recoverable: true Found during: 153.1-05 Task 3, while… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.17/153.2/deferred-items.md: D-153.2-D — KNOWN_CODELESS_FINALIZE_REJECTIONS is at 3 , not 0: three arms still need NEW copy members Found:… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.17/153.6/deferred-items.md: DEF-153.6-02-A — AllocationsTabs.scenario-state-preservation.test.tsx fails locally Found during: plan 153.6-… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.16/140.1.1/deferred-items.md: D-1 — test_process_key_auth_order.py::test_unset_internal_token_rejects_empty_bearer_with_500 fails under an … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.16/140.3/deferred-items.md: DEF-16-2 — two acceptance criteria in 140.3-16-PLAN.md were unsatisfiable or stale as written Recorded becaus… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.16/140.4/deferred-items.md: DEF-140.4-A — four test files 5 s-timeout-flake under Node 22 on a loaded machine Found by: plan 140.4-02 , d… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.16/140.5/deferred-items.md: 140.5-03, by EXECUTION — reverting all four of its production files to base reproduced the failure identicall… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.16/140.5/deferred-items.md: 140.5-04, STRUCTURALLY — all 22 files it touched were proven comment-only by passing base and worktree throug… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.16/140.5/deferred-items.md: The failing SET VARIES BETWEEN RUNS , which damage does not do. ⭐ wall time is the cheap discriminator (140.5… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.16/140.5/deferred-items.md: DEF-140.5-B — three suites go red under MACHINE LOAD, on an otherwise-green tree Found by: 140.5-03, while tr… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.16/141.1/deferred-items.md: DEF-141.1-09-A — two runbooks exist on disk but are absent from the index Found during: 141.1-09 Task 1, whil… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.16/141.2/deferred-items.md: DEF-141.2-03-A — stale route coordinates in a skipped test's comment src/__tests__/audit-coverage.test.ts:962… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.16/142.2/deferred-items.md: DEF-142.2-07-A — Vercel tooling recommends Workflow DevKit on both wizard connect routes Discovered: 2026-08-… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.12/119/deferred-items.md: ⏭️ [orchestrator red team, 2026-07-18] Composition-seam findings deferred to Phase 120/122 A connected 'sfox'… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.12/119/deferred-items.md: [119-02 executor, 2026-07-18] Pre-existing ingestion Source-Literal test failures (from 119-01) Discovered du… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.12/120/deferred-items.md: Blockers on the SFOX-06 founder live ground-truth run (real-account evidence) - F3 — sFOX charge / credit tra… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.12/120/deferred-items.md: Architectural — overlaps Phase 123 (FLIPRETRY) - F5 — the transactions crawl deterministically times out for … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.12/120/deferred-items.md: Not blocking (accepted) - F4/api_verified stamp is provenance, not a validation claim. api_verified at proces… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.11/110.1/deferred-items.md: Pre-existing test failures in AllocatorExchangeManager.test.tsx (5) Discovered during 110.1-01 Task 2. These … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.10/101/deferred-items.md: Pre-existing test failure (NOT caused by 101-01, NOT fixed) - Test: tests/test_audit.py::TestAuditTaxonomySyn… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.10/101/deferred-items.md: Known-limitation (Fable ASSESS-3, MEDIUM-LOW) — same-anchor MTM race mislabels a transient as a coverage reas… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.10/104/deferred-items.md: 1. Pre-existing Python/TS audit-taxonomy drift (unrelated to Phase 104) - Found during: 104-02 Task 2 full-su… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.8/77/deferred-items.md: 77-02 out-of-scope discoveries (do NOT fix here) - analytics-service/services/exchange.py:1806 F401 services.… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.8/77/deferred-items.md: 77-03 out-of-scope discoveries (do NOT fix here) Pre-existing mypy --strict errors surfaced by the local venv… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.4/52/deferred-items.md: src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx is a FROZEN ISLAND (in the 52-01 FROZEN_I… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.4/52/deferred-items.md: 16 further orphan files carry raw px and are not in any 52-plan's files_modified (52-03 owns compare/, 52-04 … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.4/52/deferred-items.md: Orphan files with raw text-[Npx] (NOT migrated by 52-02; 65 sites) - widgets/performance/EquityChart.tsx — FR… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.4/52/deferred-items.md: Allocations orphan files (18 — still at warn , NOT migrated by 52-02) - widgets/performance/EquityChart.tsx —… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.4/52/deferred-items.md: Factsheet v2 orphan files (7 — still at warn , NOT migrated by 52-06) - TimeSeriesChart.tsx — chart-internal … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.4/52/deferred-items.md: 52 code-review dispositions (2026-06-29) REVIEW.md found 3 CRITICAL + 4 WARNING + 1 INFO. Dispositions: Fixed… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.4/54/deferred-items.md: 54-02a — pre-existing no-raw-font-px warning in a test assertion string - Found during: Plan 54-02a (strategy… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.3/48/deferred-items.md: TS2322 in src/components/charts/TouchTooltip.test.tsx:90 (pre-existing, from 48-01) - Discovered during: 48-0… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.3/48/deferred-items.md: 48-03 execution (2026-06-28) — re-confirmation - The TS2322 in TouchTooltip.test.tsx:90 above was re-confirme… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.2.2/42/deferred-items.md: Frozen-spine guards (phases 29–32) red against the v1.2.1 baseline — PRE-EXISTING, NOT caused by 42-03 Failin… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.2.1/34/deferred-items.md: 34-01 (Explicit unified annualization) - Local pandera not installed — analytics-service/tests/test_mt5_golde… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.2.1/36/deferred-items.md: Addressed in code (no separate deferral) - M2 / L2 (avgRho includes weight-0 keys) — documented inline at the… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.2.1/38/deferred-items.md: Deferred Items — Phase 38 Out-of-scope discoveries logged during execution (NOT fixed; pre-existing or unrela… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.1.0/21/deferred-items.md: DI-21-01 — AllocationsTabs.test.tsx not updated when 21-01 surfaced the Scenario tab — ✅ RESOLVED - Resolved:… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.1.0/21/deferred-items.md: Note — foreign WIP stash on main (not this agent's) - git stash list shows stash@{0}: On main: FOREIGN-WIP-on… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.1.0/22/deferred-items.md: DI-22-01 — Extract a shared EmptyStateCard primitive (code-review WR-03) - What: SampleFloorEmptyState reuses… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.1.0/22/deferred-items.md: DI-22-02 — Single-source LITERAL-BAN for the 60-day floor (code-review WR-01 residual) - What: The CONTRACT_G… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.1.0/22/deferred-items.md: DI-22-03 — Body-builder routing duplication (code-review IN-01) - What: belowFloorBody / noUsableSampleBody /… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.1.0/23/deferred-items.md: [23-05 Task 3] AllocationsTabs.tsx:33 pre-existing unused import trackUsageEventClient (eslint warning, prese… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.1.0/23/deferred-items.md: [observation] A foreign WIP git stash stash@{0} ("FOREIGN-WIP-on-main-not-mine") is present and NOT owned by … | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.1.0/23/deferred-items.md: DI-23-01 — readonly version-ahead draft substitutes live book (fix at next SCENARIO_SCHEMA_VERSION bump) Stat… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.0.0/17/deferred-items.md: A11y gap: text-text-muted (#64748B) on bg-negative/5 in ErrorEnvelope — RESOLVED in /ship 2026-05-03 Resoluti… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v1.0.0/20/deferred-items.md: Pre-existing test failures in analytics-service/tests/test_main_worker.py Discovered during the Task 3 full-s… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v0.17.0.0/12/deferred-items.md: test_drain_100_jobs (test_worker_load.py) - Discovered: 2026-04-28 during Plan 12-04 execution - File: analyt… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v0.17.0.0/12/deferred-items.md: Pre-existing TS test fixture drift (Plan 12-02 TradeMetrics expansion) - Discovered: 2026-04-28 during Plan 1… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v0.17.0.0/14b/deferred-items.md: 1. MonthlyReturnsBar.tsx — legacy #059669 positive bar fill - File: src/components/charts/MonthlyReturnsBar.t… | acknowledged | 2026-12-01 | v1.22 |
| deferred_items | v0.14.0.0/02/deferred-items.md: Deferred — pre-existing lint warnings outside Plan 02-02 scope Discovered during Plan 02-02 Task 2 npm run li… | acknowledged | 2026-12-01 | v1.22 |

## Current Position

Phase: 313 FACTSHEETLOOK complete (shipped #1652 and five more PRs, verification passed 2026-12-23 at f1ea13523); 300 OUTOFWINDOW complete (shipped #1550, verification passed 2026-12-21 on the PROD readings after the deploy and the nightly compose); 290 FXRATES complete (verification passed 2026-12-21 after the first scheduled PROD run); 297 DOLLARREAD complete (all three PRs shipped, verification passed, security secured); 288 BOOKDESIGN complete (design only, verification passed); 287 BOOKBASELINE complete (records only, verification passed); 286 WRITERS complete (carried, verification passed 2026-12-20); 301 UTAMARK shipped (#1558, verification human_needed until the deploy and the first stored Bybit mark); 289 BOOKAUM shipped (backend #1555, UI #1564 v0.133.162.148), SC-4 re-measured on the stored data 2026-12-24, verification human_needed until the founder look; 271 BALCHG discussed, waiting on the founder's small BTC funding→trading transfer on the OKX account (planned later this week), with the verdict read 8 nightly runs after it; 293 BOOKPERF plans 01–09 shipped (#1565, #1618 v0.133.162.150), the scenario by capital waits on #1604 and the new-account fix on the founder, verification human_needed; 291 FXCONVERT PR-A shipped (#1571, v0.133.162.25, plans 01–06), PR-B #1576 (plans 07–12) open and HELD until 155.2 passes and PR-UI is on main, PR-UI (plans 13–14) waits on #1564, verification gaps_found 2/4, its six founder assumptions confirmed 2026-12-23 and the Bybit missing-fixing rule still open; 294 KEYREMOVAL PR-1 (#1563), PR-2 (#1569) and the draft-sweep follow-up (#1573) shipped, PR-3 (plans 13–15) built, not opened, waiting for the founder's wording answers, verification gaps_found 4/7 and not re-verified; 304 SENTRYALERTS shipped (#1574, v0.133.162.28), its PROD delivery test accepted by Sentry with the inbox arrival unconfirmed and the ops drill not run, verification gaps_found 5/6 (`304-SFH-01`, a migration in its own PR); 302 NOCAPDAY's backend half is on main (#1585 with #1662, v0.133.162.124), its other four PRs (#1591, #1607, #1613, #1614) are built and held until the MT5 freeze ends, verification human_needed; 155.2 LIVEPARITY plan 11 done and the founder's three Gate B rulings recorded (2026-12-22), plan 12 waits on a fresh capture after the first nightly run since the MT5 login of 2026-12-22; 302 NOCAPDAY and 303 ERASEBOOK booked 2026-12-21, not started; v1.25 PORTFOLIO not complete: new phases 289, 291–296, 298, 299 and 301–304, and the carried phases 155.2, 157, 228, 271 and 276, are open
Plan: —
Status: Executing
Last activity: 2026-12-24 — 289 BOOKAUM UI (#1564) and 293 BOOKPERF plans 04–09 (#1618) are live and recorded, both still open for the founder look. 155.2 plan 14 and the phase verification recorded (`gaps_found`, 3/6): the parity pass holds, the page figures and founder questions are open. Before that, records of Phases 305 ACCESSLOCK and 315 APPPAGES joined, both still open. Before that, records of 302, 309, 311 and 313 joined. Phase 313 FACTSHEETLOOK recorded as complete (verification passed 2026-12-23; #1637, #1649, #1652, #1653, #1655, #1656). Phases 302, 309 and 311 recorded and still open. Before that, 155.2 plans 12 and 13 recorded: the three MT5 accounts pass the parity verdict on the 2026-12-23 capture, and plan 14 waits on the founder. Before that, 2026-12-23: the founder's 155.2 Gate B rulings and his 291 confirmation recorded. Before that, 2026-12-22: records for 291 FXCONVERT, 294 KEYREMOVAL and 304 SENTRYALERTS landed; shipped the same day: #1571 (291 PR-A), #1573 and #1569 (294), #1574 (304), and outside a phase #1570 (the nightly BTC close refresh tries OKX before CoinGecko), #1572 and #1575 (factsheet PDF fixes, and an open drawdown reads "Unrecovered")
Progress: [██░░░░░░░░] 24%

This section holds exactly one of each field above, because the gsd-tools STATE handlers edit the first match of each label. The position log that stood here until 2026-10-15, with its RETAINED blocks and close-out history, is in [`STATE-LINEAGE.md`](STATE-LINEAGE.md) under "2026-10-15". `scripts/check-planning-hygiene.ts` fails on a second `Phase:` line here.

## Current Focus

**Next: v1.25 PORTFOLIO's first phases (`/gsd-autonomous --only N`).** v1.25 was roadmapped on 2026-12-20 and approved by the founder the same day: 33 new requirements map to Phases 287–299 (ROADMAP § Current Milestone: v1.25 PORTFOLIO). At approval the founder ruled that a strategy is one connected key or one CSV-dailies strategy (P-17), which added CSV-01 and 299 CSVBOOK. 287 BOOKBASELINE, 288 BOOKDESIGN, 290 FXRATES and 297 DOLLARREAD depend on nothing and can start at once; 289 BOOKAUM, 292 KEYHOLDINGS and 294 KEYREMOVAL follow the baseline and the design; 299 CSVBOOK follows 288, 289 and 293; 298 BOOKUAT, a founder wait, comes last. Rules for every phase: PROOF-01, the V-3 migration lane (294 and 297 carry migrations, each shipped as its own PR), the V-4 TODOS closure, P-2 for the founder's keys, and the 155.2 freeze for any change that moves an MT5 figure.

**⛔ SUPERSEDED 2026-12-20 (v1.25 roadmapped); the paragraph below is lineage.** **Next: `/gsd-new-milestone` (v1.25).** v1.24 TIGHTEN closed 2026-12-19 (audit `tech_debt`, 44/44 requirements, 18/18 phases); archive in `.planning/milestones/v1.24-*`. v1.25 already holds the six phases carried, unchanged, by founder ruling on 2026-12-19: 155.2 LIVEPARITY, 157 FOUNDER-CONFIRM, 228 KEYANSWERS, 271 BALCHG, 276 MT5SERVERLEARN and 286 WRITERS (ROADMAP § Next milestone). They carry MT5-07..10, MT5-15, MT5-GOAL-01, FCONF-01..04, CONN-02, CONN-04, VROB-05 and VDATA-03 with V-1..V-4 and D-A..D-E; their text is in `milestones/v1.24-REQUIREMENTS.md` under "Carried to the next milestone". The founder session of Monday 2026-12-21, the OKX BTC transfer for 271 and the 286 re-measure after the next daily recompute stay scheduled. ⛔ MT5 stays unadvertised until 155.2 passes.

**⛔ SUPERSEDED 2026-12-01: v1.22 closed; v1.23 HARDEN is current, and its phases run in parallel (ROADMAP Progress (HARDEN)). The paragraph below is lineage.** **Next: Phase 226 MT5SOAK, wave 0 (`/gsd-autonomous --only 226`), with the read-only Deribit diagnosis beside it as a `/gsd-debug` session.** v1.22 TRUTH — data you can trust was roadmapped on 2026-11-23: 21 phases, 81/81 requirements mapped. Goal: every number, label and alert we show is correct, or it fails loudly. Order (founder F-1): data integrity first, 227 JOBLEDGER → 225 ONEACCOUNTONCE → 228 KEYANSWERS → 229 MT5DERIVE2 → 230 MT5NIGHTLY → 231 BYBITREADS ‖ 232 OKXTRADES ‖ 223 FLOWKINDS → 233 DERIBITTRUTH → 234 NOCAPITAL ‖ 235 HOLDINGSTRUTH → 236 FIGUREMATH. User-facing next: 237 FACTSHEETHONEST → 238 NEVERCOMPUTED ‖ 239 SURFACECACHE ‖ 240 CONNECTTRUTH ‖ 222 ALERTTRUTH. 241 DEMOCREDS is the founder's security exception. 155.2 and 157 run outside the order. Number-moving phases (225, 229, 234, 236, and 230 or 233 if their fix moves MT5 numbers) merge before 155.2 plan 12's recapture or after plan 14, never in between. No composite work (F-2). The order, seam owners and milestone-wide rules are in ROADMAP's v1.22 section. By founder ruling F-10 ("Yes, split into two milestones") the security, alerting and tooling work, Phases 221 and 224 included, is a later milestone and not tracked here. ⭐ 2026-11-25: 155.2 and 157 moved to v1.23 HARDEN as well (founder ruling in chat: "We will Move 157 and 155.2 into the next milestone"). The freeze rule above still binds v1.22's number-moving phases until 155.2 plan 12's recapture actually runs. ⭐ 2026-11-27: 228 KEYANSWERS and 230 MT5NIGHTLY moved to v1.23 HARDEN as well (founder ruling in chat: "let's then move 228 & 230 to the next milestone and after 252 close the current one and start the next one"). v1.22 now holds 21 phases, 20 with verification `passed`; 252 DERIBITOPTIONS is the one still open. Closing v1.22 and starting v1.23 waits on 252.

v1.18 MT5-VERIFY & founder confirmations closed 2026-11-23 (audit `passed`, 5/5 requirements, 16/16 phases); archive in `.planning/milestones/v1.18-*`. v1.22 holds the carried Phases 155.2, 157, 222, 223 and 225 (moved by founder rulings 2026-11-23; 221 and 224 moved on by F-10) and carries MT5-07..10, MT5-15, MT5-GOAL-01 and FCONF-01..04 with D-A..D-E; their text is in `milestones/v1.18-REQUIREMENTS.md` under "Carried to the next milestone". ⛔ MT5 stays unadvertised until 155.2 passes. v1.21 closed 2026-11-13; archive in `.planning/milestones/v1.21-*`. The v1.17 sequencing below is lineage.

**Next: `/gsd:plan-phase 147`.** v1.17 phase order 147 → 148 → 149 → 150 → 151 → 152 → 153 → 154 → 155.
Load-bearing sequencing (real dependencies, do not reorder):

- **SCEN-01 (147) FIRST** — silent money-path bug AND it blocks meaningful verification of every
  other scenario surface; the READER is wrong (reuse `resolveDailyReturnSeries`, difference the
  wealth index, never backfill against migration 087).

- **OWN-02 (148) before NAV-01 (149) / OWN-04 (same phase) / SCEN-03 (152)** — they link to a
  factsheet that today 404s. 148/149/150 split 2026-08-04: 149 = NAV-01 as a RANKING at discovery
  parity (reuse the existing ranking component/query — the visibility predicate is the only
  difference); 150 = OWN-03 wizard question (first OWN write — money-path review isolated).
  ⛔ Adversarial acceptance: after an owner views their draft, anon must still 404 (the route is
  public and `unstable_cache`d).

- **AUM (151) after SCEN-01** — its zeros-on-screen symptom is entangled with SCEN-01's; fix the
  non-ccxt holdings-sync CLASS (sFOX latent, close before its go-live flip), not the MT5 instance.

- **MT5-06..10 (155) LAST** — live funded account, real trading day, stable surface; human- and
  calendar-gated; MT5-10 UNCAPPED by founder decision; ⛔ no MT5-07 tolerance number exists —
  founder call at discuss-phase. MT5-GOAL-01 (umbrella) closes there.

- ⏸️ **v1.16 PARKED at 68%** — resume at Phase 143 after v1.17; Phase 144 carries the live WR-02
  TEST-DELETE/PROD-reset founder decision. 142.3's scope re-homed to 155; MT5-14 to 153.

## Performance Metrics

| Phase | Plan | Duration | Tasks | Files | Completed |
|-------|------|----------|-------|-------|-----------|
| 140.1 | 01 | ~38 min | 2 | 2 created | 2026-07-26 |
| 140.1 | 02 | ~71 min | 3 | 1 created, 2 modified | 2026-07-26 |
| 140.1 | 03 | ~55 min | 3 | 3 created, 3 modified | 2026-07-26 |
| 140.1 | 04 | ~50 min | 3 | 9 modified | 2026-07-26 |
| 140.1 | 05 | ~48 min | 2 | 1 created, 2 modified | 2026-07-26 |
| 140.1 | 06 | ~22 min | 3 | 1 created, 6 modified | 2026-07-26 |
| 140.1 | 07 | ~55 min | 2 | 2 created, 14 modified | 2026-07-26 |
| 140.1 | 08 | ~70 min | 3 | 3 created, 3 modified | 2026-07-26 |
| 140.1.1 | 01 | ~35 min | 3 | 4 created, 2 modified | 2026-07-26 |
| Phase 140.1.1 P02 | 40m | 3 tasks | 4 files |
| 140.1.1 | 03 | ~35 min | 2 | 3 created, 1 modified | 2026-07-26 |
| 140.1.1 | 04 | ~40 min | 3 | 2 created, 6 modified | 2026-07-26 |
| Phase 140.1.1 P05 | ~25 min | 3 tasks | 3 files |
| 140.1.1 | 06 | ~45 min | 3 | 5 modified | 2026-07-26 |
| 140.1.1 | 07 | ~70 min | 3 | 1 created, 2 modified | 2026-07-26 |
| Phase 140.2 P01 | 44 min | 4 tasks | 5 files |
| Phase 140.2 P02 | 35 min | 3 tasks | 9 files |
| Phase 140.2 P05 | 47 min | 3 tasks | 14 files |
| Phase 140.2 P09 | 33 min | 3 tasks | 17 files |
| Phase 140.2 P10 | 23 min | 2 tasks | 6 files |
| Phase 140.2 P11 | 25 min | 3 tasks | 7 files |
| Phase 140.3 PG4 | 28 min | 2 tasks | 4 files |
| Phase 140.3 PG5 | 18 min | 2 tasks | 4 files |
| Phase 140.3 PG6 | ~15 min | 2 tasks | 4 files |
| Phase 140.3 PG7 | ~12 min | 2 tasks | 1 file |
| Phase 140.3 PG8 | ~15 min | 2 tasks | 5 files |
| Phase 140.3 PG9 | ~18 min | 2 tasks | 2 files |
| Phase 153.3 P01 | 75m | 3 tasks | 8 files |
| Phase 153.3 P02 | ~65m | 2 tasks | 6 files |
| Phase 153.3 P03 | 75 min | 3 tasks | 8 files |
| Phase 153.3 P04 | ~70 min | 2 tasks | 5 files |
| Phase 153.3 P05 | 85 min | 3 tasks | 5 files |
| Phase 153.3 P06 | ~70 min | 3 tasks | 10 files |
| Phase 153.1 P01 | ~35 min | 3 tasks | 2 modified files |
| Phase 153.1 P02 | 25m | 3 tasks | 3 files |
| Phase 153.1 P03 | ~55m | 3 tasks | 2 files |
| Phase 153.1 P04 | 80m | 3 tasks | 2 files |
| Phase 153.1 P05 | 55m | 3 tasks | 4 files |
| Phase 153.1 P06 | 75min | 2 tasks | 3 files |
| Phase 153.2 P01 | 27 | 2 tasks | 2 files |
| Phase 153.2 P03 | 6min | 2 tasks | 2 files |
| Phase 153.2 P02 | 20min | 2 tasks | 2 files |
| Phase 153.2 P04 | ~55 min | 3 tasks | 8 modified files |
| Phase 153.2 P05 | ~75 min | 5 tasks | 9 files |
| Phase 153.4 P01 | 21min | 3 tasks | 8 files |
| Phase 153.4 P02 | 30min | 4 tasks | 6 files |
| Phase 153.4 P03 | 19min | 2 tasks | 6 files |
| Phase 153.4 P04 | 25min | 2 tasks | 4 files |
| Phase 153.4 P05 | 35min | 2 tasks | 4 files |
| Phase 156 P02 | ~24 min | 2 tasks | 2 modified files |
| Phase 153.7 P01 | ~22 min | 3 tasks | 1 modified file |
| Phase 143 P01 | 22min | 2 tasks | 2 files |
**Per-Plan Metrics:**

| Plan | Duration | Tasks | Files |
|------|----------|-------|-------|
| Phase 143 P02 | ~95 min | 3 tasks | 3 created files |
| Phase 143 P03 | 26min | 3 tasks | 3 files |
| Phase 145 P03 | 24m | 3 tasks | 6 files |
| Phase 145 P04 | 56m | 3 tasks | 34 files |
| Phase 145 P05 | 25m | 2 tasks | 5 files |
| Phase 146-rate P01 | 11m | 3 tasks | 6 files |
| Phase 146 P03 | ~25m | 2 tasks | 4 files |
| Phase 161 P01 | 24min | 2 tasks | 3 files |
| Phase 161 P02 | 41min | 2 tasks | 9 files |
| Phase 161 P03 | 50m | 3 tasks | 10 files |
| Phase 161 P04 | ~55 min | 2 tasks | 3 files |
| Phase 161-wizerr-honest-error-surfaces P05 | 75m | 3 tasks | 8 files |
| Phase 161 P06 | 75m | 3 tasks | 13 files |
| Phase 161 P07 | 85 min | 3 tasks | 8 files |
| Phase 161 P08 | 35m | 3 tasks | 11 files |
| Phase 161 P10 | 2h40m | 3 tasks | 15 files |
| Phase 161 P09 | 1h20m | 3 tasks | 6 files |
| Phase 161.1 P02 | 96min | 3 tasks | 5 files |
| Phase 161.1 P05 | 82min | 1 tasks | 1 files |
| Phase 161.1 P03 | 71min | 2 tasks | 2 files |
| Phase 162 P01 | ~35m | 2 tasks | 1 files |
| Phase 162 P03 | 35m | 3 tasks | 5 files |
| Phase 162 P04 | 25m | 2 tasks | 4 files |
| Phase 162 P09 | 25m | 2 tasks | 2 files |
| Phase 162 P02 | 2h40m | 3 tasks | 11 files |
| Phase 163 P01 | 50min | 2 tasks | 6 files |
| Phase 163 P03 | 50m | 3 tasks | 98 files |
| Phase 163 P04 | 33min | 3 tasks | 16 files |
| Phase 163 P08 | 35min | 2 tasks | 4 files |
| Phase 164 P07 | 12min | 2 tasks | 2 files |
| Phase 164 P05 | 32min | 3 tasks | 13 files |
| Phase 164 P03 | 21min | 2 tasks | 6 files |
| Phase 164.3.1 P09 | 12 min | 2 tasks | 2 files |
| Phase 164.3.1 P10 | 22 min | 3 tasks | 3 files |
| Phase 164.3.1 P11 | 8h 31m | 3 tasks | 8 files |
| Phase 164.3.1 P12 | 26 min | 3 tasks | 3 files |
| Phase 164.3.1 P13 | 16 min | 3 tasks | 2 files |
| Phase 164.4 P00 | 19 min | 3 tasks | 4 files |
| Phase 164.4 P01 | 34 min | 3 tasks | 9 files |
| Phase 164.4 P02 | 46 min | 3 tasks | 10 files |
| Phase 164.4 P03 | 35 min | 3 tasks | 13 files |
| Phase 164.4 P04 | 84 min | 3 tasks | 12 files |
| Phase 164.4 P05 | 85 min | 3 tasks | 17 files |
| Phase 164.4 P06 | 58 min | 3 tasks | 15 files |
| Phase 164.4 P07 | 63 min | 3 tasks | 15 files |
| Phase 164.4 P08 | ~75m | 3 tasks | 8 files |
| Phase 164.4 P09 | resumed session | 3 tasks | 9 files |
| Phase 164.4 P10 | ~3h | 3 tasks | 9 files |
| Phase 164.4 P11 | ~3h | 3 tasks | 23 files |
| Phase 164.4.1 P02 | 68 min | 3 tasks | 7 files |
| Phase 164.4.1 P03 | 92 min | 3 tasks | 4 files |
| Phase 164.4.1 P04 | 118 min | 3 tasks | 7 files |
| Phase 164.4.1 P05 | 175 min | 3 tasks | 6 files |
| Phase 164.4.1 P06 | 35m | 2 tasks | 9 files |
| Phase 164.1 P01 | 30 min | 2 tasks | 9 files |
| Phase 164.1 P02 | 25 min | 2 tasks | 10 files |
| Phase 164.1 P03 | 22 min | 2 tasks | 24 files |
| Phase 164.1 P04 | 24 min | 2 tasks | 9 files |
| Phase 164.1 P05 | 17 min | 2 tasks | 2 files |
| Phase 164.2.1 P01 | 35m | 3 tasks | 4 files |
| Phase 164.2.1 P02 | 20m | 2 tasks | 4 files |
| Phase 164.8 P01 | 22min | 2 tasks | 6 files |
| Phase 164.8 P02 | (executor died before reporting) | 3 tasks | 1 file |
| Phase 164.8 P03 | 33min | 3 tasks | 2 files |
| Phase 164.6.3 P01 | 55min | 2 tasks | 6 files |
| Phase 164.6.3 P04 | 35min | 3 tasks | 0 files (evidence only) |
| Phase 164.8.3 P01 | 14 min | 2 tasks | 4 files |
| Phase 164.8.3 P02 | 12 min | 2 tasks | 2 files |
| Phase 164.8.3 P03 | 22 min | 2 tasks | 3 files |
| Phase 164.8.3 P04 | 9 min | 3 tasks | 2 files |
| Phase 164.6.2 P01 | 41 min | 2 tasks | 2 files |
| Phase 164.6.2 P02 | 52 min | 3 tasks | 4 files |
| Phase 164.6.4 P01 | ~50 min | 2 tasks | 4 files |
| Phase 164.6.4 P02 | ~2h10m | 2 tasks | 6 files |
| Phase 164.6.4 P03 | ~1h40m | 2 tasks | 2 files |
| Phase 164.6.4 P04 | ~28 min | 2 tasks | 3 files |
| Phase 164.6.4 P05 | ~35 min | 2 tasks | 2 files |
| Phase 164.5.1 P02 | 55min | 3 tasks | 5 files |
| Phase 164.5.1 P03 | ~35min | 2 tasks | 2 files |
| Phase 164.5.1 P04 | ~40min | 2 tasks | 2 files |
| Phase 164.5.1 P05 | ~25min | 2 tasks | 2 files |
| Phase 164.5.1 P07 | ~50min | 2 tasks | 3 files |
| Phase 164.5.1 P08 | ~35min | 3 tasks | 4 files |
| Phase 164.1.1 P01 | 87 min | 3 tasks | 4 created, 8 modified |
| Phase 164.1.1 P04 | ~55 min | 2 tasks | 3 modified |
| Phase 164.1.1 P05 | ~50 min | 3 tasks | 1 created, 2 modified |
| Phase 164.1.1.1 P01 | ~50 min | 3 tasks | 1 created, 3 modified |
| Phase 164.5.1.4 P01 | ~41 min | 2 tasks | 1 created |
| Phase 164.5.1.3 P01 | ~20 min | 3 tasks | 3 modified |
| Phase 164.6 P01 | ~11 min | 3 tasks | 2 created, 4 modified |
| Phase 164.6 P02 | ~11 min | 3 tasks | 2 created, 4 modified |
| Phase 164.6 P03 | ~20 min | 3 tasks | 1 created, 5 modified |
| Phase 164.6 P04 | ~26 min | 2 tasks | 6 modified |
| Phase 164.6 P05 | ~9 min | 2 tasks | 2 modified |
| Phase 164.6.5 P08 | ~40 min | 2 tasks | 11 modified |
| Phase 166.1 P09 | ~20 min | 3 tasks | 5 modified |
| Phase 164.9.3 P01 | 20 min | 2 tasks | 1 files |
| Phase 164.9.3 P02 | 15 min | 2 tasks | 1 files |
| Phase 164.9.3 P03 | 6 min | 2 tasks | 1 files |
| Phase 164.9.3 P04 | 25 min | 2 tasks | 4 files |
| Phase 164.9.3 P05 | 57 min | 2 tasks | 5 files |
| Phase 164.9.3 P06 | 7 min | 2 tasks | 5 files |
| Phase 170 P02 | 8 min | 3 tasks | 4 files |
| Phase 170 P03 | 5 min | 3 tasks | 7 files |
| Phase 170 P04 | 5 min | 2 tasks | 4 files |
| Phase 170 P05 | 12 min | 2 tasks | 6 files |
| Phase 170 P06 | 18 min | 2 tasks | 8 files |
| Phase 170 P07 | 12 min | 3 tasks | 8 files |
| Phase 170 P08 | 9 min | 2 tasks | 4 files |
| Phase 170 P09 | 18 min | 3 tasks | 6 files |
| Phase 170 P10 | 13 min | 2 tasks | 9 files |
| Phase 202 P01 | 70 min | 3 tasks | 5 files |
| Phase 202 P02 | 15 min | 3 tasks | 7 files |
| Phase 202 P03 | 25 min | 2 tasks | 1 files |
| Phase 202 P06 | 7 min | 3 tasks | 1 files |
| Phase 202 P05 | 25 min | 2 tasks | 1 files |
| Phase 202 P07 | 25min | 3 tasks | 2 files |
| Phase 202 P08 | 15 min | 3 tasks | 1 files |
| Phase 194 P01 | 1 session | 2 tasks | 4 files |
| Phase 194 P02 | 1 session | 3 tasks | 13 files |
| Phase 194 P03 | 1 session | 3 tasks | 9 files |
| Phase 194 P13 | 1 session | 3 tasks | 9 files |
| Phase 155 P01 | 52 min | 2 tasks | 9 files |
| Phase 155 P02 | 25 min | 2 tasks | 7 files |
| Phase 155 P03 | 25 min | 3 tasks | 12 files |
| Phase 155 P05 | 35 min | 2 tasks | 9 files |
| Phase 155 P09 | 45 min | 2 tasks | 1 files |
| Phase 155 P04 | 20 min | 2 tasks | 1 files |
| Phase 155 P06 | 8 min | 2 tasks | 2 files |
| Phase 155 P08 | 25 min | 2 tasks | 6 files |
| Phase 155 P07 | 35 min | 3 tasks | 6 files |
| Phase 155 P10 | 5 min | 2 tasks | 1 files |
| Phase 155 P11 | 12 min | 2 tasks | 3 files |
| Phase 207 P01 | 10min | 4 tasks | 18 files |
| Phase 209 P01 | 25min | 2 tasks | 4 files |
| Phase 209 P02 | 30min | 2 tasks | 2 files |
| Phase 209 P03 | 20min | 2 tasks | 2 files |
| Phase 209 P04 | 25min | 2 tasks | 3 files |
| Phase 209 P05 | 15min | 2 tasks | 3 files |
| Phase 226 P01 | 75 min | 3 tasks | 2 files |
| Phase 226 P02 | 60 min | 3 tasks | 2 files |
| Phase 226 P03 | 18 min | 3 tasks | 2 files |
| Phase 226 P04 | 34 min | 3 tasks | 2 files |
| Phase 226 P05 | 20 min | 3 tasks | 2 files |

## Accumulated Context

### Phase 170 decisions (plan 02)

- Contract-first geometry spec stays RED at HEAD; assertions are not weakened to pass today.
- N-STRAT name and tag update goes through getAdmin() via setSeededStrategyNameAndTags.
- N-MATCH has no match-batch seed; the V960 positive control is the header action bar.

### Phase 170 decisions (plan 03)

- Active-tab scroll stays horizontal-only through computeTabStripScroll; scrollIntoView with block nearest is not reintroduced.
- Pressed Tweaks tint is aria-pressed:bg-accent/10, the nearest existing accent utility. No new colour.

### Phase 170 decisions (plan 04)

- Empty state prints once in the change-count chip; the summary slot renders only when hasDiffs.
- Summary items wrap between items: each value-label pair is whitespace-nowrap and the joiner sits outside that span.
- ResponsiveTable keeps its default hint; list wording is a later copy question.

### Phase 170 decisions (plan 05)

- NowrapWords root is a display:contents div, not a span, so the word spans are the only spans and the name stays in the link's inline flow.
- Literal space text nodes stay between those spans; dropping them makes noteOf() miss every multi-word name.
- ShareableLink size defaults to md. Only /strategies passes sm. The discovery detail page is not edited.

### Phase 170 decisions (plan 06)

- Below md, readOnly is forceReadOnly or not isMd. JSX still keys off forceReadOnly so desktop does not flash hidden; CSS hidden md:* hides the write controls.
- Button omits its base inline-flex when the caller passes a bare hidden class. Tailwind v4 emits inline-flex after hidden, so the base class would keep the control visible.
- A display name with no email reads "by {name} · Computed {recency}". Unknown is only when both name and email are absent.

### Phase 170 decisions (plan 07)

- The session read stays in the async child. The layout function stays synchronous. JSX is outside the try, because the error-boundaries lint rejects JSX built in try/catch. A failed read still renders Sign in / Sign up.
- DEFAULT_AUTHENTICATED_ROUTE has one definition. Other copies of the same path were left in place.
- The one-item note renders when one item resolved, including a single holding. The sentence is the Copywriting Contract literal.

### Phase 170 decisions (plan 08)

- The inset focus ring is on the underline trigger only. The segmented arm keeps the HEAD class strings.
- The active underline tab is scrolled with computeTabStripScroll from offsetLeft, offsetWidth, scrollLeft and clientWidth. The element scroll-into-view API is not used.
- A disconnected key row has Reconnect, not Disconnect. That row's action group wraps the buttons it actually renders.

### Phase 170 decisions (plan 09)

- KpiPanel variant defaults to cards. Only the scenario composer passes panel.
- Panel hairlines are right and top borders, cleared on the last column and the first row with container nth-child, so two columns and four columns do not double the outer edge.
- The eyebrow is "Scenario blend" in every state. No comparison wording was added.
- composer-blend-detail stays closed. The composer axe spec opens it before the card checks.
- SC1-LAYERS stays open. Plan 170-12 also declares it, and REQUIREMENTS.md has no checkbox for it.

### Phase 170 decisions (plan 10)

- The table wrapper carries isolate. The sticky th z-20 and z-30 classes were not changed.
- The filter bar is top-12 md:top-0 so it sits under the 48 px mobile top bar. The drawer header's bare top-0 was left alone.
- Strategy names use NowrapWords from plan 170-05. The tag row is flex flex-wrap gap-1 and each tag badge is whitespace-nowrap.
- The four grey chip sites use text-text-secondary on bg-track. globals.css was not edited.
- SC2-NOSCROLL stays open. Plans 170-11 and 170-13 also declare it. (k), (l) and CHIP have no later plan and no REQUIREMENTS.md checkbox.

### Roadmap Evolution
- Phase 311 added (2026-12-23, /gsd-phase add, founder instruction on the 2026-12-22 role walk): ROLEWALK, what each role sees is true and every link leads somewhere; no dependency
- Phase 313 added (2026-12-23, /gsd-phase add, number fixed by the coordinator beside 312, 314 and 315): FACTSHEETLOOK, the factsheet is readable and beautiful on phone, tablet, laptop and paper; no dependency
- Phase 304 added (2026-12-22, /gsd-phase add, founder rulings 2026-12-14 "I will not use resend" / "Sentry is the channel (Recommended)" and 2026-12-22 "sentry"): SENTRYALERTS, founder alerts go through Sentry only and the founder-alert email path is removed; no dependency
- Phase 305 added (2026-12-23, /gsd-phase add, from the access review of 2026-12-23): ACCESSLOCK, direct database access is limited to what each user needs. Three PRs, database-only PR-1 first.
- Phase 302 added (2026-12-21, /gsd-phase add, founder ruling q2-backend on 289 plan 13): NOCAPDAY, the compose writes the exit day on a `nonpositive` `key_omissions` entry so 289's Not in AUM list prints 288's no-capital line; depends on 289
- Phase 303 added (2026-12-21, /gsd-phase add, founder ruling "Keep, book a follow-up (Recommended)" on 294 D-02-2): ERASEBOOK, `sanitize_user` also erases the subject's derived allocator book curve; migration-bearing; depends on 294
- Phase 300 added (2026-12-20, /gsd-phase add, founder "Book both in v1.25 (Recommended)" on Phase 287's two unowned causes): OUTOFWINDOW, the `out_of_window_flow` cause of the screen book's untrustworthy verdict, traced and fixed
- Phase 301 added (2026-12-20, /gsd-phase add, same ruling): UTAMARK, the Bybit `uta_wallet_mismatch` mark refusal (`stale_mark_carry` since 2026-11-30), traced and fixed
- Phase 264 added (2026-12-01, /gsd-phase add, coordinator-confirmed): KEYBASE, the Feb..Jun 2026 key-mode base on two of the founder's OKX keys (about 1.95x the strategy rows), found by 263 OKXREACHEDGES's PROD read; second item 2026-12-01: the multi-venue book that does not move with its OKX key's rows; moved into v1.23 HARDEN by hand; the founder decides when it starts
- Phase 265 added (2026-12-01, /gsd-phase add, founder "Book one v1.23 phase (Recommended)" at the v1.22 close): CARRIEDMEDIUMS, owning the six carried MEDIUMs [225-MT5-SERVER-MISMATCH-TRANSIENT-COPY], [225-VENUE-SERVER-NORMALISED-CHECK], [225-SWAP-LOCKSET-PIN], [251-FLAG-WRITE-FAILURE-LOG], [253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS] and [252-SINGLEKEY-OPTIONS-CASH]; placed in v1.23 HARDEN; not started
- Phase 266 added (2026-12-06, /gsd-phase add, founder "Narrow the cap (Recommended)"): KEYAHEADCAP, the Phase 214 no-advance weekly cap releases when a strategy's key has a key-mode day newer than the strategy's last return date (fan-out migration + key-derive epilogue helper); from debug session mt5-strategy-series-stale; placed in v1.23 HARDEN
- Phase 286 added (2026-12-09, /gsd-phase add, founder "Ship panels + book writers (Recommended)" on the 283 scope): WRITERS, the analytics service writes `trade_metrics` and the exposure and turnover series again, so the panels 283 revives carry live figures; PROD on 2026-12-09 held 0 of 42 `trade_metrics` rows and 3 stale exposure/turnover series; placed in v1.24 TIGHTEN; not started
- v1.22 TRUTH closed and archived (2026-12-01, /gsd-complete-milestone v1.22); v1.23 HARDEN made current without /gsd-new-milestone, by coordinator instruction
- Phase 262 added (2026-11-28, /gsd-phase add, founder "Urgent phase now (Recommended)"): OKXREACHGUARD, from the `okx-headline-drop` debug session; moved into v1.23 HARDEN by hand
- Phase 263 added (2026-11-28, /gsd-phase add): OKXREACHEDGES, the four limits 262 routed (per-key rows by founder answer "Route to follow-up (Recommended)", the stitched OKX member, the sparse first mark, mark refusals on Deribit/sFOX/MT5); moved into v1.23 HARDEN by hand
- Phase 261 added (2026-11-27, /gsd-phase add, founder "Book a follow-up phase (Recommended)"): UNITSWITCHEDGES, from Phase 256 OKXUNITSWITCH review round 3 (R3-02, R3-04, R3-05, R3-07, SF3-01); moved into v1.23 HARDEN by hand

- Phase 171 added (2026-10-27, /gsd-phase add, founder "You can use add"): READCEILING, from TRADEPAGES plan 06 (a6 read ceiling)
- Phase 172 added (2026-10-27, /gsd-phase add, founder "You can use add"): OKXANCHOR, from TRADEPAGES plan 06 (a4 implausible anchor)
- Phase 173 added (2026-10-27, /gsd-phase add, founder "You can use add"): REBUILDGATES, from TRADEPAGES plan 06 (OKX ordering and Bybit transfer depth)
- Phase 174 added (2026-10-27, /gsd-phase add, founder "You can use add"): MARKPAUSE, from NAVMTM review (hourly re-crawl of a paused series; owner-only refusal record)
- Phase 175 added (2026-10-27, /gsd-phase add, founder "You can use add"): MT5OFFSET, from NAVMTM REVIEW-3 WR-02 (DST-aware broker offset)
- Phase 176 added (2026-10-27, /gsd-phase add, founder "You can use add"): LEGACYRETIRE, from MARKSOURCE CONTEXT D-01 (retire the legacy allocator equity curve)
- Phase 177 added (2026-10-27, /gsd-phase add, founder "You can use add"): DERIBITFLOWS, from MARKSOURCE plan 03 RESEARCH A5 (Deribit moved-flow pricing)
- Phase 178 added (2026-10-27, /gsd-phase add, founder "You can use add"): OKXREWRITE, from MARKSOURCE CONTEXT D-09 (rebuild the double-counted OKX rows after the Phase 173 gate)
- Phase 179 added (2026-10-28, /gsd-phase add, founder "You can use add"): OKXBILLSCHAIN, from OKXANCHOR 172 plan 05 (a4 bills chain does not close, `chain_break`; re-decide the 0.05 tolerance after)
- Phase 180 added (2026-10-28, /gsd-phase add, founder "Record, book follow-up (Recommended)"): BYBITFUNDING, from REBUILDGATES 173 plan 03 (a6's on-chain transfer read finds 0 at every age; read Bybit internal and sub-account transfers so the transfer-depth gate can be measured)
- Phase 181 added (2026-10-31, /gsd-phase add, founder "Book a phase, close plan 08 (Recommended)"): SHAREDKEYS, from MARKSOURCE 167.2.1.1.1.1 plan 08 first-night reading (a) (a strategy-linked key also counts in its owner's allocator book; 3 allocators with positions have no equity curve)
- Phase 182 added (2026-10-31, /gsd-phase add, founder "Book a repair phase, close 14 (Recommended)"): SPIKEREPAIR, from MARKSOURCE 167.2.1.1.1.1 plan 14 (22 stored one-day spikes or dips across 4 allocator curves, written before the price-gap fix)
- Phase 183 added (2026-10-31, /gsd-phase add, founder "Count once, draw the curve (Recommended)"): DUPCOUNT, from the Sentry check (QUANTALYZE-2H, 1 book refused as account_duplicate nightly since 2026-10-20 although its account is already counted once)
- Phase 184 added (2026-11-01, /gsd-phase add, founder "Book a measure phase"): WALLETOFFSET, from NAVMTM 167.2.1.1.1 D-27 (measure the first-mark offset on OKX and Bybit from fills; stored key_inputs cannot give it)
- Phase 185 added (2026-11-01, /gsd-phase add, founder "Book the fix now (Recommended)"): DERIBITFLOWTIME, from the Deribit implausible-returns debug session (store each Deribit flow's instant and split the day at it; re-crawl first once Railway SSH works; caveat on the book until it ships)
- Phase 186 added (2026-11-01, /gsd-phase add, founder "Book one fix phase (Recommended)" and "Only that key (Recommended)"): DERIVEGAPS, from a read-only check of the per-key derive and compose against the legacy engine's fixes (refuse a truncated or failed read by name; read Bybit Unified internal transfers, reversing 180 D-02; a failing key affects only itself, reversing 167.1.2.1.1 D-03)
- Phase 187 added (2026-11-01, /gsd-phase add, founder "Book a fix phase (Recommended)"): BINANCEINCOME, from the Phase 184 code review (the Binance income reads call `fapiPrivate_get_income`, which does not exist on the pinned ccxt; use the real names, pin every ccxt method the service calls with a test, fix the mocks, PROD count of Binance keys before and after)
- Phase 188 added (2026-11-01, /gsd-phase add, founder F7 "Book a fix phase" in Phase 185 plan 03): TINYBASE, key C's 2026-10-27/28 marked days are real moves on about 0.4% of the account left after a near-total withdrawal; decide with the founder how a tiny-base day is treated on the curve and stats, on every venue
- Phase 189 added (2026-11-01, /gsd-phase add, founder "Book its own phase"): OPTIONREPLAY, key C's option-book replay refuses (`LedgerValuationError`), so it stays on the cash basis with the caveat; a worker count of its option exercise/expiry rows, then a replay fix
- Phase 164.6.6.3.6 inserted after Phase 164.6.6.3: MT5SERVERLEARN: measure headless resolution of an unknown MT5 server, then learn servers on successful validation (founder 2026-10-06, AskUserQuestion 'Ship static, book the dynamic phase')
- Phase 164.6.6.3.5 inserted after Phase 164.6.6.3: DOMAINONE: rho redirects to quantalyze.xyz; the 18 quantalyze.com mentions are checked and fixed (founder 2026-10-06, AskUserQuestion 'Book it')
- Phase 164.6.6.3 UATFIXES **edited 2026-10-05 (/gsd-phase --edit, hand-written)**: items 9 (`MT5-UNKNOWN-BROKER-SERVER-HANG-01`, a key on a broker server the terminals do not know hangs 45.6 s and fails) and 10 (`MT5-SCRUB-OWED-COPY-01`, the owed-scrub 424 reads as a network timeout) added from Phase 164.6.6.1's 2026-10-05 live checks. Founder: book the follow-ups into 164.6.6.3.
- Phase 169.1.1 HYDRATIONTICKS **inserted 2026-10-02 after Phase 169.1 (URGENT, hand-edited)**: factsheet chart ticks differ between server and browser (`Math.pow(10,n)` engine rounding), React #418 rebuilds the tree and replaces the Overview EquityChart; flakes `e2e/target-size.spec.ts` and turned main CI red. Founder (AskUserQuestion "New phase, first"): runs before 164.9.3.2.1.
- Phase 166.3.1 NAVBREACH **inserted 2026-10-01 after Phase 166.3 (URGENT, hand-edited)**: the Deribit composite's `native_nav` inception reconciliation breach, which failed Phase 166.3's R5 recompute on PROD. Founder 2026-10-01: record R5 as a residual and route the breach to a named phase.
- Phase 170.2 PROBEFIXES **inserted 2026-10-01 after Phase 170 (URGENT, hand-edited)**: three user-facing defects from the post-170 browser pass (Holdings sideways scroll, BTC refresh fallback, /compare equity overlay). Founder: one inserted phase with three plans; 169, 169.2 and 170 are closed and get nothing added. `phase.insert`'s ROADMAP blank-line collateral and its `state.json` rewrite were reverted from byte backups.
- Phase 164.6.5 MT5VALIDATEWEDGE **per-criterion outcome recorded 2026-09-26 (plan 08, hand-edited)**: C3, C5, C6, C7 MET. C1 OPEN (D-03 path, `MT5-SWITCH-WEDGE-CAUSE-01`, Phase 164.6.6). C2 OPEN on its live half (`.planning/WINDOWS.md` entry 68, widened to name the first live `Mt5Client.session_snapshot` read beside the terminate step; founder, post-deploy). C4 OPEN on its calibration half: D-10 answered by scheduled prod-prober run 36134914962 (head `01dcf1cc`) onward; D-11 booked as `TODOS.md` `MT5-PROBER-WEDGE-CALIBRATION-01`, owned by Phase 164.6.6, trigger the next live `-10005` captured before the heal recycles it. Inherited criteria 7 and 8 OPEN (founder UAT). The phase is NOT transitioned to complete: verification is `gaps_found`. ⛔ Scope fence: the eviction is Phase 164.6.6; `[MT5-VERDICT-SINK-01]` stays deferred under its own owner.
- Phase 164.6.5 MT5VALIDATEWEDGE **edited 2026-09-24 (hand-edited)**: inherited success criteria 7 and 8 were added, routed by founder decision 2026-09-24 (via AskUserQuestion). 7 comes from 161's live MT5 `undetermined` verdict and 8 from 164.5.3's end-to-end live MT5 credential update. Both source VERIFICATION files mark the item resolved-by-routing. The same day, 164.6-VERIFICATION.md was closed to `passed` (7/7 post-merge items, evidence by run id), and 164.4.2's Area E was measured FINAL at 5 runs: the change did not work and the slowdown holds. The founder's follow-up phase for that is NOT booked yet. The frontmatter census above was not recomputed.
- Phase 164.5.3 inserted after Phase 164.5: MT5CREDS — MT5 account number on the key card + a credential-update path (URGENT)
- Phase 164.5.4 inserted after Phase 164.5: MT5RECON-GAP — the MT5 backfill path and the login-error classifier both fail silently (URGENT)
- Phase 190 added (2026-11-03, /gsd-phase add, founder "New phase, start now (Recommended)"): FACTSHEETQUEUED, from the founder's factsheet report (redundant finalize re-run; pending status hides computed analytics)
- Phase 191 added (2026-11-04, /gsd-phase add, founder D-13 "One narrow round 4 (Recommended)" in Phase 186): REFUSALRACE, from TODOS 186-REFUSAL-MARKER-RMW-RACE (the refusal marker and the refresh-marker retraction both replace compute_jobs.metadata)

- Phase 164.11 DEPLOYGATE **inserted after Phase 164 on 2026-09-13 (URGENT, via `/gsd-phase --insert`)**: Railway's "wait for CI" reads the WHOLE check-suite on `main`'s head, so a red check that does not gate the analytics service silently turns the deployment into `SKIPPED` — FIVE measured in three days (`aa9accb8`, `b076139c`, `05b257f7`, `ffeff9e2`, `9ab3a83a`). Measured end-to-end on the PR #795 merge: CI run `34763669052` went red at 15:05:02Z on a shared-TEST PostgREST 504 (zero real jobs red — two aggregators red via a `needs:` skip), the deploy was skipped, and the re-run's green at 15:39:09Z arrived ~34 min after Railway had already decided. ⚠️ Prod was unharmed ONLY because the `analytics-service/` tree hash was identical at both commits. ⛔ The phase owns the COUPLING; the two causes are owned by 164.9 and 165.
- Phase 165 DEPS **edited 2026-09-13 (via `/gsd-phase --edit`)**: criterion 5 `[165-NIGHTLY-AUDIT-RED]` added — `nightly.yml` has been RED on `main` for FIVE consecutive days (2026-09-09 → 09-13); run `34758789452` reports `10 vulnerabilities (3 moderate, 6 high, 1 critical)`. ⛔ The critical is `next` itself (GHSA-p293-qw3h-jr36, GHSA-2xp9-vwfh-vxw4) and this repo runs `next@16.2.11`, inside the vulnerable range. ⚠️ Exposure assessed BEFORE routing: Windows arm N/A (Vercel/Linux), AVIF arm needs an `images.formats` opt-in that `next.config.ts` does not make, no component imports `next/image` — but `/_next/image` is live and unauthenticated (`200` measured on prod). Founder chose 165 over a carve-out phase, so it lands with the rest of the churn.
- Phase 164.9 TESTISOLATION **edited 2026-09-13 (via `/gsd-phase --edit`)**: criteria 11-13 added, routed out of the PR #795 land. `[164.9-SHARED-TEST-TRANSPORT-FLAKE]` supplies the MEASUREMENT criterion 4 asked for — run `34763669052` needed three attempts on identical code (504 → ECONNRESET on a different test set → green), and a live probe proved the PostgREST pool was NOT wedged, so `pg_terminate_backend` was correctly not fired at shared infrastructure. `[164.9-MUTEX-HOLDER-DIED-UNSERIALIZED]` — a job logged that its lock holder died and "the DB work after its death ran UNSERIALIZED" while its verdict stayed unaffected. `[164.9-CREDENTIALED-TESTS-RED-AND-UNGATED]` — 38 live-DB tests red under credentials (skips 280 → 94), with `⛔ UNVERIFIED` written into the criterion because whether CI runs them was NOT measured.
- Phase 164.1 PROD-OBSERVABILITY **progress corrected 2026-09-12** to `6/6 plans executed`, and Phase 164.6 GATE-HYGIENE **edited** to own the root cause. ⛔ The phase was NOT behind — plan 06 has carried `status: complete` since 2026-09-06 and every artifact it owes is on `main` (`scripts/prod-prober/cron-manifest.json`, `.github/workflows/prod-prober.yml`, `scripts/prod-prober/run.mjs`, and the three dated `SHIPPED in Phase 164.1` lines in root `TODOS.md`). What was broken was the BOOKKEEPING, and it could not be repaired by the handler that exists to repair it: `.planning/phases/` held TWO `164.1-*` directories — the live `164.1-prod-observability-…` and a stale `164.1-harden-guards-…` holding nothing but a `.gitkeep` from the phase's original name — so `find-phase` could not disambiguate, `init.phase-op 164.1` returned `phase_found: false`, `roadmap analyze` called a 6-plan shipped phase `empty`, and `roadmap.update-plan-progress 164.1` refused with `"No plans found"`. Removing the orphan made the handler resolve the phase and it then applied the correct 2-line edit with NO collateral. ⚠️ Fixed once before (`46daa47c`) and regressed by the `-pr` filter (`22a5fe96`), which empties a phase directory but keeps it alive with a `.gitkeep`; booked as `[PHASEDIR-ORPHAN-GITKEEP]` and routed to 164.6. Milestone scope re-derived before and after both writes: UNCHANGED.
- Phase 168 DRBOPTIONS **edited 2026-09-12** (via `/gsd-phase --edit`): the EXPOSURE paragraph claimed Phase 161.1's go-live step was *"likely blocked by THIS, not by scheduling"*. That was a GUESS written before anyone read the composite, and PROD refutes it. MEASURED 2026-09-12: Alpha Centauri (`081f2912`) last computed 2026-08-25 `complete_with_warnings`, 272 return points; its one failed job (`978e2d20`, `stitch_composite`, `failed_final`) reports `run_stitch_composite_job: member ledger unrecoverable — native_nav inception reconciliation breached venue=deribit currencies=[BTC] breach_ratio=436` — a NAV reconciliation breach that NEVER REACHED the classifier. ⭐ Planning consequence, now stated in the entry: settling 168 will NOT by itself unblock 161.1's go-live step, and the reconciliation breach is a separate defect still needing an owner. The same correction is applied to root `TODOS.md`'s `[DERIBIT-ASSIGNMENT-UNCLASSIFIED]`. Milestone scope re-derived before and after the write: UNCHANGED (`complete`, same phase set). ⚠️ `state.add-roadmap-evolution` WAS run first per the founder's 2026-09-11 rule (try the handler, intervene only on a MEASURED clobber) — it clobbered, exactly as this file's banner predicts: it DELETED `current_phase:`, injected a blank line between every `#` line of the census banner, and recomputed the HAND-SET progress block from local disk (29/15/141/137 -> 33/8/111/105). Reverted from a byte backup; this entry is hand-written.
- Phase 164.8.4 GATERESIDUE **edited 2026-09-10** (founder request, via `/gsd-phase --edit`): criterion 7 annotated with a hand-off from Phase 164.7 plan 06, which touched `.planning/WINDOWS.md` that same day. Two changes, different in kind, and the note keeps them apart: (a) a REAL defect already fixed — the frontmatter carried TWO `last_updated:` keys with the later one first, so a YAML parser took the OLDER value; a duplicate key that silently loses the newer write is a plausible member of the very mechanism criterion 7 names, and a planner must read the frontmatter at HEAD rather than hunt a duplicate that is gone; (b) NOT a drift correction — `open_count` 37→36 / `fixed_count` 10→11 went with entry 25 being dispositioned from measurement (VAC-04's first real-PROD execution, run 34146946050), which is normal bookkeeping. ⛔ The criterion is explicitly NOT closed by either: whether an append is accepted without a rewrite, and whether the counts can drift by another route, stays unmeasured. Milestone scope re-derived before and after: UNCHANGED. ⚠️ `state.add-roadmap-evolution` again deliberately NOT used (clobberer list).
- Phase 164.8.3 PROBERAUTH **edited 2026-09-10** (founder request, via `/gsd-phase --edit`): success criteria 6 → 8. Added (7) `terminal_info()` must be recorded as `connected` and `trade_allowed` — two separate booleans, not the present/absent string the arm writes today (`arms/mt5.mjs:113-117`) — because those are exactly the two fields `mt5-go-live.md` Step 2 names as the verification, so the instrument does not check the criterion it exists for; and (8) the narrowed `--arm` diagnostic must PUBLISH what it measured — measured on dispatch run 34497471175, `--arm mt5` emitted no arm output at all and exited 1, because the narrowed path writes to `$RUNNER_LOG` and neither echoes nor uploads it. Plus a dated evidence block carrying the Journal lines that identified the real root cause (the terminal re-attached to an unauthorizable account on 2026-09-07 04:05 and failed identically for three days) and its resolution at ~16:10Z, verified by prober run 34500455961 whose issue-comment step was SKIPPED. Milestone scope re-derived before and after the write: UNCHANGED. ⚠️ `state.add-roadmap-evolution` was deliberately NOT used — it is on this file's clobberer list and recomputes the progress block from local disk.
- Phase 156 added after Phase 155: CONNECT-REFACTOR — service-role writer + withdraw `authenticated` EXECUTE, closing the CR-01 deferred-control residual shipped live in 153.6. ⛔ sFOX go-live PULLS IT FORWARD (the residual's defence expires when a syncable venue joins scopeProbeSupported:false).
- Phase 156 PULLED FORWARD AHEAD OF 155 (founder call 2026-08-13) and ✅ **COMPLETE the same day, 10/10 plans**. 155 stayed blocked on three gates none of 156's work could clear (a founder at the terminal on a trading day, a working MT5 validate, and a tolerance number that does not exist and must not be invented), while sFOX go-live was already booked — so waiting bought nothing and left a live-on-PROD deferred control open for longer. ⭐ Shipped as **TWO PRs with a live PROD gate between them** (PR A = v0.60.0.0 `25e28d3a`, gate = `156-LIVE-ACCEPTANCE.md` rows 1–5 pass, PR B = Migration B + gates + prose). This is the worked example a future privilege change copies: both single-migration orderings produce a total connect-a-key outage window.
- Phase 140.1 inserted after Phase 140: PYAPI — Python service contract, status attributability & limiter identity (URGENT)
- Phase 140.2 inserted after Phase 140: SEAMCORE — Seam core & breaker correctness + harness integrity (URGENT)
- Phase 140.3 inserted after Phase 140: SEAMUX — Client & wizard seam error surface (URGENT)
- Phase 141.1 inserted after Phase 141: 8-agent review campaign: Retry-After built by 140.5 never consumed; breaker threshold uncalibrated for per-attempt counting; SEAM-05 evidence wrong in 4 places. Zero user-facing/data-integrity defects. (URGENT)
- Phase 142.1 inserted after Phase 142: Close 142 code-review findings: chain-start stamp preservation, deploy sequencing, terminal-writer parity, census boundary, SQL gate lock scope (URGENT)
- Phase 142.2 inserted after Phase 142: Get MetaTrader 5 running end to end on the unified backbone (URGENT)
- v1.17 roadmap created 2026-08-04 (Phases 147–153); v1.16 PARKED at 68% (13/19 phases, 119/127 plans; resume at Phase 143). Phase 142.3's scope (MT5-06..10) re-homed to Phase 153, MT5-14 to Phase 151. Ordering locked: SCEN-01 first, OWN-02 before NAV-01/OWN-04/SCEN-03, AUM after SCEN-01, MT5 numeric verification last
- v1.17 roadmap REVISED 2026-08-04 (Phases 147–155): the approved Phase 148 (OWN-02/03/04 + NAV-01) split into 148 OWN-02/04 (owner factsheet, adversarial cache acceptance), 149 NAV-01 (my-strategies ranking at DISCOVERY PARITY — founder sharpened the ask from 'an overview' to ranking parity over every uploaded key incl. private/draft), 150 OWN-03 (own-capital-vs-verifying wizard question, money-path review isolated); later phases renumbered +2 (AUM→151, SCEN→152, WIZFORM+MT5-14→153, WIZCONT/STALE→154, MT5-VERIFY→155). All ordering constraints unchanged and now structural (149 cannot start before 148)
- Phase 153.6 inserted after Phase 153: PARITY — nine findings from the /code-review xhigh over the 153->153.5 span; three of four root causes are one-path-only fixes (URGENT)
- Phase 161.1 inserted after Phase 161: LEDGER-REFRESH — recurring strategy refresh for ledger-backed venues (mt5/sfox/deribit). Founder-reported 2026-08-23, root-caused by PROD measurement 2026-08-24: process_key_long is the ONLY path reaching strategy_analytics for a ledger venue and is enqueued solely at strategy creation; both daily strategy crons gate on ccxt-only exchange sets. Ship the mechanism DORMANT (schedule unregistered, founder-gated live op) per the SFOX_ENABLED / WORKER-03 pattern. (URGENT)
- Phase 164.1 inserted after Phase 164: HARDEN-GUARDS. Scope collected in TODOS 0.01: DEC-1/3/4 (spine gates, composite twin, advisory lock), the PYAPI-06 detection gap found in the 2026-08-25 prod outage, phase 161's deferred error-surface items D-161-01..07-B, and WIZFORM-02 (code:UNKNOWN) with a live 2026-08-25 reproduction. Ordering is load-bearing: MUST follow 164, because DEC-1 retires guards over scenarios/scenario_shares and 164 is the phase that touches them. NOTE: Current Phase pointer deliberately NOT moved to 164.1 — work is in flight on 162 and this phase is scheduled, not urgent-next.
- Phase 164 RESTRUCTURED to three waves 2026-08-27 (5 plans -> 7). Driver: the red-team synthesis established that 164-03's merge is a GATE, not a step — the moment the mint route makes `strategy_shares` owner-writable, N1 (INT4 generation overflow) becomes reachable by any owner via a single PATCH, is unrecoverable without DDL, and ABORTS that data subject's own Art.17 erasure. Harmless only while the table has zero rows, which is the window 164-03 closes. New wave 2 = 164-05 (moved up) + 164-06 (N1+N2 root closure, NEW) + 164-07 (F6 transitive cache guard, NEW); wave 3 = 164-03 + 164-04. Six merge conditions tabulated in ROADMAP against SYNTHESIS.md:270-287. ⛔ `20260827130000_sanitize_user_revoke_strategy_shares.sql` is BLOCKED on DRIFT-02 (re-based on a repo file PROD superseded by a surgical in-place patch; shipping it would point Art.17 erasure at a VIEW). Three residuals accepted and NAMED in TODOS.md: SHARE-RES-R4 (PITR), SHARE-RES-R2g (service_role), SHARE-RES-F5 (capability-URL channels). Three process standards routed to 164.1: PROC-01 (runnable PG before authoring), PROC-02 (reviewers declare execution status), PROC-03 (per-arm RED-UNDER).
- FOUNDER RULING 2026-08-27: N2 DROPPED, 164-06 is N1-ONLY. Gate condition 3 closed as not-a-defect on measured evidence (3 interleavings x 2 concurrent sessions, all converge; both RPCs are single statements, no read-then-write window). Overrides the red-team corpus, which records N2 as [M]-severity. The prescribed remedy was the hazard: `revoked_at IS NULL` is the convergence contract and STEP 6 arm (i-b) guards it, so adding `SELECT ... FOR UPDATE` and rewriting that arm would have REMOVED the guard and created the counter-inflation bug. Re-opening requires new MEASURED evidence, not re-reasoning. N1 still reproduces and 164-06 still exists to close it.
- Phase 164.3 inserted after Phase 164: VACUITY — mechanical detection of controls that cannot fail. Driver: phase 164 produced FIVE distinct vacuity mechanisms plus the DRIFT family; every one was GREEN in CI, survived review, and was found only by adversarial execution after a six-team red team. Deliverables are mechanisms not instances: a mutation runner over RED-UNDER annotations, the throwaway-Postgres CI lane (PROC-01), a static linter for the five measured shapes, and a repo-vs-PROD body diff before any whole-body CREATE OR REPLACE (DRIFT-02b). Ordered after 164.2 by number only. EXCLUDES the GSD-machinery gaps (depends_on unenforced, wave frontmatter drift, NYQ-01) — different system.
- Phase 164.4 inserted after Phase 164.3: REDUNDER-BACKFILL: RED-UNDER coverage measured at 1 file of 71 at HEAD; 164.3 criterion 1 assumed all arms already annotated. HARD dep on 164.3 — its mutation runner is what makes a hand-authored RED-UNDER machine-checkable instead of a claim. (URGENT)
- Phase 164.3.1 inserted after Phase 164.3: SOUND-PRIMITIVES: both mutation-runner primitives re-opened a FOURTH time (R4-C01 neuter scan, R4-C02 identity nonce). Blocks 164.4. (URGENT)
- Phase 164.3.1 edited: scope widened from TWO primitives to FOUR (founder decision): adds PRIMITIVE C (VAC-04 reports PASS having compared nothing, WR-01 -> R2-W03 -> SP-C05 -> round 4) and PRIMITIVE D (a control whose own oracle or fixture agrees with it by construction); absorbs VAC04-C1..C4, AUDCOV-01, VAC-SELFREF-01, MUT-I01, MUT-W02; deliverables 4 -> 7; success criteria added. Only MUT-I02 and MUT-I03 remain in TODOS.
- Phase 164.3.1 edited: added deliverables 8 (diagnostic-first) and 9 (VAC-08 regression instances + absurdity floor on VAC-04 and the mutation runner); widened PRIMITIVE C to both verdict directions after VAC-08's 253-of-262 mirror case; success criteria 7-9 added; sample-vs-corpus logged as a RULE, deliberately NOT a fifth primitive (one instance vs four reopenings for A-D)
- Phase 164.1 edited: edited fields: goal, success_criteria — scope ADDED 2026-09-01: CRON-OBS-01, MT5-WEDGE-OBS-01 (production observability; routed here not to 164.3/164.3.1 which own gate integrity)
- Phase 164.2 edited: added Success Criteria (6, was 0): pins WIZFORM-02 code:UNKNOWN to measurement-not-inspection after Phase 153 span verification failed 2026-08-13; also resolved the 164.1-vs-164.2 WIZFORM-02 ownership contradiction left by the 2026-08-28 dedup
- Phase 166 added at the END of milestone v1.20 (after 165): QSTATS-TRUTH — every quantstats-derived number reflects the returns it was given. ⚠️ RESEARCH-FIRST + discuss REQUIRED; the upgrade-vs-inline-mirror shape is not decidable from the codebase. Closes the RANK-05 price-detection residual recorded in `.planning/WINDOWS.md` entries 5 and 9 (both `open`), which persisted MEASURED-wrong scalars (`ulcer_index=0.9947`, `upi=2.9999`, `serenity_index=0.3204`, `recovery_factor=2.0737`, `common_sense_ratio=0.0`) into `metrics_json` for a series whose `max_drawdown` correctly read 0.0. ⛔ Also fixes the RANK-05 region gate, which matches LINES and is therefore structurally blind to the `getattr(qs.stats, attr)` dispatch at `metrics.py:1826` and to `_rolling_alpha_beta` (`:2071`, feeds RENDERED chart series) — it reports clean over the exact surface still open, a 164.3-class control that cannot fail. Carries TODOS 0f `[159-SIMPLIFY-DEFER]`. ⭐ Routing decision (founder asked 2026-09-03 whether it belonged in 164.1 or 164.2): NEITHER — 164.1 is gate hygiene + production observability, 164.2 is the failure SENTENCE a user reads. A wrong Sharpe is not an error surface, it is a confident lie, so the thesis is Phase 162's (HONEST) and it earns its own phase.
- Phase 164.1 edited: re-partition 2026-09-05: edited fields title, goal, requirements, success_criteria (HARDEN-GUARDS -> PROD-OBSERVABILITY; gate-hygiene half moved to 164.5/164.6, 161-ERRPREFIX to 164.2)
- Phase 164.2 edited: re-partition 2026-09-05: edited fields requirements, success_criteria (+RE-PARTITION block: 161-ERRPREFIX moved in from 164.1, WR-06-UTC both bucketers, HONEST-08-RESIDUAL; old criterion 6 wizardSessionId dropped as already satisfied)
- Phase 164.5 inserted: BASELINE-SNAPSHOT created 2026-09-05 by the 164-family re-partition: baseline.sql load-bearing, DRIFT-04 drop, DRIFT-05 both directions, VAC08-LEDGER-32, VAC-07 (deferred from 164.3)
- Phase 164.6 inserted: GATE-HYGIENE created 2026-09-05: OPS-08-F9/F8/TS/F2, composite-stamp twin (161.1-D13) TS half, PROC-02, PROC-03 residual, H-0001 residual, WINDOWS 23
- Phase 166 reordered: moved ahead of 165 on 2026-09-05 so dependency churn lands LAST; 166 depends_on 164.6 (ordering only)
- Phase 164.5 edited: added item (7) CRON-DRIFT-01-REPAIR + criterion 7; title 'the one'->'the two production objects'; requirements +CRON-DRIFT-01 (repair half); depends_on +164.1
- Phase 164.5 AMENDED 2026-09-07 (founder decision): item (7) CRON-DRIFT-01-REPAIR and its criterion 7 were SPLIT OUT into new Phase 164.5.1 CRONREPOINT; criterion 8 renumbered to 7; title reverted 'the two production objects'->'the one production object'; CRON-DRIFT-01 dropped from 164.5 Requirements and the Phase 164.1 cron-manifest clause dropped from its Depends on. REASON: item (7) was the only item resting on an unresolved conflict — ROADMAP said write a forward migration that re-schedules, while migration 20260907120000 (merged the same day) states a migration that schedules is a scope violation and the registration statement lives in the runbook. The conflict was surfaced, not averaged. Two of old criterion 7's clauses were also measured FALSIFIED: the 'grep decrypted_secrets returns ZERO hits' claim now returns 3 files (two of them annotations Phase 164.7 itself added in 14b3b6c3), and repointing jobid 1 would turn Phase 164.1's cron-drift arm RED unless cron-manifest.json is re-captured in the same phase.
- Phase 164.5 PLANNED 2026-09-07: 8 plans, 2 waves. gsd-plan-checker returned 1 blocker + 6 warnings, ALL FIXED and re-validated (frontmatter valid, plan-structure 0/0 on all 8). The blocker was authority-shaped: plan 05 rewrote a ROADMAP success criterion autonomously; it now carries a blocking decision checkpoint and autonomous: false. THREE founder gates in this phase: criterion 5's amendment (plan 05 task 3), DEC-4 on 161.1-D1 (plan 08 task 1), and the DRIFT-04 DROP apply (plan 06 task 4, one-way production DDL).
- Phase 164.5.2 BRIDGELOCK INSERTED 2026-09-07 via `/gsd-phase --insert` (founder answered DEC-4: own-phase). Plan 08 lifted whole out of 164.5 and renamed 164.5.2-01; only its frontmatter and its now-answered DEC-4 checkpoint changed. 164.5 drops to 7 plans and ONE production-DDL apply. ⚠️ The CLI placed 164.5.2 immediately after 164.5, i.e. BEFORE the existing 164.5.1; reordered by hand so .1 precedes .2. ⚠️ The insert-phase workflow's update_project_state step calls `state.add-roadmap-evolution`, which is on THIS FILE's banned-handler list — it was NOT run, and this entry was written by hand instead.
- Phase 164.5 WAVE 2 COMPLETE 2026-09-07. Criterion 6/VAC-07 EARNED (RED with the fence removed naming its own assertion, GREEN restored by byte backup; two clients, two access tokens, the race observed opening in the route's own logs). Criterion 3 BUILT and REVIEWED but NOT APPLIED — the apply is the founder's, and its PROD pre-flight has never run. Three reviewers: rls-policy-auditor SAFE TO APPLY, migration-reviewer DO NOT APPLY YET (sequencing), silent-failure-hunter NOT TRUSTWORTHY (--expect-absent was a check that could not fail). All findings FIXED and orchestrator-verified: preflight self-test 24/24 -> 41/41, HIGH-1 now exits 1, and a marker-check mutation reproduces the vacuity on demand. ⭐ DECISIVE FINDING: create_allocator_connected_strategy has been NON-COMPLETABLE since 2026-08-06 (never sets capital_ownership; the own-capital BEFORE INSERT trigger aborts its third insert) — measured on the pg-lane with the real bodies. TODOS' 'MEASURED 2026-08-29: still WORKS' was false and is corrected. That, not pg_stat_statements, is the authorising basis. ⛔ BEFORE THE APPLY: set ALLOC_EXPECT_DB_MARKER, run the pre-flight against PROD (a non-zero exit stops the attempt), and schedule the baseline.sql regeneration + NAME_SET_RATCHET deletion as the SAME follow-up PR or every later migration PR goes red on a gate with no ratchet.
- Phase 164.5 SHIPPED 6/7 as PR #757 (branch phase-164.5-baseline-snapshot-pr) 2026-09-07. Founder decisions: (1) pre-flight only, then report — the apply is NOT authorised; (2) baseline.sql regeneration rides the SAME PR as the DROP; (3) ship the six completed criteria now.
- ✅ **DECISION 2 REVISED 2026-09-07, AFTER the consequence below was measured.** The founder's first answer was same-PR regeneration; shown that it turns gate (b) red on the DROP PR itself, the founder chose **regenerate in the FOLLOW-UP PR** instead. SO THE SEQUENCE IS: PR 1 carries the DROP ONLY; PR 2 regenerates `baseline.sql` from the now-correct PROD **and** deletes the `NAME_SET_RATCHET` row — both in that same PR 2, because once the baseline is regenerated the ratchet row becomes neither-side and gate (a) goes red until it is deleted. ⚠️ A RED WINDOW exists between the two PRs: gate (b) blocks any OTHER migration PR opened in between, so PR 2 must follow immediately. No ratchet was added to gate (b) and no allowlist was widened — the post-apply snapshot is honest by construction. The paragraph below is retained as the dated reasoning that produced this revision.
- ⛔ **DECISION 1 2026-09-07: the DROP is NOT authorised on hand-taken measurements.** The founder requires `scripts/preflight-drop-allocator-fn.sh` ITSELF to run against PROD first. My four measurements all pass, but a hand measurement is not the artifact that gates, and this is the one gap all three reviewers named. It also gives the NEW identity control (exit 7) its first exercise against a real database — today it is stub-proven only. Needs in the environment: `SUPABASE_PROJECT_REF`, `SUPABASE_DB_HOST`, `SUPABASE_DB_PASSWORD`, `SUPABASE_ACCESS_TOKEN`, plus `ALLOC_EXPECT_DB_MARKER=PRODUCTION`. ⛔ Claude does not handle those values.
- ⚠️ DECISION 2 HAS A MEASURED CONSEQUENCE TO SEE BEFORE THE APPLY (not a reason to change it, a reason to sequence it): baseline.sql is a snapshot OF PROD, and PROD does not lose the function until the merge. Regenerating in the SAME PR means the committed baseline loses it while live PROD still has it, so DRIFT-05 gate (b) — which has NO ratchet in either direction, its base-only branch setting bad=1 unconditionally — goes RED on the DROP PR ITSELF, not merely on the next one. Needs either a scoped expiring ratchet row on gate (b) added FIRST, or gate (b) taught that the PR's own migrations explain the difference. ⛔ Never by silently widening an allowlist.
- ⭐ PROD PRE-FLIGHT MEASUREMENTS 2026-09-07 (read-only; the GATE SCRIPT DID NOT RUN — credentials absent, it refused with exit 1 as designed): marker=PRODUCTION (so ALLOC_EXPECT_DB_MARKER can pin 'PRODUCTION'); signature 11 args EXACT match to the DROP; ACL authenticated=X AND service_role=X (both grantees confirmed on PROD); (a) md5 325b9b52… len 2271 byte-identical both sides; (b.1) 0 pg_depend rows; (b.2) 0 pg_proc bodies naming it — the MED-1 reader, closing that gap on real PROD; (c) pg_stat_statements INSTALLED (no exit-6 abort), 5 matching statements ALL DDL from the hand-creation, ZERO invocations. TEST: 0 overloads, confirming [164.5-TEST-EXCEPT-DRIFT04].
- ⛔ ORCHESTRATOR ERROR 2026-09-07, recorded because it nearly shipped: a `git checkout` back to this branch FAILED (untracked transient .planning copies left by the PR filter blocked it) and the next commit landed on the `-pr` branch instead. Caught by re-reading the branch, reset to the pushed head 187bcfed, redone here. ⚠️ ALWAYS re-read `git branch --show-current` after a checkout in a PR-filter flow; the checkout's own failure is easy to miss in a compound command.
- Phase 164.5 criterion 5 AMENDED 2026-09-07 (founder: amend): pinned to `0 NEW drift` with 31 named dispositions, since "zero unledgered migrations" is unsatisfiable on the disposition route by construction. Count corrected 32 -> 31. The stronger TEST-really-holds-them goal moves to Phase 164.8.
- Phase 164.2 edited: added in-scope item 5 (public uncomputed-factsheet placeholder speaks to a developer on the anonymous prod path) + success criterion 9; found 2026-09-05 while re-measuring Phase 159 item 2 in a live browser
- Phase 164.6 edited: requirements +VAC08-COUNT-SPM01 (test-ledger-drift-check.sh:372-373 false-clean; booked 2026-09-05)
- Phase 164.6 edited: requirements +MT5-VERDICT-SINK-01 (MT5 capability verdict has no durable sink; routed here not 164.1 because 164.1's ledger and ARMS_FLOOR are already pinned)
- Phase 164.7 inserted after Phase 164: APPSETTINGS — app.* GUCs are unsettable on Supabase (ALTER DATABASE and ALTER ROLE both 42501, measured on PROD 2026-09-05); 12 read sites across 4 settings; blocks 161.1 activation. Founder rejected the in-cron-command workaround in favour of the proper fix. MUST precede 164.5. (URGENT)
- Phase 164.7 edited: carried in VAC04-ARMS-OBSERVE (observation half of [VAC04-ARMS-UNRUN]) — goal paragraph, success criterion 7, requirements line; [VAC-04-ROLE] deliberately excluded
- Phase 164.6 edited: carried in MYPY-MAINPY-01 from 164.1-02 deferred-items — goal item (9), success criterion 6, requirements entry; analytics-service/tests/ policy question deliberately excluded
- Phase 164.2.1 inserted after Phase 164.2: SESSIONID-FENCE — stale wizardSessionId root cause; the 2026-09-05 re-partition dropped it from 164.2 as already satisfied, measured FALSE 2026-09-06 (URGENT)
- Phase 164.6 edited: carried in PROBER-CALIBRATION-01 (commit `61aa8cf0`, 2026-09-06) — goal item (10), success criterion 7, requirements entry. Found BY HAND at the PR #748 merge gate, not by a gate: the arm named `CALIBRATION: an UNGUARDED exit 0 on the probe path is still caught` (`src/__tests__/prod-prober-wiring.test.ts:292`, shipped in PR #748 / v0.77.15.0) mutates the schedule guard and then asserts only that the text changed — it never re-runs the `guardAt`/`exitZeroAt` check at `:279-281` against the mutant, so it passes with `:279-281` deleted outright. NOT vacuous in effect (removing the guard IS caught by the `toContain` at `:277`), but the arm's name promises a proof it does not perform. Non-blocking by the stopping rule — neither user-facing nor data-integrity — so #748 landed at v0.77.15.0 with this booked rather than fixed. ⚠️ `61aa8cf0` touched ROADMAP.md ALONE; this STATE entry was added 2026-09-06 during the STATE reconciliation, because a scope amendment touching one file is incomplete.
- Phase 164.8 inserted after Phase 164.6: TESTPREPROD — TEST becomes a real pre-prod. Founder decision 2026-09-06: bring the shared TEST project current, then apply migrations to TEST on merge BEFORE PROD. Closes the class where sql-tests goes red on migration PRs purely because the migration never reached TEST (nothing applies migrations to TEST today, so pre-apply gate SKIPs are permanent). Queued LAST in the 164.x series, after 164.6 — accepted cost: 164.7 and 164.5 each write forward migrations and will each hit the hand-apply path first. Current Phase pointer deliberately NOT moved (scheduled, not urgent-next; same precedent as the 164.1 insertion). ⭐ **SUPERSEDED 2026-09-08 — 164.8 is PULLED FORWARD and runs NEXT, ahead of 164.5.1, 164.5.2 and 164.6.** The sentence above stays as the dated record of the 2026-09-06 decision; it is no longer the live ordering. Two things changed on 2026-09-08. (1) The accepted cost stopped being per-PR friction: VAC-08 enumerates EVERY repo migration against the TEST ledger on every `sql-tests` run, not just a PR's diff, so `main` itself is RED at `78cfaef4` and every PR opened until 164.8 lands inherits a red `sql-tests` + `frontend` that a human must hand-triage as "the known one". (2) 164.8's OWN design was found to break on the migration that caused it — `20260908120000` is a bare `DROP FUNCTION` with no `IF EXISTS` and TEST has ZERO overloads of the target, so BOTH halves of 164.8 (bring-TEST-current and apply-on-merge) hit `42883` and abort on a migration that is CORRECT for PROD. The former dependency was documented "ordering only — no code dependency", so nothing technical resisted. Booked as `[164.5-TEST-VAC08-DROP-UNAPPLIABLE]`.
- Phase 164.6 edited: carried in CI-DOCSPATH-01 (2026-09-06, at the PR #750 merge gate) — goal item (12), success criterion 9, requirements entry, and a TODOS entry. MEASURED on PR #750 itself, not estimated: a four-file `.planning/`-only diff ran 21 jobs / ~3,001 job-seconds (~50 min), excluding `e2e-seeded` and `sql-tests` which were still running at census time; `sql-mutation` 559s, `python` 494s, `e2e` 405s. The mutex cost is the real one — `e2e-seeded` and `sql-tests` each take the shared-TEST-DB advisory lock, so a roadmap edit delays real code PRs on a database shared with other people's CI. ⛔ Booked in 164.6 rather than left in TODOS because a job-skipping path filter has the shape of a gate silently not running, which is this milestone's defect class: criterion 9 requires proof on a CODE push that everything still executes, not merely proof that a docs push got fast. ⚠️ STATE entry written BY HAND: `state.add-roadmap-evolution` recomputes the `progress:` block from local disk as an undocumented side effect (observed earlier the same day on the 164.8 insertion), and this checkout cannot see the filtered 164.2 plans.
- Phase 164.9 inserted after Phase 164: TESTISOLATION — per-run isolation replaces global truth against the shared TEST project, closing FANOUT-GLOBAL-01. Inserted because two hardening items were deferred to no phase during 164.8 discuss. (URGENT)
- Phase 164.10 inserted after Phase 164: BODYDRIFT — PROD runs an EARLIER revision of three function bodies than the migration chain renders; DRIFT-06 repaired under the three-reviewer rule. (URGENT)
- Phase 164.8.3 inserted after Phase 164.8: PROBERAUTH — prod-prober names MT5 -6 (no authorized account) instead of the catch-all mt5-terminal-error (URGENT)
- Phase 164.9 moved after Phase 164.8: CORRECTION to the two entries above: phase.insert places a new decimal immediately after the named INTEGER phase, so 164.9 and 164.10 were written directly after Phase 164 — ahead of 164.7, 164.3, 164.5 and 164.8. Both sections were then RELOCATED BY HAND to the tail, after 164.8, because ROADMAP file order is the queue and 164.9 depends on the TEST restore that 164.8 delivers. Their 'inserted after Phase 164' wording above describes the tool call, NOT the final position.
- Phase 164.8 moved after Phase 164.5: Section physically relocated to sit after 164.5 and before 164.5.1, so FILE ORDER matches the pull-forward decided earlier the same day. Until this move the phase was pulled forward in prose only, and roadmap.analyze walks file order — it would have returned 164.6 as next_phase. Prose is not the queue.
- Phase 164.9 edited: edited fields: requirements — routed TODOS [164.8-DATA-DEPENDENT-MIGRATION-ESCAPE] here from Phase 164.8 plan-checker blocker B4 (restore is schema-only, so TEST mirrors PROD's catalogue not its data); 164.10 rejected as home, function-body scope only
- Phase 164.8 edited: edited fields: plans — 5 to 6 after the plan-checker REVISE split plan 01's self-test harness into its own plan (W8, plan 01 was at 0.95 budget)
- Phase 164.9 edited: routed [164.8.1-REPLAY-INSERT-ONLY-SCOPE] here from Phase 164.8.1 PR review: requirements line + ROUTED HERE block
- Phase 164.9 edited: routed [164.8-PUSH-RACE-VAC08] here from Phase 164.8 plan 05: VAC-08 and apply-test share advisory key 61616158
- Phase 164.5.1 edited: A1 measured on shared TEST (Vault read permitted) — gate lifted; migration-vs-runbook narrowed to the rebuild statement
- Phase 164.8.5 inserted after Phase 164.8: PROBERPARSE — the prober's dodgeable hygiene rules and silently-dropping parser, from Phase 164.7's post-merge code review (URGENT) Current Phase pointer deliberately NOT moved — these are DEFERRAL DESTINATIONS for Phase 164.7's post-merge review findings, scheduled rather than urgent-next (same precedent as the 164.1, 164.8 and 164.4.1 insertions). ⛔ `state.patch` cannot write `Current Phase` / `Next recommended run` in any case.
- Phase 164.8.6 inserted after Phase 164.8: VAULTTICKFIX — the forward migration for Phase 164.7's SQL-side findings, including a verification check that cannot fail (URGENT) Current Phase pointer deliberately NOT moved — these are DEFERRAL DESTINATIONS for Phase 164.7's post-merge review findings, scheduled rather than urgent-next (same precedent as the 164.1, 164.8 and 164.4.1 insertions). ⛔ `state.patch` cannot write `Current Phase` / `Next recommended run` in any case.
- Phase 164.8.3 edited: routed: MT5 -6 confirmed live on prod-prober run 34609247983
- Phase 164.5.1 edited: routed: cron-manifest re-captured at ws-collapse-v2 (PR #776); residual is the missing CI normalization-match gate
- Phase 168 added: DRBOPTIONS — classify Deribit's `assignment` transaction-log type against a CAPTURED row census rather than a guess. Owner of [DERIBIT-ASSIGNMENT-UNCLASSIFIED], a live customer-visible ingestion failure measured on PROD 2026-09-12 (job 0c5ad574). Founder chose a NEW phase over folding it into 161.1 or 166.
- Phase 164.8.6.1 inserted after Phase 164.8.6 and then DISSOLVED the same day as over-booking: it held one finished chore (the baseline regen, done as a normal commit) and three documentation notes. The one genuinely deferred item — carrying the prod-body-ack / comment-drift corrections FORWARD in header prose — was folded into Phase 164.5.1, the next phase that writes a migration.
- Phase 164.8.4 edited: absorbed [164.8.5-HYGIENE-RESIDUALS] from 164.8.6 by founder decision — tokenMeasure needs a REDESIGN, not a third repair (8 of 14 committed PROD commands already carry the rule's positive signal; the fromConcat waiver is the only separator and it is the broken part)
- Phase 164.6.1 inserted after Phase 164.6: GATEINFRA — founder decision 2026-09-12. MYPY-MAINPY-01, MT5-GATEWAY-LOGIN-01 and CI-DOCSPATH-01 split out of Phase 164.6 because they differ in KIND from lint-and-prose hygiene: they change the Python type gate, a production gateway's login path, and WHEN CI gates fire — the last being the riskiest change in a milestone about controls that cannot fire. Folding them in would have given the riskiest items the lightest review posture. 164.6 keeps 10 live criteria and 3 numbered MOVED stubs so TODOS and Phase 164.1 cross-references stay valid; item numbering is deliberately NOT compacted. MT5 credentials are founder-set: no agent enters them, and criterion 2 closes only on an OBSERVED restart self-heal.
- Phase 164.6.2 inserted after Phase 164.6: MT5RELOGIN. Founder decision 2026-09-12 chose ONE PHASE PER ITEM over a single combined GATEINFRA: 164.6.1 MYPYSTRICT, 164.6.2 MT5RELOGIN, 164.6.3 CIDOCSPATH. 164.6.1 was re-scoped from GATEINFRA (all three) to mypy only and its directory renamed. ORDER IS DELIBERATE: CIDOCSPATH runs LAST because it moves the gate corpus underneath the other two. MT5RELOGIN is founder-gated at criterion 2 (an OBSERVED restart self-heal) and must not block 164.6.3.
- Phase 164.6 edited: criteria 14 [WINDOWS-LEDGER-COUNT-DRIFT], 15 [164.6.3-PLANNING-SUBJECT-DEFERRED-DETECTION], 16 [SERVICEKEY-MISMATCH-UNATTRIBUTED] added; fields changed: success_criteria. ⚠️ STATE entry written BY HAND: `state.add-roadmap-evolution` was RUN (it returned added:true) and its write reverted — measured collateral this time was the `progress:` block reset to disk-derived 13/137/130/36 against the re-derived 19/163/160/53, a blank line injected between every `#` comment, `current_phase` relocated out of the frontmatter head, and a historical Phase 140.1 progress bar rewritten 42%->36%. Milestone scope re-derived before and after the ROADMAP edits: unchanged, 36 phases, identical set.
- Phase 164.5.1 edited: criteria 7-9 (`service_role` explicit statement_timeout below the 60s gateway ceiling, set by forward migration; kill switch proven to FAIL CLOSED by an injected+observed failure; no analytics request doing its whole unit of work inside one gateway-bounded call) + the dated `[164.5.1-GATEWAY-CEILING-INVERSION]` PROD measurement block and a Requirements entry. Founder decision 2026-09-13: routed here rather than into 164.6.3 because these are production behaviour changes and this phase already owns the fail-open kill switch. ⚠️ STATE entry written BY HAND for the second time today: `state.add-roadmap-evolution` was RUN (returned added:true) and reverted — 77 changed lines for one append, `progress:` reset to disk-derived 13/137/130/36 against the re-derived 19/163/160/53, same shape as the 164.6 entry above. ⛔ A matching `TODOS.md` entry is still OWED and is named as owed in the ROADMAP text itself.
- Phase 164.6.2 edited: the `-6` naming DEFERRED to Phase 164.8.3 PROBERAUTH, which is now the NAMED OWNER — discharging the ROADMAP's own "fold or defer explicitly with a named owner" instruction on that overlap. Title ("and -6 is named as itself"), the goal's SECOND deliverable, and criterion 3 were all struck; criterion 3 is now an explicit NOT-in-scope pointer so the absence is readable rather than silent. ⛔ DIRECTION REVERSED MID-EDIT AND THE REVERSAL IS THE RECORD: the first proposal folded 164.8.3 INTO this phase and was written, scope-checked and then REVERTED after reading past criterion 2 — 164.8.3 carries EIGHT criteria and six are not naming at all (registered red fixture, the catch-all surviving as a meaningful bucket, the `mt5-diag.sh` READ-ONLY fence, the falsifier observed RED, `terminal_info()` as two booleans, `--arm` publishing its own output). Founder chose the reversed direction on two grounds: 164.8.3 depends on Phase 164.1 which owns the prober's MT5 defect vocabulary, and 164.8.3 is closeable WITHOUT the founder while 164.6.2 is founder-gated at criterion 2. ⚠️ STATE entry written BY HAND for the THIRD time: `state.add-roadmap-evolution` was RUN (returned added:true) and its write reverted — 151 changed lines for one append, `progress:` reset to disk-derived 13/137/131/36 against the re-derived 19/163/160/53, `gsd_state_version` re-quoted, `current_phase` relocated, a historical Phase 140.1 bar rewritten 42%->36%, and a blank line injected between every `#` comment. Same shape as the 164.6 and 164.5.1 entries above, now measured three times.
- Phase 164.8.3 edited: recorded as the NAMED OWNER of the MT5 `-6` vocabulary (receiving the deferral from 164.6.2 above), plus a dated live-evidence block — `prod-prober` run `34758502223` at repo `f10b0e2`, `arms: 4/4/0`, one defect, `kind: mt5-terminal-error`, `subject: -6`, remedy "Read the reported code against the MT5 error table". ⭐ That reading also says the terminal has LOST ITS SESSION AGAIN, three days after the 2026-09-10 hand resolution — which is the recurrence 164.6.2 exists to stop, so the two phases are confirmed as separate live problems rather than one. The prober itself is correct: it refused to implicate IPC, which is Phase 164.1 criterion 3 working. Fields changed: goal (evidence + ownership note only); all eight success criteria UNCHANGED.
- Phase 164.8.3 edited: criterion 8 restated as ✅ MET BEFORE THE PHASE BEGAN rather than deleted, because the way it was WRONG is worth more than the criterion was. Its stated cause — "the narrowed path neither prints $RUNNER_LOG nor uploads it" — was wrong ON THE DAY IT WAS WRITTEN: `cat "$RUNNER_LOG"` runs unconditionally outside both branches and `git log -L` dates that line to 42868a9b, 2026-09-06, FOUR DAYS before the 2026-09-10 measurement. The real cause was ERREXIT (`set -uo pipefail` does not cancel the `-e` GitHub passes via `shell: /usr/bin/bash -e {0}`), so the untested redirect terminated the step and took status=$?, the cat, the ^❌ summary and the POSTURE LINE with it. ⭐ Settled from the run LOG ARCHIVE, never `gh run view --log` — that view TRUNCATES and returned every step as UNKNOWN STEP. Already fixed by 604d655f (PR #774, Phase 164.8.5, 2026-09-11) and proven by narrowed dispatch 34706551355 on 2026-09-12. The phase ships SEVEN live criteria and adds NO artifact upload — shipping a change whose justifying defect was fixed two days earlier is the vacuity class this milestone removes. ⚠️ Criterion 7 is ALSO partly stale (arms/mt5.mjs:118-120 already copies five fields and already prints connected=/trade_allowed=), so that work is a NARROWING to exactly two booleans, not an addition. ⚠️ STATE entry hand-applied for the FOURTH time today: state.add-roadmap-evolution RUN (added:true) and reverted — 79 changed lines, progress: reset to disk-derived against the true 19/163/160/53, percent 53->36, gsd_state_version re-quoted, current_phase relocated. Milestone scope re-derived before and after the ROADMAP write: unchanged, complete, 36 phases.
- Phase 164.8.4 edited: admitted `[164.8.3-CAPTURE-MANIFEST-ERREXIT]` as ADMISSION 2 — founder decision 2026-09-13, recorded the way ADMISSION 1 was: goal line, a merits block naming the forbidden half-fix in advance, group (d) bullet, success criterion 9, Requirements list. The fence is re-armed as "STILL NOT A PRECEDENT" for a THIRD item.
- Phase 164.6.2 edited: criteria 1-2 and the goal's DELIVERABLE sentence corrected — the Railway gateway is the PREBUILT third-party image `gmag11/metatrader5_vnc:2.3` and CANNOT perform `login()` at startup (it reads only `CUSTOM_USER`/`PASSWORD`/`mt5server_port`). Founder decision 2026-09-13: worker-side re-login via the existing `Mt5Client.login()`, over forking the image. Criterion 2's timing claim narrowed to "without a human" with the window required to be MEASURED; a new criterion 3 states that no agent enters a credential.
- Phase 164.6.2 edited AGAIN (2nd premise correction, post-research): `Mt5Client.login()` CANNOT heal a `-6` — it opens with a credential-less `initialize()` and raises before reaching its own credentialed `login()`, so the deliverable as written was a no-op against its target fault (probed live: `initialize: false, last_error: -6`). Founder decisions: a NEW credentialed-initialize method rather than changing shipped `login()`, with the T-134-01 by-value redaction moved onto the `initialize` arm FIRST; and the call site narrowed to STARTUP-ONLY in `main.lifespan` (the production path), because `_make_mt5_session` touches `_epoch` outside the lease and can manufacture `Mt5SessionAbandoned` on live reads.
- Phase 164.11 edited: edited fields: success_criteria (+2) — routed in from 164.6.2 plan 04: the gateway image digest pin, and the downstream consumer (164.6.2 criterion 2 needs an OBSERVED deploy)
- Phase 164.6 edited: edited fields: success_criteria (+1) — routed in from 164.6.2 plan 04: [164.6.2-KILLSWITCH-COMMENT-DRIFT]
- Phase 164.8.4 edited: edited fields: success_criteria (+1) — routed in from 164.6.2 plan 04: [164.6.2-PLAN04-GATE-INTENT-DRIFT], three instrument defects
- Phase 164.6.2 edited: edited fields: success_criteria (+4, --force: phase is in_progress) — held OPEN on OUTCOME 0; wave 5 post-ship; question THREE unsettled; [164.6.2-RAISE-LAST-SHAPE-ONLY] stays here as its own post-ship plan ✅ SUPERSEDED — the item moved to Phase 164.6.4 (2026-09-15) and is CLOSED there by `4f1963fd`; this entry is lineage, not a live claim
- Phase 164.6.2 edited: edited fields: success_criteria (criterion 7 amended MATCHES -> CONTAINMENT; +2, --force: phase is in_progress) — criterion 10 records criterion 2 CLOSED on the wave-5 observation (2026-09-15); criterion 11 holds the phase OPEN for plan 06 (question THREE R2) and [164.6.2-RAISE-LAST-SHAPE-ONLY] ✅ SUPERSEDED — the item moved out the same day and is CLOSED in Phase 164.6.4 by `4f1963fd`; plan 06 alone holds 164.6.2 open
- Phase 164.6.4 inserted after Phase 164.6.3: MT5KEEPALIVE — booked on wave 5's measurement (founder decision 2026-09-15, option book-keepalive); the interval is deliberately NOT chosen there (URGENT)
- Phase 164.6.4 edited: edited fields: success_criteria (+1) — [164.6.2-RAISE-LAST-SHAPE-ONLY] ROUTED IN from 164.6.2 criterion 9 (founder 2026-09-15): _raise_last is SHARED by login() and initialize_with_credentials(), so a keepalive multiplies how often the shape-only scrub can fire ✅ CLOSED 2026-09-15 by `4f1963fd` (Phase 164.6.4 plan 01): the shared site is parameterised and redacts BY VALUE
- Phase 164.6.2 edited: edited fields: success_criteria (criteria 9 and 11) — [164.6.2-RAISE-LAST-SHAPE-ONLY] MOVED OUT to Phase 164.6.4; plan 06 (question THREE R2) is now the ONLY item holding this phase open ✅ and the moved item is CLOSED in 164.6.4 by `4f1963fd` (2026-09-15)
- Phase 164.5.1.1 inserted after Phase 164.5.1: FANOUTCOHORT — the fan-out selected ZERO candidates on its first live tick because every PROD strategy is status='private'; blocks 164.5.1's verification (URGENT)
- Phase 164.1.1 inserted: PROBERCADENCE inserted after 164.1: the prober declares hourly and delivers 27% (75/273 over 273.4h), median gap 3.28h, max 7.13h — worse than the 6h window its own workflow comment rejects by name. Owner of TODOS [PROBER-CADENCE-UNDELIVERED-01].
- Phase 164.4.2 inserted after Phase 164.4: Owner phase for TODOS [REDUNDER-SUBSET-SPLIT], unowned since 2026-09-05. sql-mutation timeout-minutes has taken its ONE allowed raise; 20 is a declared CEILING and the next escalation is a subset split, never a third value. Inserted 2026-09-18 while Phase 164.1.1 was mid-execution — the STATE current-phase pointer was deliberately NOT repointed.
- Phase 164.1.1.1 inserted after Phase 164.1.1: LANEONLYGATES — sql-tests runs a pg-lane-only gate against shared TEST and is permanently red, blocking the analytics-service deploy (URGENT)
- Phase 164.5.1.4 inserted after Phase 164.5.1: SYNCCURSOR - per-KEY cursor vs per-STRATEGY stores strands failed strategies' window (URGENT)
- Phase 164.5.4 edited: added defect (3) KEY_UNDECRYPTABLE routed from 164.5.3; corrected the stale independent-of-164.5.3 clause
- Phase 164.4.2 edited: scope: also owns the shared-TEST mutex contention (founder 2026-09-21); corrected two stale restated floors
- Phase 167.1 inserted after Phase 167: AUMTRUST — the headline AUM says when it includes holdings from keys needing attention (from 167 review M2)
- Phase 167.2 inserted after Phase 167: KEYCARDSYNC — the key card never shows one key's sync result as another key's (from 167-06 D-18 residuals)
- Phase 167.2 edited: goal widened (founder 2026-09-23) — the owner's still-computing factsheet states the real compute-job state; public lane stays neutral
- Phase 168 edited: edited fields: requirements (the waiting census dependency met 2026-09-23)
- Phase 167.2 edited: edited fields: goal (share link for a failed/stalled compute says so)
- Phase 164.6.7 COMPOSITECLAIMSNAPSHOT inserted after Phase 164.6 on 2026-09-24 (via `/gsd-phase --insert`, founder-authorized): the composite run reads the live job marker, not its claim-time snapshot (`[164.6-COMPOSITE-CLAIMTIME-SNAPSHOT]`, data-integrity).
- Phase 167.1.1 HOLDINGKEYSCOPE inserted after Phase 167.1 on 2026-09-24 (via `/gsd-phase --insert`, founder-authorized): `holdingScopeKey` carries no `api_key_id`, so two accounts on one venue holding the same asset merge into one holding (data-integrity).
- Phase 167.2.1 FACTSHEETBUILDABLE inserted after Phase 167.2 on 2026-09-24 (via `/gsd-phase --insert`, founder-authorized): a computed row whose factsheet cannot build reads as "has a factsheet" while its recipient sees the pending page (167.2 review WR-02, user-facing).
- Phase 164.9.2 REFDATAUPDATES inserted after Phase 164.9 on 2026-09-24 (via `/gsd-phase --insert`, founder-approved by AskUserQuestion): the shared-TEST restore replay also replays migration UPDATEs on public tables it just filled. Found by preflight run `36003106273`, which aborted on the 164.9 plan-07 wrong-state check. It owns `[164.8.1-REPLAY-INSERT-ONLY-SCOPE]` and unblocks 164.9 criterion 8.
- Phase 164.4.2.1 DRIFTOFFMUTEX inserted after Phase 164.4.2 on 2026-09-24 (hand-inserted; founder rule "book the phase if it holds", AskUserQuestion; runs 2–5 confirmed the slowdown)
- Phase 167.1.2 ACCOUNTTRUTH inserted after Phase 167.1.1 on 2026-09-24 (hand-inserted; founder UAT on the allocator book; founder decisions "Refuse a second key" and "Hide it until correct", AskUserQuestion)
- Phases 169.1 ZOOMKPIS, 169.2 BENCHFRESH, 169.3 SMALLFIXES and 169.4 ALLOCTRUTH inserted after Phase 169 on 2026-09-26 (via `/gsd-phase --insert`; founder decision 2026-09-26: one logical topic per phase, one reviewable PR each). Phase 169 PAGETRUTH narrowed to 169 FACTSHEETTRUTH (`/gsd-phase --edit`). The already-checked plans were moved by hand, not re-planned (169 D-37). Execution order is 169.2 and 169.3, then 169, then 169.4, then 169.1, NOT the numeric order: 169 needs 169.2 (and 167.1.2 PR C and 167.2.1), 169.4 needs 169 and 169.2, and 169.1 needs 169 and 169.4.
- Phase 169 edited: edited fields: title, goal, depends_on, success_criteria, plans (narrowed to FACTSHEETTRUTH at the 2026-09-26 split, 169 D-37)
- Phase 169.4.1 OGSHARPE inserted after Phase 169.4 on 2026-09-26 (via `/gsd-phase --insert`; gsd-tools numbered it 169.4.1). Split from Phase 169 (founder decision 2026-09-26, Option A after 169 plan-check round 3): the OG share card's Sharpe edit, which needs Phase 166.2, moved out of 169-01 so Phase 169 no longer waits on 166.2. Depends on 166.2 and 169.
- Phase 164.6.6 edited: edited fields: goal, success_criteria (criterion 3 split out to 164.6.8 OUTAGEALERT, founder decision 2026-09-26: one topic per phase)
- Phase 164.6.8 inserted after Phase 164.6.6: OUTAGEALERT, split from 164.6.6 criterion 3 by founder decision 2026-09-26 (one topic per phase); owns MT5-PROBER-WEDGE-CALIBRATION-01 (routed by PR #863)
- Phase 170 edited: edited fields: title (PAGECOPY → LAYOUT), goal, success_criteria (criteria 2, 3, 4, 6 split out to 170.1 COPY, founder decision 2026-09-26: one topic per phase)
- Phase 170.1 inserted after Phase 170: COPY, split from 170 criteria 2, 3, 4, 6 (plus its own copy of criterion 7) by founder decision 2026-09-26 (one topic per phase)
- Phase 165 edited: title (DEPS → ACTIONSDEPS), goal, success_criteria: three-way split by ecosystem in the verified order, founder decision 2026-09-26 (one topic per phase); replaces the declined PYDEPS/JSDEPS split
- Phase 165.1 inserted after Phase 165: PIPDEPS, the pandas prerequisite commit + #685 (now #755), split from 165 by founder decision 2026-09-26
- Phase 165.2 inserted after Phase 165.1: NPMDEPS, #686 (now #836), #645, #646, #614 and #606 closures, [165-NIGHTLY-AUDIT-RED], zero-open close criterion, split from 165 by founder decision 2026-09-26
- Phase 164.6.8 edited: owns MT5-SWITCH-WEDGE-CAUSE-01 (moved from 164.6.6, same next-wedge capture as the calibration item); #863-side re-homing deferred until #863 merges
- Phase 164.9.3 inserted after Phase 164.9.2: CLAIMPAIR, a due failed_retry job plus a pending twin of the same (kind, allocator) raises 23505 in every claim entry point (latent; measured on the pg-lane 2026-09-26); owns [164.9.3-CLAIM-PAIR-23505]; orchestrator decision
- Phase 164.9.4 inserted after Phase 164.9.3: CIOFFMUTEX, python and e2e-seeded off the shared-TEST advisory lock (36 and 28 min of mutex wait on run 36229959820); owns [164.9.4-CI-MUTEX-QUEUE]; founder decision
- Phase 164.9.5 inserted after Phase 164.9.4: AUTOREDUMP, the baseline is re-dumped and proposed automatically after a PROD migration apply; security-sensitive workflow; owns [164.9.5-MANUAL-BASELINE-REDUMP]; founder decision
- Phase 164.9.3.1 inserted after Phase 164.9.3: FANINGRAPH, the stranded fan-in child, the match_decisions cascade 23505 and the 40P01 diamond deadlock (items 1-3 of 164.5.2's routed list); owns [164.9.3.1-FANIN-GRAPH-RESIDUALS]; founder decision 2026-09-26 ("Re-route, don't start"); booked under the new-phase freeze, NOT started
- Phase 164.9.3 edited: scope widened to the (kind, api_key_id) claim wedge, item 4 of 164.5.2's routed list, and to all four claim partitions; founder decision 2026-09-26
- Phase 164.9.2 criterion 4 recorded 2026-09-26: preflight 36235362126 success, restore 36242946174 success (attempt 36237060668 refused by the activity gate); closes Phase 164.9 criterion 8 and [164.9-CRIT8-RESTORE-DISPATCH-RECORD]
- Phase 166.1.1 inserted after Phase 166.1: DDSIGN, the drawdown-delta sign in the simulator, the optimizer and the match engine (found by the 166.1 round-2 review, outside its diff, pre-existing); founder decision 2026-09-26 ("Route as proposed"); booked under the new-phase freeze, NOT started
- Phase 166.1 SPLIT into three on 2026-09-26 (founder decision: too large to review as one PR after five plan-check rounds; 166.1-CONTEXT D-23). Phase 166.1 edited (via `/gsd-phase --edit 166.1`) to ENGINEFLOOR, the Python half: plans 01, 01b, 03 and a new release plan 09.
- Phase 166.2 COMPUTEONCE inserted after Phase 166.1 on 2026-09-26 (via `/gsd-phase --insert`, `--sibling` allocation): the TypeScript half, old 166.1 plans 04-08 moved as 166.2-01..07; does not depend on 166.1.
- Phase 166.3 RECOMPUTE inserted after Phase 166.2 on 2026-09-26 (via `/gsd-phase --insert`, `--sibling` allocation): the founder PROD recompute, old 166.1 plan 02 moved as 166.3-01; depends only on the Phase 166 deploy.
- Phase 164.9.3.2 DEFER40001 inserted after Phase 164.9.3 on 2026-09-27 (via `/gsd-phase --insert`; founder decision F1, "New blocker phase"): a compute-job RPC that raises SQLSTATE 40001 never makes PostgREST retry it without end. A blocker, beside 164.9.3.
- Phase 166.4 BENCHALIGN inserted after Phase 166 on 2026-09-27 (via `/gsd-phase --insert`; founder decision D-B, "New phase under 166"): a strategy with a sparser calendar than BTC is compared to BTC over the same holding interval, in every benchmark-relative metric (founder decision D-A). Data integrity, ahead of features. Phase 166.3 RECOMPUTE is halted until it ships.
- Phase 170 edited: edited fields: goal, success_criteria (390px decision; narrow-width findings 2026-09-27)
- Phase 170.1 edited: edited fields: success_criteria (390px decision; scenario copy findings 2026-09-27)
- Phase 170 edited: edited fields: success_criteria (profile exchanges tab row and Disconnect clipped, 2026-09-27)
- Phase 169 edited: edited fields: success_criteria (SC-6 period-row gating widened to 6M and 1Y, 2026-09-27)
- Phase 164.6.5 edited: edited (--force): dated note, 320px check replaced by 390px + desktop 200% zoom (founder 2026-09-27)
- Phase 167.1 edited: edited (--force): dated note, 320px check replaced by 390px + desktop 200% zoom (founder 2026-09-27)
- Phase 167.2 edited: edited (--force): dated note, 320px check replaced by 390px + desktop 200% zoom (founder 2026-09-27)
- Phase 167.2.1 edited: edited (--force): dated note, 320px check replaced by 390px + desktop 200% zoom (founder 2026-09-27)
- Phase 169.3 edited (--force): routed in: credential inputs strip pasted whitespace (passphrase excluded) (founder UAT 2026-09-27)
- Phase 169.5 inserted after Phase 169: BENCHCOMPARE — the factsheet BTC comparator read through 169.2's reader, interval-paired, gap-null, payload-carried, rolling series on the comparator basis; split from Phase 169 by topic after plan-check round 3 (169 D-60, D-61) (URGENT)
- Phase 166.4.1 inserted after Phase 166.4: PORTFOLIOANALYTICS — the /portfolios/[id] analytics compute reads columns that exist and treats a cumulative series correctly (data integrity; evidence verified by the orchestrator 2026-09-27) (URGENT)
- Phase 164.9.4 edited: routed in: a docs-only push to main runs the full corpus; the short path must cover a docs-only push too (founder 2026-09-27)
- Phase 167.1.1 edited: routed in: three holdings readers still allocator-wide (R-15-1 scenario commit route, R-15-2 _load_holding_portfolio_context, R-15-3 getLatestExposureSnapshot) (from the 167.1.2 PR C executor, 2026-09-27)
- Phase 167.1.2.1 inserted after Phase 167.1.2: RECONMARKER — a per-key history-reconstructed marker so no key's equity history is lost or skipped (data integrity; routed from the 167.1.2 PR C executor, 2026-09-27) (URGENT)
- Phase 167.1.2.1 edited: edited fields: evidence, success_criteria (criterion 7, the fast-fail race, routed 2026-09-27 from the 167.1.2-12 round-3 silent-failure review)
- Phase 166.4.1 edited: edited fields: evidence, success_criteria (criterion 6: benchmark_comparison must use the D-A interval-matched pairing; routed 2026-09-27 from the 166.4 BENCHALIGN research)
- Phase 169.4 edited: edited fields: success_criteria (criterion 12: the allocations scenario benchmark's innerJoinByDate must use the D-A interval-matched pairing and the day-one rule; routed 2026-09-27 from the 166.4 BENCHALIGN research)
- Phase 167.1.1 edited: routed in: D-13 /compare per-holding metrics need a flow-neutral per-holding source (from 167.1.2 PR C2, 2026-09-29)
- Phase 167.1.2.1 edited: routed in: 8 C2 writer-side residuals from review rounds 1-3 (SFH-05 writer half, single failing key dilution, SFH-R3-02, SFH-R3-07, SFH-08, SFH-09, R2-CR-02 residual, R3-WR-02) (from 167.1.2 PR C2, 2026-09-29)
- Phase 164.9.3.2.1 inserted after Phase 164.9.3.2: ENQ40001: enqueue race-loss 40001 raise, booked by ENQ-SCOPE=enq-sibling
- Phase 164.9.6 inserted after Phase 164.9: SUBSETMAIN (founder 2026-10-03) (URGENT)
- Phase 164.9.7 inserted after Phase 164.9: TRUNCATEREVOKE (founder 2026-10-03) (URGENT)
- Phase 170.3 inserted after Phase 170: OGPUBLIC (founder 2026-10-03) (URGENT)
- Phase 170.4 inserted after Phase 170: ALLOCHOLDINGS (founder 2026-10-03) (URGENT)
- Phase 170.5 inserted after Phase 170: FACTSHEETV2PANELS (founder 2026-10-03) (URGENT)
- Phase 170.6 inserted after Phase 170: DISPLAYPOLISH (founder 2026-10-03) (URGENT)
- Phase 166.5 inserted after Phase 166: COMPUTEDATSTAMP (founder 2026-10-03) (URGENT)
- Phase 170.7 inserted after Phase 170: MYSTRATTABLE (founder 2026-10-02) (URGENT)
- Phase 164.9.6.1 inserted after Phase 164.9.6: SUBSETSHARD: shard the full sql-mutation corpus under the 20-minute cap and let predecessorVerdict tolerate the stale-baseline drift class; founder 2026-10-03, queued after 164.6.6 (URGENT)
- Phase 164.6.6.3.1 inserted after Phase 164.6.6.3: UIPOLISH: 164.6.6.3 split D (items 1, 6a, 6c-6f, 8); founder 2026-10-06 smart discuss D-01 (URGENT)
- Phase 164.6.6.3.2 inserted after Phase 164.6.6.3: WIZARDCODES: 164.6.6.3 split B (items 7, 10, item-0 copy); founder 2026-10-06 D-01 (URGENT)
- Phase 164.6.6.3.3 inserted after Phase 164.6.6.3: FACTSHEETTRUTH: 164.6.6.3 split C (items 2, 3, 4, 5, 6b); founder 2026-10-06 D-01 (URGENT)
- Phase 164.6.6.3 edited: edited fields: scope (narrowed to items 0 and 9), goal, success_criteria; order D-02: 164.6.6.3, .1, .2, .3
- Phase 170.3 edited: re-scoped: OG-card parity moved to 164.6.6.3.3 item 4; 170.6: disclaimer moved to 164.6.6.3.1 item 6a, red em-dash on OG cards moved to 164.6.6.3.3 item 4 (founder 2026-10-06)
- Phase 164.6.6.2.2 inserted after Phase 164.6.6.2: WEALTHRETURNS: Python blends read the stored wealth curve as daily returns (164.6.6.2 CR-01); founder 2026-10-07 own phase, ship BTCNATIVE first (URGENT)
- Phase 170.6 edited: edited fields: success_criteria (routed from the 170.2 phone re-check, founder 2026-10-12)
- Phase 164.6.8 edited: edited fields: success_criteria (WR-02 routed from MT5SCRUB, founder 2026-10-12)
- Phase 166.3.1 edited: edited fields: success_criteria (--force; dropped_key routed from DERIBITWEDGE SC-4, founder 2026-10-12)
- Phase 170.6.1 inserted after Phase 170.6: DISCOVERYPHONE: Discovery phone table (SC-1) and venue label (SC-2), split from 170.6 (founder 2026-10-13, Split in three)
- Phase 170.6.2 inserted after Phase 170.6: COPYPASS: /recommendations copy, D-26 rebuilding-panel copy, /browse example flash, admin kind filter, split from 170.6 (founder 2026-10-13)
- Phase 167.1.2.1.1 inserted after Phase 167.1.2.1: WRITERRESIDUALS split out of RECONMARKER (founder D-01, 2026-10-13)
- Phase 167.1.2.1.2 inserted after Phase 167.1.2.1: HISTORYREADER split out of RECONMARKER (founder D-01, 2026-10-13)
- Phase 167.1.2.1 edited: re-scoped to SC-1..7; SFH-R3-07 and WR-02 recorded CLOSED (founder D-01/D-02, 2026-10-13)
- Phase 167.1.2.1.1 edited: success criterion 9 added: MT5 BTC-unit inception residual routed from NAVBREACH D-08 (founder 2026-10-13)
- Phase 170.6 edited: edited fields: success_criteria (Discovery exchange label vs the connected key's venue, routed from TRADESYNC plan 21, founder 2026-10-13)
- Phase 164.9.8.1 inserted after Phase 164.9.8: PYXDIST: python CI job runs pytest in parallel (founder 2026-10-14: starts after 166.5 COMPUTEDATSTAMP)
- Phase 167.1.1.1 inserted after Phase 167.1.1: BRIDGERETURNS: the Bridge matcher's per-holding returns from the daily mark price (founder decision 167.1.1 D-06)
- Phase 170.1.1 inserted after Phase 170.1: TITLES: every page has its own tab title and a sentence-case heading (founder 2026-10-15, "Split into 3 phases")
- Phase 170.1.2 inserted after Phase 170.1: LABELS: names and readable labels instead of ids and internal values (founder 2026-10-15, "Split into 3 phases")
- Phase 167.1.1.2 inserted after Phase 167.1.1: AUMBASIS: commit sizing counts derivative unrealized P&L not notional; missing P&L stored as missing (founder 2026-10-15)
- Phase 166.5.1 inserted after Phase 166.5: SENTRYTRIAGE — demo-allocator cron warning (QUANTALYZE-Z), worker ReadTimeouts (2B-2G), job-state race (2A, A); founder 2026-10-20
- Phase 170.1.3 inserted after Phase 170.1: NARROWCHARTS: the /allocations equity chart's 400 px floor and clipped SVG axis labels at 390 px (founder 2026-10-20, "Book as a Small Phase")
- Phase 167.2.1.1 inserted after Phase 167.2.1: UPNLVENUES: Bybit/Binance equity read one way on every path; open-position profit neither double-counted nor dropped (founder 2026-10-22, "Book it.")
- Phase 167.2.1.1.1 inserted after Phase 167.2.1.1: NAVMTM: every ingest stores marked NAV incl. unrealized profit plus the unrealized amount; curves use stored marks from storage start (founder 2026-10-22, "remember NAV + unrealized profit")
- Phase 167.2.1.1.1.1 inserted after Phase 167.2.1.1.1: MARKSOURCE: one stated mark rule on every path; the two allocator equity curves agree while positions are open; last-bar uPnL spike gone (founder 2026-10-22, "Or several phases")
- Phase 167.2.1.1.2 inserted after Phase 167.2.1.1: ACCTREBUILD: a Bybit-backed account's past allocation history is rebuilt whole-account or refused; OKX-holding accounts get a 90-day rebuild (founder 2026-10-22, split from UPNLVENUES D-04, "Add an OKX 90-day path", "Split Phases if Necessary")
- Phase 167.2.1.1.2.1 inserted after Phase 167.2.1.1.2: TRADEPAGES: the allocator history rebuild reads every trade page on OKX and Bybit (founder 2026-10-23, from ACCTREBUILD SC-3; data-integrity) (URGENT)
- Phase 194.1 inserted after Phase 194: D04SWEEP: the widened short-track rule on every page outside 194 (founder D-10/D-11, 2026-11-07)
- Phase 203 added (2026-11-07, /gsd-phase add, founder D-17 "book the investigation as a phase"): B3TRUNC, from RESIDCHURN plan 07 (why book b3 carries window_truncated)
- Phase 194.2 inserted after Phase 194: FIGURERESIDUALS: the six figure-gate residuals 194.1's scope did not cover (founder 2026-11-08)
- Phase 194.2 edited: edited fields: goal (added the two Phase 194 browser-UAT extras: tearsheet Equity Curve overflow, 193 vs 192 days of record)
- Phase 204 added (2026-11-10, /gsd-phase add, founder "Eigene Folgephase"): INTROAUTH, security follow-up of 194.2, runs first; tracked text neutral until the fix is live
- Phase 205 added (2026-11-10, /gsd-phase add, founder 2026-11-10 routing): ONEVERDICT, 194.2 R3 WR-01..03
- Phase 206 added (2026-11-10, /gsd-phase add): SESSIONLOOP, 199 R3 WR-01-R3 (proxy signed-in bounce confirms the user with getUser; pre-existing, user-facing)
- Phase 207 added (2026-11-13, /gsd-phase add, founder "Retry button only" after the TODOS prune, PR #1259): RETRYPROP, closes TODOS 196-ERROR-BOUNDARY-UNSTABLE-RETRY-01 (error boundaries read `unstable_retry`, which Next 16.4.2 does not pass)
- Phase 208 added (2026-11-13, /gsd-phase add, founder "Quick UI fixes" after the TODOS prune, PR #1259): UIQUICK
- Phase 209 added (2026-11-13, /gsd-phase add, founder "Error-report leaks" after the TODOS prune, PR #1259): SCRUBLEAKS
- Phase 210 added (2026-11-13, /gsd-phase add, founder "Public factsheet truth" after the TODOS prune, PR #1259): PUBLICTRUTH
- Phase 211 added (2026-11-13, /gsd-phase add, founder "Sync and jobs correctness" after the TODOS prune, PR #1259): SYNCJOBS
- Phase 212 added (2026-11-14, /gsd-phase add, founder FIX NOW triage): WIZTRUTH, the wizard and key screens name the real cause and every remedy they offer can work
- Phase 213 added (2026-11-14, /gsd-phase add, founder FIX NOW triage): KEYFLOW, a key and its draft can never be silently mixed up and every key state has a way out (four founder decisions)
- Phase 214 added (2026-11-14, /gsd-phase add, founder FIX NOW triage): FRESHTRUTH, refresh work and freshness readings match what can actually change (0.3: closed records)
- Phase 215 added (2026-11-14, /gsd-phase add, founder FIX NOW triage): TESTREACH, CI-only: every test guarding money math or error contracts runs and test apps match production
- Phase 216 added (2026-11-16, /gsd-phase add, founder decision 2026-11-15, Option A in 215-CONTEXT.md): CSVSTATUS, a malformed CSV upload answers 422 with recoverable false so the wizard stops offering Retry; auth and scope stay 403, venue blips stay 424
- Phase 217 added (2026-11-18, /gsd-phase add, founder "Book per-server rule"): SERVERRULE, the MT5 server time rule is chosen per broker server, so a UTC-keeping server passes the 155.1 clock guard; trigger: the 2026-11-18 PROD readings (one key on a UTC server measured +0h against +2h, derive failed_final)
- Phase 218 added (2026-11-19, /gsd-phase add, founder "Book a fix: wizard waits (Recommended)"): SELFHEAL, the wizard's MT5 key check pays an owed terminal scrub inline and runs the check in the same request instead of answering KEY_MT5_TERMINAL_BUSY; widened the same day (founder "Fix in Phase 218 (Recommended)") with two resume-banner fixes; trigger: the founder session's first wizard validation after the 217 deploy
- Phase 219 added (2026-11-19, /gsd-phase add, founder "Book a phase (Recommended)"): ACCOUNTEMAIL, the signed-in account shows its email and can change it through Supabase Auth's confirm-by-email flow; trigger: the founder could not tell which email to sign in with
- Phase 220 added (2026-11-20, /gsd-phase add, orchestrator under the standing milestone goal): EXTRACTOR, CI-only; the local-stack extractor accepts `UPDATE OF` auth.users triggers so the baseline re-dump carrying 219's migration can land and main's sql-gate-lint goes green; owns [219-EXTRACTOR-UPDATE-OF]
- Phase 221 added (2026-11-23, /gsd-phase add, founder decisions 2026-11-23, "Book phases: SENTRYSCRUB2, ALERTTRUTH, FLOWKINDS (composite half), DEADLEFTOVERS"): SENTRYSCRUB2, no Sentry event carries PostgREST details or hint from any capture site, and browser captures actually report
- Phase 222 added (2026-11-23, /gsd-phase add, founder decisions 2026-11-23, "Book phases: SENTRYSCRUB2, ALERTTRUTH, FLOWKINDS (composite half), DEADLEFTOVERS"): ALERTTRUTH, Python and SQL error copy and portfolio benchmark labels name the real cause and a channel that exists
- Phase 223 added (2026-11-23, /gsd-phase add, founder decisions 2026-11-23, "Book phases: SENTRYSCRUB2, ALERTTRUTH, FLOWKINDS (composite half), DEADLEFTOVERS"): FLOWKINDS, the composite and flow-source half: every derive and compose path reads the same capital-flow kinds and refuses a malformed or truncated read by name
- Phase 224 added (2026-11-23, /gsd-phase add, founder decisions 2026-11-23, "Book phases: SENTRYSCRUB2, ALERTTRUTH, FLOWKINDS (composite half), DEADLEFTOVERS"): DEADLEFTOVERS, dead SQL, retired job kinds still enqueued and inert plumbing are retired
- Phase 225 added (2026-11-23, /gsd-phase add, founder decision 2026-11-23, "several accounts can use one key. one account should not use the same key several times"): ONEACCOUNTONCE, a user cannot connect the same exchange account more than once, and one account shared across users stays allowed
- Phases 157 and 221-225 moved out of v1.18 into the next milestone (2026-11-23, hand-edit because `/gsd-phase --edit` preserves a phase's milestone; founder decisions "delay 157 into next milestone. Cannot do that now" and, for 221-225, "Move them too (Recommended)"): v1.18 keeps 155, 155.1, 155.2 and 207-220, with 155.2 the only open phase
- Phase 155.2 LIVEPARITY's remaining work moved out of v1.18 into the next milestone (2026-11-23, hand-edit, founder "Move to next milestone: Your broker statements for 155.2, then its Gate B run and final verification."): the broker statements, plans 11-14, the Gate B run, verification and phase complete move; its 13 shipped plans stay recorded as shipped. v1.18 keeps 155, 155.1 and 207-220, all complete
- Phase 201.1 inserted after Phase 201: POLISHRESIDUALS — the residual UI defects found in the 200/201 UAT are fixed (founder 2026-11-12, "One polish phase now") (URGENT)
- Phase 214 edited: edited fields: goal, success_criteria (D11-9 residual added by founder decision 2026-11-14)
- Phase 250 added (2026-11-24, /gsd-phase add, founder ruling 2026-11-24, "R2-02: book a follow-up phase with /gsd-phase (plain add) for a windowed Binance fills read. It must land before USE_RAW_TRADE_INGESTION is turned on for Binance. Fold R2-01 and the BINANCE_PAGE_CAP no-flag item into the same phase's scope."): BINANCEFILLS, a Binance fills read walks every window and never stalls its cursor. Placed in v1.22 by hand: the handler appended it below the v1.22 Progress table with `Depends on: Phase 249` (a v1.23 phase); both were corrected. Number 250 because 242-249 are taken by v1.23.
- Phase 251 added (2026-11-25, /gsd-phase add, founder ruling 2026-11-25): SYNCSTORE, the four 232 OKXTRADES leftovers in run_sync_trades_job; depends on 222
- Phase 252 added (2026-11-25, /gsd-phase add, founder decision 2026-11-25, AskUserQuestion, "Book it in v1.22 (Recommended)"): DERIBITOPTIONS, a Deribit options strategy's published figures are mark-to-market or withheld, never a cash-wallet artefact. It books the fix the diagnosed debug session `deribit-implausible-returns` (mechanism B) named as its next action, now tracked so the phase can cite it. The handler appended the section below the v1.22 Progress table with `Depends on: Phase 250` and a TBD stub; all three were corrected by hand. Number 252 because 251 (SYNCSTORE) was already booked in the 222 worktrees; 251 is carried onto main in the same records PR.
- Phase 155.2 and Phase 157 moved out of v1.22 TRUTH into v1.23 HARDEN: 2026-11-25, hand-edit of ROADMAP.md because /gsd-phase --edit preserves a phase's milestone; founder ruling in chat, "We will Move 157 and 155.2 into the next milestone". Their sections, Progress rows and 10 requirements (MT5-07..10, MT5-15, MT5-GOAL-01, FCONF-01..04) move to v1.23; v1.22 holds 22 phases (10 complete) and 71 requirements, v1.23 12 phases and 45. The 155.2 freeze window still binds v1.22's number-moving phases until 155.2 plan 12's recapture actually runs.
- Phase 253 added (2026-11-26, /gsd-phase add, founder ruling 2026-11-26 "ship Phase 250 now ... The Binance switch stays off until that phase closes"): BINANCECURSOR, the [250-BINANCE-STOP-BELOW-CURSOR] re-read gap, its predicate and its short-lived signal; an RPC change, so a migration; depends on 250. The handler appended the section below the v1.22 Progress table with `Depends on: Phase 252`, a placeholder goal and a TBD stub; all were corrected by hand, and `TODOS.md` `[250-BINANCE-STOP-BELOW-CURSOR]` now names Phase 253 as owner.
- Phase 254 added (2026-11-26, /gsd-phase add, founder ruling 2026-11-26 "Exempt it, book for v1.23"): OPENINGDEPOSIT, a deposit dated exactly the day before a key's first return is that key's opening deposit on every venue, by a narrow opening-run exemption in `replay_key_equity`, not by widening `FULL_HISTORY_VENUES` (shared with the D-13 zero-start checks). Source: an allocator book's `out_of_window_flow` is a Bybit key's opening deposit dated one day before its first return. The handler appended it to v1.22 with `Depends on: Phase 253`, a placeholder goal and a TBD stub, and churned `state.json` statuses; the section, bullet and Progress row were moved to v1.23 HARDEN by hand, the goal written, and `state.json` reverted.
- Phase 255 added (2026-11-26, /gsd-phase add, placed in v1.23 HARDEN by hand as 254 was; founder ruling 2026-11-26 "Keep it on, fix records"): NULLANCHOR, the v1.23 owner of `[253-NULL-COLUMN-ANCHOR-ALL-VENUES]`, live today on OKX, Bybit and Deribit because `USE_RAW_TRADE_INGESTION` is on in PROD
- Phase 256 added (2026-11-27, /gsd-phase add, placed in v1.23 HARDEN by hand as 254 and 255 were; founder ruling 2026-11-27 "USD before 11-15, BTC after"): OKXUNITSWITCH, an OKX account that moves from USDT into a coin is reported in USD up to the switch and in that coin after it, on every surface, and its frozen derives recover. Reverses part of 232-03's VREAD-06.
- Phase 257 added (2026-11-27, /gsd-phase add, placed in v1.23 HARDEN by hand as 254 to 256 were; founder ruling 2026-11-27 "Fix both in a follow-up (Recommended)", raised by the Phase 255 close): SEEDHOLD, the v1.23 owner of `[253-CRON-MOVES-SEED-WHILE-BOUND-RPC-DOWN]` and `[255-BYBIT-DEADLINE-NO-PROGRESS]`. While the bound RPC is down the cron cannot move a strategy's seed past an unrecorded span, and a Bybit fills read that hits its deadline records a read-through mark (last complete 7-day window) so the next run continues from there.
- Phase 258 added (2026-11-27, /gsd-phase add, placed in v1.23 HARDEN by hand as 254-256 were; 257 is held by the open records PR #1399; founder ruling 2026-11-27 "Push to main directly"): REDUMPDIRECT, after a PROD migration apply the baseline re-dump commits straight to main with no PR and no approval. CI-only. Overrides 164.9.5 D-13 and D-23.
- Phase 260 added (2026-11-27, /gsd-phase add, placed in v1.23 HARDEN by hand as 254 to 257 were; CI-only, so outside the in-flight cap; 258 and 259 are booked on their own phase branches, so `phase.add` minted 260): CIHEADROOM, `ci.yml` back under GitHub's workflow file size limit with headroom, plus a size gate outside `ci.yml`, from Phase 243's measurement that PR #1405 at 512,355 bytes got a zero-job CI run
- Phase 228 KEYANSWERS and Phase 230 MT5NIGHTLY moved out of v1.22 TRUTH into v1.23 HARDEN: 2026-11-27, hand-edit of ROADMAP.md because /gsd-phase --edit preserves a phase's milestone; founder ruling in chat, "let's then move 228 & 230 to the next milestone and after 252 close the current one and start the next one". Their sections, Progress rows and 4 requirements (CONN-02, CONN-04, MT5D-02, MT5D-03) move to v1.23; v1.22 holds 21 phases (20 with verification passed, 252 open) and 67 requirements, v1.23 holds 49. Both keep their human items: 228's live reconnect with a changed investor password, 230's seven clean nights and the capture and replay. The close of v1.22 after 252 is not part of this move.
- Phase 285.1 inserted after Phase 285: ANONGRANTS — anonymous viewers can no longer read dollar-valued analytics columns or the exposure arm of the lazy-metrics function (founder ruling 2026-12-10 'New phase before 286', from Phase 283 KL-283-01) (URGENT)

### Decisions

<!-- ⛔ HEADING IS LOAD-BEARING — do NOT re-add a parenthetical suffix here.
     gsd-sdk `state.add-decision` matches /###?\s*(?:Decisions|Decisions Made|Accumulated.*Decisions)\s*\n/i
     and appends to the FIRST match. With "### Decisions (requirements-time, ...)" it matched
     NOTHING, so the verb returned "Decisions section not found in STATE.md" on every call and
     every decision an executor tried to record was silently dropped. Diagnosed 2026-08-09.
     The sibling "### Decisions (execution-time, Phase N)" headings below are fine — only the
     FIRST match is used as the append target, and they are historical archives. -->

*(execution-time, Phase 168 DRBOPTIONS — plan 02, 2026-09-26)*

- **D-168-02-A — `assignment` is APPENDED to `_SIBLING_TYPES`** (after delivery/settlement/trade), so the existing census rendering order is unchanged and the next unknown-type refusal (likely `exercise` or `expiry`) reports whether an assignment co-occurred. `_SHAPE_FIELDS` gains only `commission` and `position` (a fee and a signed size; no identifier). Both neutered RED.
- **D-168-02-B — the historical Phase-82 section comment in `tests/test_deribit_txn.py` that describes PRE-FIX code as summing option `trade`/`delivery` premium is kept verbatim**: it describes code as it was, not today's option book, and rewriting it would falsify lineage.

*(execution-time, Phase 168 DRBOPTIONS — plan 01, 2026-09-26)*

- **D-168-01-A — the co-occurrence guard fires on EVERY `assignment`, regardless of `change`** (plan must_haves, overriding RESEARCH's nonzero-only recommendation): deciding by size would be a magnitude rule, which D-01 forbids. Pinned by ZERO-CHANGE-STILL-GUARDED, neutered RED.
- **D-168-01-B — the guard's self-skip is by IDENTITY (`other is row`), not equality**, so two equal-but-distinct rows still contest each other. The refusal phrases are module constants (`_ASSIGNMENT_CONTESTED_PHRASE`, `_ASSIGNMENT_UNNAMED_PHRASE`) that the tests import; each appears once in `services/deribit_txn.py`.

*(execution-time, Phase 167.1 AUMTRUST — plan 06, the release, 2026-09-24)*

- **D-167.1-06-A — the release is v0.89.0.0 (second segment), on the orchestrator's direction for a user-facing disclosure.** The plan named a third-segment bump (0.88.1.0 at today's main); recorded as a deviation in `167.1-06-SUMMARY.md`.
- **D-167.1-06-B — plan 05's handoff line "a dropped holding whose key is missing from the key list is named by no part" is NOT a current limit.** Review round 3 WR-01 fixed it; the CHANGELOG lists the unknown-status excludes clause under Added instead.

*(execution-time, Phase 167.1 AUMTRUST — plan 05, D-06 (b) and the D-18 reopen, 2026-09-24)*

- **D-167.1-05-A — D-06 = (b) and D-18 REOPENED are the FOUNDER's answers (2026-09-24, recorded in `5d62a1a60`), not executor inferences.** The D-18 reopen was a founder-directed scope addition to plan 05.
- **D-167.1-05-B — State C: at live ≤ 0 the "Required to size and commit." hint names the live total and nests the one marker.** "The live-holdings total is -$X, which <clause>." is the State B construction. State 7 (manual, live ≤ 0) stays absent because nothing on screen contains the live total.
- **D-167.1-05-C — the shared noun is said once only when both sides are plain amounts of the untrusted set.** With an unknown-status part or an "(… unavailable …)" count, each side keeps its own noun, so the count is never misattributed.

*(execution-time, Phase 167.1 AUMTRUST — plan 04, premise corrections and the interim byte-identity gate, 2026-09-24)*

- **D-167.1-04-A — the ROADMAP D-03 correction is dated to plan 04's measurement, not stated as a standing fact.** It says `queries.ts`, the commit route, `supabase/` and `analytics-service/` WERE byte-unchanged when plan 04 measured them and names plan 06 as the re-measure, because plan 05 option (b) edits source.

*(execution-time, Phase 167.1 AUMTRUST — plan 03, State B and the marker's absence states, 2026-09-24)*

- **D-167.1-03-A — the plan's drill 2 (drop the on-screen conjunct from `showUntrustedMarker`) cannot bite, and the source was left unchanged.** Each render site carries its own placement gate (`fieldShowsLive` for State A, `overrideNoteShowsLive` for State B), so that conjunct is redundant at render. Substitute drill 2b neutered `fieldShowsLive`'s `liveHoldingsSum > 0` half and turned state 4 RED. ⚠️ For plan 05: a new site reading `showUntrustedMarker` needs its own placement gate.

*(execution-time, Phase 167.1 AUMTRUST — plan 02, the Open Positions footer qualifier, 2026-09-24)*

- **D-167.1-02-A — the Open Positions footer pass calls `isUntrustedKeySyncStatus` directly, not `untrustedKeyChipLabel(...) !== null`.** The footer needs membership, not a label; both go through the same predicate, and the plan allowed either.
- **D-167.1-02-B — the plan's acceptance grep for a status equality reads 1, not 0, and the one hit was left alone.** It is the pre-existing Phase 167 comment recording the removed equality, and it already read 1 at the plan's base; no code equality exists.

*(execution-time, Phase 167.1 AUMTRUST — plan 01, the State A marker and the single-pass summary, 2026-09-24)*

- **D-167.1-01-A — `capitalizeFirst` is a module-level helper beside `buildUntrustedAumClause` in `ScenarioComposer.tsx`.** No capitalize utility exists in `src/lib` or `src/app`. The builder keeps its lower-case clause so plan 03 can nest the same clause in the override note without a second wording.
- **D-167.1-01-B — the "Required to size and commit." hint keeps its own condition. Only the override note reads the hoisted `overrideNoteShowsLive`.** The plan names only the override note for the rewrite, and changing the hint as well would be a change the plan did not ask for.

*(execution-time, Phase 164.1.1 PROBERCADENCE — plan 05, the go-live runbook and the disposed residual, 2026-09-18)*

- **D-164.1.1-05-A — the runbook's criterion-5 residual reference was written as a placeholder in task 1 and filled in by a separate, third commit (task 3), rather than folded into task 1.** This repository has a measured incident (T-164.1.1-23) of a scope amendment touching one file while the refused claim went on standing in the others; making the two-surface reachability (`TODOS.md` + the runbook) its own verified, committed act is the mitigation itself, not ceremony.
- **D-164.1.1-05-B — a fifth prober arm reading the observer's own recency was considered and explicitly rejected as the fix for criterion 5, not merely left undone.** The prober shares GitHub Actions' own unreliability (the 27% delivery rate this whole phase's premise rests on), so a GitHub-hosted watchdog cannot close a gap in a scheduler GitHub itself might have dropped the watchdog's own run for — the same reasoning `164.1.1-CONTEXT.md` (CTX-02) already applied to the prober's own contact-write design.
- **D-164.1.1-05-C — no literal `db push` / `db reset` / `--project-ref` / `--db-url` substring appears anywhere in the runbook, including inside its own prohibition sentences.** The plan's automated `<verify>` greps for those exact substrings; a warning that quotes the forbidden command verbatim would defeat its own gate. Phrased instead as "this checkout's linked CLI performs no write anywhere in this runbook."

*(execution-time, Phase 164.5.1 CRONREPOINT — plan 08, Wave B go-live runbook + P3-C repair, 2026-09-16)*

- **D-164.5.1-08-A — the dead-column repair closed the WHOLE class, not just the named P3-C instance.** `compute_jobs.completed_at` does not exist; the same dead reference also appeared in `ledger-refresh-go-live.md`'s "Watching it" duration expression and its "Rollback, part 2 — Detect" LATERAL query — the two places an operator reaches for during an incident. All four sites repointed to `updated_at` in one task, with a dated explanatory sentence beside each.
- **D-164.5.1-08-B — the `duration` expression's meaning changed on repoint and is stated, not silently relabeled.** `completed_at - claimed_at` was work duration; `updated_at - claimed_at` is time-since-last-touch, a proxy meaningful only for a `done`-status row — the runbook says so in one clause rather than presenting it as an exact completion duration.
- **D-164.5.1-08-C — the ledger fan-out's all-candidates-failed branch (per-candidate `EXCEPTION WHEN OTHERS`) is unreachable while dormant.** Fabricating a real PROD enqueue failure to exercise it on funded strategies was considered and rejected as an invented-failure-state. Exercised instead via a mandated manual first invocation (reading the interactive `NOTICE`/`WARNING` panel, which `cron.job_run_details.return_message` never surfaces) plus an explicit code-read confirming the handler cannot leak the advisory lock or abort the tick — recorded as a code-read if no `WARNING` fires, not mistaken for a live exercise.
- **D-164.5.1-08-D — P3-C is referenced from the new go-live section, never pasted a third time.** The plan's own must_haves forbid a third copy that can rot independently of the other two; Step 3 points at `ledger-refresh-go-live.md` § P3 Part C by section reference.

*(execution-time, Phase 164.5.1 CRONREPOINT — plan 05, worker retry seam, 2026-09-16)*

- **D-164.5.1-05-A — only the two named call sites were converted; both legacy-claim fallback calls stay on the fail-fast `db_execute`.** Verified with a source-scan acceptance criterion asserting exactly 2 `db_read_with_retry(` sites in `main_worker.py`. The legacy call is a last resort that must fail fast, not spend a second retry budget on an already-failed tick.
- **D-164.5.1-05-B — anti-vacuity ran THREE levers, not two.** Levers 1 and 2 neuter each call site's retry back to `db_execute` and each reddens exactly its own two tests. Lever 3 neuters the SHARED `_is_gateway_timeout` predicate to a dynamic-dispatch mutant (hard-coded `return True`) rather than deleting or renaming it, proving the 42883-narrowness assertion (invocation count == 1) detects a genuine behavior widening rather than merely the presence of a name or string literal.
- **D-164.5.1-05-C — the new test class name (`TestWorkerGatewayTimeoutRetry`) does not itself contain the literal substring "gateway_timeout", but every method name does.** Verified empirically before writing the tests (`pytest -k gateway_timeout --collect-only` against plan 02's own `TestGatewayTimeoutCalibration`) that `-k` matches via full node-id substring, so method-name coverage is what actually matters for the plan's `-k gateway_timeout` verify command.

*(execution-time, Phase 164.5.1 CRONREPOINT — plan 04, repoint pre-flight, 2026-09-16)*

- **D-164.5.1-04-A — `preflightCronRepoint` reads the committed manifest FIRST, unlike the live `cron-drift` arm, which reads it LAST so a bad oracle never silences its PROD-side credential scan.** This verb has no credential scan of its own to protect — it is a single yes/no gate — so refusing immediately on an unreadable oracle is the simpler, more honest order, and matches the plan's own task 1 action text.
- **D-164.5.1-04-B — the self-test's own anti-vacuity source-scan anchor self-matched its own scenario text, on two successive attempts.** `indexOf("export async function preflightCronRepoint")`, then `indexOf("export async function captureManifest")`, both found the SCENARIO'S OWN quoted literal first (the scenario runs earlier in the file than either real declaration and names both functions repeatedly). Fixed by anchoring off the preceding `captureManifest` export, built via `["export async function ", "captureManifest", "({"].join("")` so the searched phrase never appears as a contiguous literal in the scenario's own source bytes — only the real declaration can match.
- **D-164.5.1-04-C — the two tasks were committed as genuinely separate, non-overlapping diffs despite both touching `scripts/prod-prober/run.mjs`.** Task 2's additions (the self-test scenario, `SELF_TEST_SCENARIOS` bump) were temporarily reverted, Task 1's acceptance criteria re-verified in isolation, then committed; Task 2's changes were re-applied, re-verified (self-test 81/81, vitest 87/87), and committed separately — preserving per-task atomicity even though the plan's own task 1 acceptance criteria explicitly defer the "no write call" proof to task 2's calibration.

*(execution-time, Phase 164.5.1 CRONREPOINT — plan 03, gateway-ceiling migration + static gate, 2026-09-16)*

- **D-164.5.1-03-A — Corrected a self-contradiction between Task 1's acceptance criteria (zero raw-text occurrences of the `prod-body-ack`/`APP-GUC-LINEAGE` tokens) and its own action prose (which spelled both repeatedly).** Resolved under Rule 1: extended the same "describe, don't spell" hygiene the plan already mandated for the schedule-registration verbs to these two tokens as well, since the acceptance criteria and Task 2's static gate are the actual verifiable contract.
- **D-164.5.1-03-B — the superseded `prod-body-ack` pragma count was MEASURED at HEAD (6 across 4 files: 1+2+1+2) rather than transcribed from the ROADMAP's "three" beside four named files.** Per-file breakdown and the measurement date are carried in the new migration's header.
- **D-164.5.1-03-C — the vitest gate's string-concatenation-fold regex omits the ES2018-only `s` (dotAll) flag present in the shape of the Python original, since this repo's `tsconfig.json` targets ES2017** (confirmed by a real `tsc --noEmit` error during verification). No semantic change — the character classes used never rely on `.` matching a newline.

*(execution-time, Phase 164.5.1 CRONREPOINT — plan 02, fail-closed kill switch tracer, 2026-09-16)*

- **D-164.5.1-02-A — async tri-state kill switch (ENABLED/DISABLED/UNAVAILABLE) with a named retry seam beside `db_execute`; TTL cache invalidates rather than caches on failure.** Closes Sentry `QUANTALYZE-1D` (fail-open kill switch); the async structural fork CONTEXT.md left open was answered exactly as the plan's own objective directs (`_engine_is_enabled`/`_engine_is_enabled_cached` become `async def`, `db_read_with_retry` wraps `db_execute`), not re-derived. Proven by an injected neuter/observe-RED/restore for both safety levers (the disposition and `_is_gateway_timeout`'s wire-type predicate) — each neuter PROVEN applied via diff against a `cp` byte backup before the RED was believed, restored and PROVEN byte-identical via `cmp`.
- **D-164.5.1-02-B — real test-surface count measured and reported plainly: 36 `_engine_is_enabled` references (33 `monkeypatch.setattr` + 3 direct calls), not the plan's ~23 estimate.** All 36 converted; a repo-wide grep confirmed only the 4 files this plan's frontmatter lists carry any reference.
- **D-164.5.1-02-C — `pytest-timeout` was NOT installed (Rule 3's package-install exclusion) to satisfy task 3's `--timeout=600` verify flag.** Substituted an OS-level `timeout` shell wrapper for the identical safety property; both full-suite runs (task 3 and the plan-level coverage verification) reported `0 failed`.

*(execution-time, Phase 164.5.1 CRONREPOINT — plan 01 TODOSFANOUT, 2026-09-16)*

- **D-164.5.1-01-A — the criterion-6 scope amendment held: only the `reason:` string in `lint-app-guc.mjs`'s `LINEAGE_ALLOWLIST` was edited, never the applied migration files.** `occurrences: 4` and `successor:` for the `20260408215026` entry stayed byte-identical, verified by grep before and after; `--self-test` and the corpus scan both stayed green at 0 findings. `git status --porcelain -- supabase/` was empty at every task boundary.
- **D-164.5.1-01-B — the new redirect uses the literal `Phase 164.5 item 7` (no parens), distinct from the pre-existing `Phase 164.5 item (7)` phrasing, so both spellings coexist at each of the four sites and a grep for either lands on the same result set.**

- **D-164.6.4-W3-A — ⭐ the three plans ran CONCURRENTLY in harness worktrees, and it was PROVEN before it was trusted.** A read-only probe measured the worktree HEAD equal to the orchestrator HEAD (`c29a7dd6`) with both wave-2 modules present, because `gsd worktree base-check` degrades to sequential on a HARDCODED `effectiveBaseRef === 'head'` assumption it never measures. All three branches forked from `c29a7dd6`, touched DISJOINT files (verified: `git diff --name-only` intersection EMPTY), and merged with zero conflicts.
- **D-164.6.4-W3-B — ⛔ `record-dispatch-isolation` NULLED the sentinel's `harness_flag` and BLOCKED the first dispatch, reporting it as an unreadable `.planning/config.json`.** The config was present, readable and valid; `resolveRegistryIsolation` answered correctly on its own. `query dispatch-isolation` writes the flag as a side effect and `record-dispatch-isolation` does not — calling the second AFTER the first is purely destructive. Diagnosed by reproducing the guard's own state resolution rather than believing its message, and the three dispatches were dry-run through `evaluateDispatch` before any was spent.
- **D-164.6.4-W3-C — ⭐ the shared predicate's `required_names` had a REAL HOLE, found by neuter C5 reading GREEN, and it was repaired at INTEGRATION rather than mid-wave.** `required not in ast.dump(guard.body)` is a substring test, and `ast.dump` serialises string literals — so `globals()["run_mt5_session_monitor_tick"]()` satisfied a gate that exists to prove the tick is CALLED. Plan 03 closed it at its own consumer and deliberately NOT in `tests/test_mt5_relogin.py`, because plan 04 was importing that file concurrently from another worktree. The orchestrator tightened it to resolve an actual `Name`/`Attribute` reference (`156ace02`) and CALIBRATED the repair: reverting to the substring form reds the new test, and the control is the real heal source, not a synthetic body. ⚠️ Deletion alone cannot separate a real check from that fake one — it bites on both.
- **D-164.6.4-W3-D — ⚠️ `analytics-service/.venv` DOES NOT EXIST inside a harness worktree, and all three executors hit it independently.** It is gitignored, so a worktree is a checkout of tracked files only. The plans' literal `.venv/bin/python` is a DEAD PATH there, and it fails in the worst way: `no such file or directory` on stderr while an enclosing `echo`/pipeline exits 0 — a verify leg reads GREEN having run nothing. Each resolved it the same way: the main checkout's interpreter by absolute path with cwd inside the worktree, imports confirmed to resolve to worktree sources via `pytest.ini`'s `pythonpath = .`. ⛔ No per-worktree venv was created (the dependency set would no longer be the one the gates were measured against) and no symlink (`.gitignore`'s `*.venv/` would have surfaced it as untracked at integration).
- **D-164.6.4-W3-E — a second calibration hole of a DIFFERENT shape: a neuter applied to the WRONG OCCURRENCE reds loudly while measuring nothing.** `.eq("status", "running")` occurs twice; occurrence 0 is the SELECT's filter in `_read_open_rows`, not the UPDATE's compare-and-set. Cut there it redded six unrelated legs while proving nothing about the guard. Re-cut at occurrence 1 it reds exactly the supersede-cannot-overwrite test. Both are kept. Companion to a THIRD (plan 05's N10): an account-bracket claim drove only the `-6` path, exercising the code check's TRUE side twice and its FALSE side not at all, so `if False:` left everything green — closed with an IPC-fault third arm.
- **D-164.6.4-W3-F — plan 03 found its own plan's PREMISE wrong and did not bend the code to satisfy the sentence.** The plan asserted the LOOP reads the kill switch; measured, the TICK does. The loop was given the names it actually owes rather than moving the switch read. Stronger than the plan anticipated: ALL NINE P-inner mutants pass P-outer clean, now gated so P-inner cannot be mistaken for a duplicate and deleted.
- **D-164.6.4-W3-G — ⛔ `state.update-progress` / `record-session` / `record-metric` were NOT RUN, on the THIRD consecutive measurement of the same clobber.** Plans 01 and 02 each ran them and reverted the output. `roadmap.update-plan-progress` WAS run and was CLEAN — exactly four intended edits (`2/5` → `5/5` plus three checkboxes), zero collateral, consistent with its record. The distinction is the `progress:` block recomputed DOWNWARD from local disk, which under-reports phases whose artifacts the `-pr` filter strips.
- **D-164.6.4-W3-H — ⚠️ RECORDED, NOT FIXED: a persistently failing interval WAIT would spin the loop hot.** Believed unreachable (`_env_float` never raises, `Event.wait()` does not raise) but NOT PROVEN, and both available remedies — a bare `asyncio.sleep`, or a `break` — are forbidden by plan 03's own rules. It needs a design decision, not an in-plan auto-fix. Plan 03 correctly declined to append it to `.planning/WINDOWS.md` or `deferred-items.md`, both shared across the three concurrent executors. ⛔ Owed a named phase via `/gsd-phase --edit` before this phase ships.
- **D-164.6.4-W3-I — ⚠️ A4 REMAINS OPEN and cannot be closed from here.** No Python has ever written to `public.cron_runs`, so the first production row must be read back after deploy. Plan 04 declined to simulate it green.

*(execution-time, Phase 164.6.4 — MT5KEEPALIVE plan 02, 2026-09-15)*

- **D-164.6.4-02-A — the superseded close is a COMPARE-AND-SET, and a read-then-branch was REFUSED as the fix.** The `status='running'` predicate lives in the UPDATE itself, so a superseded close is a no-op against an already-closed row. Under the two-container Railway overlap this design exists to tolerate, container A closes a row GENUINELY (`close_is_measured: true`) and container B — already mid-open on a read taken BEFORE A's write — stamps `false` over `true`; the successor's `close_is_measured` filter then EXCLUDES a genuinely measured episode. MEASURED on a harness: unguarded the lifetime dataset came back `[]`, guarded `['R']`. ⚠️ Reading first and branching in Python does NOT fix it — the interleave is between the read and the write.
- **D-164.6.4-02-B — the recorder's `global` was EXTRACTED rather than the shared never-raises predicate WIDENED to tolerate an `ast.Global`.** `record_mt5_session_reading` needed the stamp; a `global` beside the `try` is a SECOND top-level statement and correctly redded the predicate that also polices `heal_mt5_terminal_session`. Weakening a gate for a declaration would have cost the heal its own strictness, so the stamp moved into `_stamp_reading_and_measure_gap()` with a ⛔ comment forbidding the inline "simplification".
- **D-164.6.4-02-C — `_env_float`'s OUT-OF-RANGE message body was made caller-neutral too, not only its prefix.** The body described the BUDGET's hazard ("expires MID-round-trip", "on EVERY boot") and `_env_float` is now also the DETECTION CADENCE's reader, whose out-of-range hazard is the opposite shape (ticks overlapping). ⛔ A SENTENCE correction; the throttle, the names-only rule and the fault classes are byte-unchanged. ⚠️ MEASURED correction to the plan's own arithmetic: there are SIX module-scope configuration messages, not seven — the port message IS one of the two gateway-endpoint messages.
- **D-164.6.4-02-D — `from main_worker import SHUTDOWN` is imported INSIDE the loop's guard.** It avoids a `services/` → root-module import edge, and it CONTAINS an import fault instead of letting it reach `_crash_handler` — the same argument `mt5_relogin`'s own record makes about an unguarded module-scope read aborting uvicorn startup under `restartPolicyType ON_FAILURE x3`.
- **D-164.6.4-02-E — ⭐ the CALIBRATION FOUND FOUR REAL HOLES, which is why it is not a formality.** Each read GREEN on its first pass, i.e. each was a gate that could not fire: (1) a `limit 1` read did not red, because `_open_row`'s invariant-restoring loop closed the orphan anyway — the case it actually loses is a NEWEST row needing NO transition; (2) `status` following the new READING rather than the run was invisible, because no test superseded-closed an AUTHORIZED run; (3) the loop's OUTER containment guard was never exercised, because the raising-tick test fails the TICK and the per-tick guard catches it first — so the inner property was measured twice and the outer one not at all; (4) the rejected-cadence assertion drove only ONE of `_env_float`'s two fault classes, so a neuter putting "mt5 boot heal" back into the out-of-range message read GREEN. All four are now gated by named assertions.
- **D-164.6.4-02-F — ⚠️ `state.update-progress` and `state.record-metric` were RUN and their output REVERTED on a MEASURED clobber, for the SECOND consecutive plan.** Both recomputed `progress:` from local disk and UNDER-reported it (completed_phases 20→14, total_plans 171→151, completed_plans 166→142, percent 54→37 — the documented `-pr`-filter under-count), re-quoted `gsd_state_version`, moved `current_phase`, and injected **92 blank lines**. The metric ROW each produced was correct and was hand-applied. `roadmap.update-plan-progress 164.6.4` was CLEAN (exactly 2 lines: `**Plans:** 1/5 → 2/5` and the plan-02 checkbox) and was KEPT. `state.advance-plan` again refused with `ambiguous_position_phase` and wrote NOTHING — pre-existing and self-documented; ⛔ deliberately not "resolved" as a side effect of an unrelated plan.

*(execution-time, Phase 164.6.4 — MT5KEEPALIVE plan 01, 2026-09-15)*

- **D-164.6.4-01-A — `_raise_last` takes a KEYWORD-ONLY `credentials` TUPLE, and the shape is what makes the derived gates behave.** A `password` parameter would have made the method RESIDUAL (a gate asserts that set is EMPTY with the message "EXTEND THE DRIVER", which is not extendable for a method that makes no transport call); a POSITIONAL `(login, password, server)` triple would have made it DRIVABLE, and the driver would then demand a credential-carrying transport call it does not have. The tuple is NEITHER, correctly: the gates' class is "methods that hand a credential to a transport call", and `_raise_last` hands credentials to nothing — it formats. Keyword-only so a positional slip at any of the EIGHT call sites is a `TypeError`, not a silent mis-bind. ⛔ No credential is cached on the client.
- **D-164.6.4-01-B — the `removeprefix` unwrap in `initialize_with_credentials` was DELETED, not kept alongside the fix.** With the shared site redacting, the MT5 code survives BY CONSTRUCTION rather than by stripping a typed prefix whose own comment admitted it degrades to a no-op if the message format changes; and `Mt5SessionAbandoned` (D-42) now escapes untouched structurally, because there is no longer a `catch` that could absorb it. The narrow `except Mt5ClientError` existed to make that structural — deleting the whole catch reaches the same guarantee more cheaply.
- **D-164.6.4-01-C — the criterion landed as a STRENGTHENING of the signature-derived gate, never as the deletion of a pin.** The gate that asserted the disclosure became the gate that asserts the symmetry, and the transport gate was widened to `sorted(_DRIVABLE) × {raise, falsy}` with the scenario DERIVED. A third credentialed verb written later is fenced on both arms for free.
- **D-164.6.4-01-D — STATE.md's five dated log occurrences of the booked item were closed by APPENDED dated addenda, not by rewriting the entries.** Rewriting a dated record to read CLOSED falsifies what was true on its date. The requirement the plan protects — zero occurrences left claiming the item is open — is met and measured (ROADMAP 4 lines/4 occ, STATE 5 lines/6 occ, both unchanged after; TODOS 0).
- **D-164.6.4-01-E — ⚠️ `state.update-progress` and `state.record-session` were RUN and their output REVERTED on a MEASURED clobber.** Both recomputed `progress:` from local disk and UNDER-reported it (completed_phases 20→14, total_plans 171→151, percent 54→37 — the `-pr`-filter under-count), re-quoted `gsd_state_version`, moved `current_phase`, and injected **92 blank lines**. The clobber is common to EVERY STATE writer, not to one verb. `roadmap.update-plan-progress 164.6.4` was clean (2 lines: `**Plans:** 1/5 plans executed` and the plan-01 checkbox) and was KEPT. `state.advance-plan` refused with `ambiguous_position_phase` and wrote NOTHING — a pre-existing, self-documented condition of the Current Position section, left untouched here rather than "resolved" as a side effect of an unrelated plan.

*(execution-time, Phase 164.8.3 — PROBERAUTH plan 04, 2026-09-13)*

- **D-164.8.3-04-A — the tmp-dir mutant is loaded by a CHILD Node process, not by `await import()`, and NOT by relocating it somewhere Vite can resolve.** Both import shapes were MEASURED failing under vitest and both messages are quoted at the call site. The tempting remedy — put the mutant where the module runner can see it — means putting it in the working tree, which is the single thing this idiom exists to avoid and the origin of the `git checkout --` hazard. `execFileSync(process.execPath, …)` is also the stronger claim: the mutant is parsed and linked by the SAME Node that runs the real arm in CI, with no bundler anywhere in the path.
- **D-164.8.3-04-B — a difference check is NOT a sufficient precondition on a mutant.** `expect(mutant).not.toBe(original)` cannot distinguish a branch-sized excision from one whose block terminator matched far past the branch; both differ, and both leave the falsifier green. The builder therefore also asserts the anchor is GONE and that the byte delta is under 1200 (measured 630), and pins that `arms/mt5.mjs` still carries ZERO `import`/`require` — the property that makes a standalone mutant possible at all, so a future dependency reveals itself by name.
- **D-164.8.3-04-C — each lever's SECOND failure is CORROBORATION, never a second control.** Both levers also reddened self-test scenario 75/80 (the criterion-2 row/remedy check). Counting those as independent would be precisely the "one RED credited to N controls" failure this plan exists to remove, and it is the reason the durable half is three separate `it()`s rather than one.
- **D-164.8.3-04-D — the two lever transcripts are recorded as PROSE with their limit stated, not as an assertion.** Nothing in CI re-runs an on-disk neuter, so any gate over the record can only prove the RECORD exists — not that it was observed. That asymmetry is written at the block rather than left to be inferred, and it is the argued reason the falsifier carries the re-running half.
- **D-164.8.3-04-E — `#753` got NO fabricated requirements row.** MEASURED at HEAD: `grep -c '753' .planning/REQUIREMENTS.md` -> `0`, exit 1. `#753` is a GitHub issue id, not a v1.20 requirement id, so `requirements.mark-complete` was not forced against an id with no checkbox. The state is reported in the SUMMARY instead; inventing a traceability row would be the same defect class this phase exists to remove.

*(execution-time, Phase 164.8.3 — PROBERAUTH plan 01, 2026-09-13)*

- **D-164.8.3-01-A — `mt5-terminal-error` KEEPS its name AND its lookup-table remedy (assumption-delta `no-change`).** It is a RESIDUAL bucket whose noun is already correctly non-specific — *"the bridge answered and the terminal is the problem, cause not enumerated"* — and pluralising the enumerated set does not change what the residue is. Its lookup instruction is CORRECT advice for a genuinely unenumerated code such as the `-2` that `init-false-other.txt` carries. Only its enumeration sentence widened, from *"neither -10004 nor -10005"* to the three enumerated codes. ⛔ A FOURTH code earning its own kind is what would force a promote; at that point the enumeration should be DERIVED from the branch set rather than hand-typed.
- **D-164.8.3-01-B — branch `(6b)` sits ABOVE branch (8), never below it.** Branch (8) is the unguarded tail, so anything placed under it is dead code that nothing at review time would name. The `-6` branch guards between the `-10005` branch and the `probe.initialize === true` branch.
- **D-164.8.3-01-C — the `run.mjs` roster prose was NOT bumped to "ALL TWENTY-ONE KINDS WERE REGISTERED UP FRONT".** The plan said *"correct both numerals"*, but that sentence is a HISTORICAL claim about plan 01 and the twenty-first was not registered then; bumping it literally would have shipped a prose lie into the file whose whole argument is that prose must not drift from what was measured. The live-count half was corrected to twenty-one and a separate ⚠️ paragraph records that `mt5-not-authorized` landed in 164.8.3 with its fixture, remedy, `KIND_ASSERTIONS` entry and both counters in the SAME commit. Recorded as a deviation in the SUMMARY.
- **D-164.8.3-01-D — the scenario count is MEASURED, never derived.** The plan predicted 78 → 79 from the +1-`red:`-row rule and instructed that the RUN wins on disagreement. The run's own tail assertion printed `79 header(s) printed, SELF_TEST_SCENARIOS is 79`; the two agreed, and 79 is recorded as what the run counted rather than what the rule predicted.
- **D-164.8.3-01-E — criterion 8's pin counts MATCHES with comment lines filtered, and ALSO asserts the UNFILTERED count is 3.** The workflow's own 20-line argument quotes the idiom it mandates, so an unfiltered gate would be satisfied by prose. Asserting both numbers makes the filter a measured reading rather than an unexamined formality.
- ⛔ **`state.record-metric` and `state.add-decision` BOTH clobbered `STATE.md` on 2026-09-13** — 70 insertions / 11 deletions and 153 diff lines respectively, each for a ONE-LINE append: `current_phase: 164.8.3` deleted, `gsd_state_version` requoted, and 59 blank lines injected between comment lines. Both were restored from `cp` byte backups verified with `cmp` and the single intended line hand-applied. `state.advance-plan` refused outright with `ambiguous_position_phase` (the Current Position section carries two `Phase:` entries) and wrote nothing. This is the third dated instance; the CLAUDE.md warning holds.

*(execution-time, Phase 156 — CONNECT-REFACTOR, 2026-08-13)*

- **D-156-1 — the transitional gate's two arms are BRANCHED, never UNIONED.** Migration A admits a `service_role` caller on one arm and keeps the full `auth.uid()` ownership check on the `authenticated` arm; Migration B deletes the second arm. A `service_role`-only body in Migration A would have refused the still-live old deploy — a total connect-a-key outage for the whole rollout window. ⛔ A UNIONed condition (`auth.role() = 'service_role' OR auth.uid() = p_user_id`) was rejected: it reads as equivalent and is not, because under `service_role` `auth.uid()` is NULL, so the union silently degrades to "service_role always wins" for every caller and the ownership check becomes unreachable rather than transitional.
- **D-156-2 — the live PROD gate sits BETWEEN the two landings, not after both.** PR A ships the writer; a real browser then connects a real single key and a real 2-member composite on PROD; only then is Migration B authored. ⭐ The point is directional: PR B can only *close* a door, so gating it on observed-working PROD behaviour means the REVOKE removes a path our own code was **observed** no longer taking. Gating after both landings would have allowed converting a working-but-open state into a broken-and-closed one, which is strictly worse than the residual being closed.
- **D-156-3 — `SEAM_MISCONFIGURED` at 503 is REUSED, no new code minted,** for the missing-service-key fail-closed arm in both connect routes. Both routes already emit it for server-side misconfiguration, its copy's promise ("nothing submitted, nothing changed") is literally true at that return, and it does not blame the user's key. ⭐ Minting a new member would have moved `EXPECTED_TABLE_SIZE` and the `KNOWN_FINALIZE_CODES` union that PARITY-05's ledger polices — pins that exist precisely so a code addition is a deliberate act. Reuse keeps them unmoved, which is itself the proof this was a fix and not an addition.
- **D-156-4 — `156-PATTERNS.md` REJECTS the precedent's `IN (...)` width (Rule 7: pick one, say why).** `log_audit_event_service` (audit-2026-05-07 P919) gates in-body on `v_role NOT IN ('authenticated','service_role')`, and three of that precedent's four elements were carried verbatim — `auth.role()` rather than `current_user` (Trap C: inside a SECDEF body `current_user` is the OWNER, so a `current_user` test always passes), the `BEGIN … EXCEPTION WHEN OTHERS THEN v_role := NULL` fail-closed wrapper, and `v_role IS NULL → RAISE`. ⛔ The **width** was rejected: `authenticated` is the exact caller this phase exists to lock out, so admitting it in-body would make the in-body gate a **permanent no-op** — a future GRANT leak would then pass BOTH the grant layer and the body. `<> 'service_role'` instead. ⭐ The precedent's width is defensible *there* (`log_audit_event_service` has an authenticated caller by design) and a security hole *here*; the divergence is written down so a reader diffing the two is not looking at an oversight.
- ⚠️ **Phase 156 did NOT close two things, and both are logged in `TODOS.md` § Phase 156 rather than half-done:** the `asset_class` annualization stamp still reads the forgeable `apiKeyExchange` (self-targeted residual; needs its own √365-vs-√252 oracle), and `p_venue_account_id` has no in-database oracle (reachability half closed, provenance half not — nothing in the database can ask MT5 whether a login is real). A third, `add_wizard_composite_key`'s absence from `MUTATING_RPC_NAMES`, is a pre-existing audit-coverage gap deliberately left logged-not-fixed.

*(requirements-time, from research Open Decisions 1–8)*

- Janitor targets BOTH tables as two DISTINCT mechanisms: `strategy_analytics.computation_status='computing'` (new reaper, JOB-02/Phase 142) AND `compute_jobs.status='running'` (extend WORKER-04, JOB-05/Phase 144).
- Fence-flake "two birds" claim: observation-only, never an acceptance criterion.
- ONE shared breaker key `breaker:railway` (both clients hit the same physical deployment); breaker fails OPEN on Redis error (deliberate divergence from the rate limiter's fail-closed).
- Rate-limit wiring = `withRateLimit` HOF composing with `withAuth`/`withRole`; NOT global middleware.
- csv-finalize fold-vs-compensate deferred to after the Phase 145 reproduction pass.
- `cron/warm-analytics` OUT of RATE scope; Python limiters beyond `match.py` OUT of scope.
- Roadmap kept research's 7-phase shape; 143/144 NOT merged (different tables/mechanisms, 143 has a design-pass flag, 144 is the founder's WR-02 call). JOB-07 mapped to Phase 142 only; constrains 143–145 (pg_cron by construction).
- 153.3-05: MT5 stage-telemetry event fields are a CLOSED ALLOW-LIST (stage/duration_ms/ok/error_class/terminal_key/outcome) — secret hygiene is structural, not call-site discipline
- 153.3-05: the timing bracket composes INTO _guarded_read, so the measured span is the RAW round-trip and error_class names the raw transport class rather than the uniform Mt5ClientError
- 153.3-05: the per-validate outcome event hangs off a try/finally at a NEW function boundary, NOT off the release block — that block sits inside the terminal lease and cannot see lease_busy or gateway_unconfigured
- 153.3-05: structlog loggers must be bound PER CALL — logging_config sets cache_logger_on_first_use=true, so a module-level proxy freezes its processor chain (including the PII scrub) at first use
- 153.3-05: D-27 honoured literally — not one timeout constant moved; the runbook records the whole chain as PROVISIONAL with Phase 155 named as the owner of the tightening
- [Phase ?]: Phase 153.3: MT5 gateway honesty shipped — teardown deleted at the sink (D-35), terminal lease taken by the validate path (D-29), initialize() bound and the ordering guard extended to the class (D-24), read-only fails CLOSED (D-31), stages instrumented (D-32)
- [Phase ?]: 153.1-01: emitter lazy-body cap = 160 chars — measured longest real error body 90, shortest reach to the next emitter's status 202; the cap must sit between them or a malformed body reports its code against the NEXT emitter's status
- [Phase ?]: 153.1-01: the A-25 SELF-TEST synthetic is 150_000 not 120_000 — 120_000 clears today's 90_000 ceiling but goes FALSE when D-26 (153.4) raises the tombstone to 90 s and the ceiling becomes exactly 120_000
- [Phase ?]: 153.1-01: both incumbent wizard routes keep statusRe 400 — widening them would move their site count 12 to 16 and add DRAFT_ALREADY_EXISTS/UNKNOWN to the pinned vocabulary, i.e. a population change dressed as a scanner improvement
- [Phase ?]: 153.1-02: sfox's VENUE_CAPABILITIES row is {} — NOT RESEARCH's sketch { scopeProbeSupported: false }. D-22 and the sketch's own warning win; copying the sketch would have opted a live venue out of a security control as a side effect of minting a foundation. Logged to TODOS.md as RESEARCH Q2.
- [Phase ?]: 153.1-02: venueCapabilities() (the row lookup) is deliberately NOT exported — consumers read the three predicates, because the DEFAULT is the load-bearing part and differs per capability (probe true / substitutable true / serialized false).
- [Phase 153.1]: 153.1-03: a fix[] bullet carries a FixRequirement; ONE filter in formatKeyError applies it — never a per-code branch — D-17 is a class (a remedy presupposing a fact about the context), not three instances. Three if-arms would re-ship the instance-not-class defect; the filter also serves UI-SPEC Gate B unchanged.
- [Phase 153.1]: 153.1-03: context.venue absent => venue-conditional bullet still renders; context.surface absent => surface-conditional bullet is SUPPRESSED — Deliberately asymmetric. An unnamed venue must leave incumbent ccxt copy byte-identical; an unnamed surface must withhold a detour we cannot support (fail toward saying less).
- [Phase 153.1]: 153.1-04: all ten new wizard codes are non-recoverable BY ABSENCE of a RECOVERABLE_ACTIONS member, decided once for the class — and DRAFT_STATE_INVALID's arrival REMOVES a live false Retry that ships today, because UNKNOWN's fallback IS recoverable and its Retry re-POSTed an identical finalize against a draft the DB had already moved past
- [Phase 153.1]: 153.1-04: EXPECTED_TABLE_SIZE = 74 at BOTH wizardErrors.test.ts sites (:1486, :1750), the number READ OUT OF the guard's own failure rather than copied from the plan — and a third guard now reads the test file's own source (the only vantage point that sees both declarations) so the two pins cannot diverge again; its declaration count is pinned to a hand-typed 2 as the positive control
- [Phase 153.1]: 153.1-04: SEAM_DEADLINE_EXCEEDED's 'Your key details are still on this page' bullet declares REQUIRES_CONNECT_SURFACE — Phase 153.4 MUST pass surface: 'connect' (and budgetSeconds) in the same commit it starts emitting the code, or Gate B's absence-suppresses rule silently withholds the reassurance
- [Phase 153.1]: 153.1-05: COMPOSITE_TOO_MANY_MEMBERS' error body hoisted into a const — inline it runs ~256 chars over EMITTER_BODY_MAX_CHARS=160, so the D-34 reorder ALONE left that site blind (measured 13 vs 14). The scanner cap was NOT relaxed.
- [Phase 153.1]: 153.1-05: finalize-wizard now derives 25 emitting sites (was 0), 19 distinct codes, KNOWN_FINALIZE_CODES 10 -> 21. CIRCUIT_OPEN is emitted and correctly NOT in the roster — 153.1-06's coverage assertion MUST map through SEAM_CODE_TO_WIZARD_CODE or it reports a false miss forever.
- [Phase 153.1]: 153.1-06: the wizard coverage law consults SEAM_CODE_TO_WIZARD_CODE before membership — CIRCUIT_OPEN is a wire code, correctly absent from KNOWN_FINALIZE_CODES
- [Phase 153.1]: 153.1-06: WIZFORM-02 NOT marked complete — five finalize-wizard rejections still answer code-less and render UNKNOWN (DEF-153.1-06-A, owner 153.2)
- [Phase 153.2]: 153.2-01: the description bound is mirrored client-side from MAGNITUDE_CAPS, and both bounds measure the RAW value.length — exactly what finalize-wizard measures; .trim() is used solely for the emptiness test, where the client is deliberately stricter than the server
- [Phase 153.2]: 153.2-01: noValidate on the MetadataStep form, keeping required on the control for AT semantics — native constraint validation was intercepting the EMPTY refusal state with a browser bubble, so only two of three refusal states would have reached the inline message
- [Phase 153.2]: 153.2-01: the submit disabled prop is deleted outright, not replaced by aria-disabled — the step performs no write of its own, so there is no in-flight state to guard; a dead button names no field, which is the D-13 mechanism
- [Phase 153.2]: 153.2-01: WIZFORM-01 deliberately NOT marked complete in REQUIREMENTS.md — this plan closes only the DESCRIPTION field; 153.2-02 owns the category/AUM/capacity mirrors and the first-invalid-control focus, 153.2-03 owns AllocateDialog (D-12), 153.2-05 owns server-side field-level routing. Same call as 153.1-06 made for WIZFORM-02
- [Phase 153.2]: AllocateDialog's invalid border derives from the ARIA state Field writes, never a JS ternary — The ternary was correct only by coincidence (fieldError also fed Field's error prop). Deriving the colour makes a red control with broken a11y wiring structurally impossible rather than merely unlikely (Shared Pattern A / FLAG-1). This was the last such holdout.
- [Phase 153.2]: The amount field's live re-evaluation takes the mirror's VERDICT, it does not blanket-clear — D-12: a corrected amount must not still read red. Gating on a message already showing gives live-clear AND pre-refusal silence from one branch; taking the verdict (not null) also swaps the message when the value is still invalid for a different reason, so a user who types $1B+1 is not told it is fine until the next click.
- [Phase 153.2]: 153.2-02: the AUM/capacity client mirror IMPORTS finalize-wizard's own isValidDollar plus its omitted-case half, so client and server cannot drift
- [Phase 153.2]: 153.2-02: a refused submit opens the collapsed <details> before focusing the first invalid control; containment is tested, not hard-coded
- [Phase 153.2]: 153.2-02: the submit summary agrees with its number ('1 field needs attention') — a recorded deviation from the UI contract's plural-only template
- [Phase 153.2]: 153.2-04: the finalize-wizard scope probe is gated on venueSupportsScopeProbe (a CAPABILITY) at BOTH call sites, and fails TOWARD probing — null / unknown / absent-row venues are still probed, so a transient api_keys.exchange read fault cannot disable an ASVS V4 control
- [Phase 153.2]: 153.2-04: MT5 ships as Option B — WIZARD_EXCHANGE_CODES / WIZARD_EXCHANGES are wizard-only, so EXCHANGES.length (the public marketing count) does not move and CRYPTO_EXCHANGES stays mt5-free (membership there selects √365 over √252 — a money-math boundary, not a UI one)
- [Phase 153.2]: 153.2-04: a parse miss (KEY_SCOPE_CHECK_UNAVAILABLE, 502) and a missing INTERNAL_API_TOKEN (SEAM_MISCONFIGURED, 500) are split off KEY_NETWORK_TIMEOUT as PERMANENT — both non-recoverable, so no Retry control renders. No retry loop was added (D-07)
- [Phase 153.2]: 153.2-04 audit lesson: an inherited test's not.toBe between two literals declared in the SAME file is a guard that cannot fail — assert off the response body, and order the named assertion before the broad toEqual. A tolerant expect([502,503]).toContain(status) is what let the D-14b misclassification survive in tests/integration/process-key-thin-adapters.test.ts
- [Phase ?]: 153.2-05: FIELD_BY_CODE routes every field-level METADATA_* code back to ONE metadata field, with a totality assertion derived from WIZARD_ERROR_COPY plus an anti-vacuity floor — an unmapped code reds BY NAME instead of falling through to a page-level envelope
- [Phase ?]: 153.2-05: MetadataFieldId widened 4 -> 6 and EXPORTED — the codename and the capital question have NO CLIENT RULE but DO have a field; conflating those two facts is what sent a description refusal to an envelope that named no field
- [Phase ?]: 153.2-05: the server's refusal MERGES into MetadataStep's existing fieldErrors map rather than rendering beside it, so the inline message, the aria-derived border, the submit predicate, the focus target and the summary line stay ONE derivation; the client mirror wins on ?? because it judges the value on screen now
- [Phase ?]: 153.2-05: a server refusal is retired on the FIRST EDIT of its field, unconditionally — not on the edit becoming valid. A message the user cannot clear by acting on it is a dead end, and the client mirror re-raises its own code in the same render when it still disagrees
- [Phase ?]: 153.2-05: wizard_error telemetry fires on BOTH branches and the routing is keyed on FIELD_BY_CODE, never on the HTTP status — a rule that moves arms must not silently revert a field refusal to a full-page dead end
- [Phase ?]: 153.2-05: WIZFORM-03 was shipped-and-inert since 153.1-03 — the fixRequires filter was correct but zero of fourteen call sites passed a venue, and venue-absence preserves incumbent copy. Passing context.venue at SubmitStep is what turns it on; ConnectKeyStep/MultiKeyConnectStep remain 153.4's
- [Phase ?]: 153.2-05: the finalize limiter's 429 answers RATE_LIMITED, NOT the ledger's suggested KEY_RATE_LIMIT — that entry's copy blames the exchange for OUR own per-user cap. A ledger entry is a suggestion, not a verdict
- [Phase ?]: 153.2-05: the two limiter arms stay explicit NextResponse.json sites — routing them through the deny chokepoint was MEASURED to drop the derived rejection-site count 32 -> 30, i.e. to make the class guard blind to them
- [Phase ?]: 153.2-05: three of nine seam citations in wizardErrors.ts had ALREADY drifted, and a tenth claim was substantively false (MetadataStep reads .title, not .cause, since 153.2-01) — re-derive against HEAD, never rename the symbol at the stale line
- [Phase ?]: 153.2-05: WIZFORM-01 marked COMPLETE — checkbox and traceability row now agree (closes D-153.2-A). WIZFORM-02 and WIZFORM-03 recorded as PARTIAL with their remaining owners named
- [Phase ?]: 153.4-02: budgetKeyFor selects the validate budget by CAPABILITY (venueIsSerialized), never by a venue name — a second serialized venue is covered by editing VENUE_CAPABILITIES, never this function
- [Phase ?]: 153.4-02: budgetKeyFor NEVER throws, deliberately diverging from process-key-client.ts's never-assignment analog — exchange is a caller-supplied wizard form value, so an unrecognised string is normal input and the default row is byte-identical to pre-153.4 behaviour
- [Phase ?]: 153.4-02: the T-140-01 prohibition is written as validate-key-<exchange>, NOT as a template literal — a grep for an interpolated budget key would otherwise be permanently satisfied by the sentence forbidding interpolation
- [Phase ?]: 153.4-02: a call site may SELECT its budget row at run time, so it has as many BINDINGS as the selector has arms — resilient-fetch.wiring.test.ts's roster is keyed on bindings and validateKey now appears twice (B-01 default, B-14 serialized)
- [Phase ?]: 153.4-02: deleting a branch label moves SC-4b's arithmetic in the OVER-stating direction, so no headroom assertion can ever notice — only the hand-typed four-row multiBranch roster can, and F3 proves SC-4b stays green under the mutation
- [Phase ?]: 153.4-02: WIZFORM-05 stays PARTIAL — the client selection leg is live but D-05's honest long-wait UI is 153.4-03's, and D-27 leaves 120 000 ms provisional until Phase 155
- [Phase ?]: 153.4-04: the wait's venue is FROZEN at submit so a mid-flight exchange click cannot re-time the client deadline or advertise a budget nobody granted
- [Phase ?]: 153.4-04: an AbortError is one rejection with two opposite meanings — a recorded abort REASON separates a user cancel (no error code, no console.error, NO wizard_error) from a spent budget (SEAM_DEADLINE_EXCEEDED + exactly one funnel event)
- [Phase ?]: 153.4-04: surface: connect + budgetSeconds + venue are passed to buildEnvelope in the SAME commit that starts emitting SEAM_DEADLINE_EXCEEDED — the REQUIRES_CONNECT_SURFACE gate 153.4-02/03 re-homed is paid for the single-key step; 153.4-05 owns the three MultiKeyConnectStep sites
- [Phase ?]: 153.4-04: the browser gives up LAST — the client deadline fires at budget + WAIT_ABORT_GRACE_MS, never at the budget, or an abort cuts off a verdict already on the wire and re-creates the silent UNKNOWN
- [Phase ?]: 153.4-05: composite wait controllers keyed by panel.id, never index — a reorder must not redirect an abort
- [Phase ?]: 153.4-05: every validate OUTCOME patches its panel by IDENTITY (updatePanelById), not by the index the request was launched from — a mid-flight reorder would write one member's failure, cancelled line or verified key id onto another panel
- [Phase ?]: 153.4-05: PanelState gained a FOURTH wait field beyond the plan's three — waitExchange, the venue frozen at validate — because the exchange cards stay clickable mid-flight and every duration a panel states must describe the request actually on the wire (T-153.4-12)
- [Phase ?]: 153.4-05: the composite card's 300 ms render gate is the step's 1 s TICK, not a per-panel timer — waitElapsedMs is 0 for the whole first second, so a sub-300 ms answer cannot flash a card, and N panels do not mean N timers (T-153.4-22)
- [Phase 156]: 156-02: the wrong-door supabase mock DELEGATES by default and its throw is ARMED per-case — an unconditional throw would red every pre-existing wizard route case for the width of the RED window (G11's noise problem, inverted)
- [Phase 156]: 156-02: CONNECT-02/03 left UNCHECKED in REQUIREMENTS.md — this plan wrote the contract as failing tests only; 156-04 makes it true
- [Phase 143]: 143-01 (D-11 correction discharged): the analytics worker had ZERO Sentry wiring — init_sentry() now runs in main_worker.main(), so worker-side capture_* is no longer a silent no-op. The main()-calls-init_sentry pytest is the load-bearing half; the capture test mocks the SDK and stays GREEN with init removed (observed, Neuter A).
- [Phase 143]: 143-01: reconcile-sweep marker contract, Python half — keys 'source'/'detected_at', value 'reconcile-sweep', read in the dispatch_tick claim loop BEFORE the try: that owns the heartbeat try/finally (DX-07). Emission wrapped in try/except: unwrapped, a Sentry fault escapes dispatch_tick and kills the whole claimed batch (observed, Neuter D).
- [Phase ?]: 143-02 (MEASURED, corrects the plan): ON CONFLICT DO NOTHING is NOT what makes a sequential sweep re-run a no-op — the zero-jobs conjunct is. Tick 1's INSERT removes the strategy from the predicate, so tick 2's batch is empty and the INSERT is never reached. A gate that 'proves' ON CONFLICT by running the body twice in one session is VACUOUS (relevant to Plan 03).
- [Phase ?]: 143-02 (MEASURED): FOR UPDATE SKIP LOCKED is the FIRST line of race defense, not just a bound helper — an INSERT into compute_jobs takes an FK KEY SHARE lock on its parent strategies row, which conflicts with the batch's FOR UPDATE, so the sweep skips a strategy the live enqueue path is mid-insert on. Removing BOTH it and ON CONFLICT is the only combination that yields 23505 at READ COMMITTED.
- [Phase ?]: 143-02 (MEASURED): AS MATERIALIZED does not create the bound in this shape — EXPLAIN is byte-identical with and without it because Postgres does not inline a CTE carrying a locking clause, and the 26-row arm still heals 25. Keyword and gate RETAINED as shape enforcement against a future edit dropping FOR UPDATE; the bound is proven ONLY by executing the body against LIMIT+1 rows.
- [Phase ?]: 143-02 census (read-only PostgREST, Supabase MCP unavailable): 0 candidates on TEST and PROD, both STOP rules clear. D-03 confirmed EMPIRICALLY — on PROD 4 of 4 zero-job strategies-with-dailies are excluded SOLELY by the terminal-analytics conjunct, so weakening it is a 4-row mass re-enqueue today. L-2 (cron role BYPASSRLS) is UNOBTAINABLE over PostgREST (HTTP 404 measured) and stays with Plan 04.
- [Phase 143]: 143-03: Part 3 of the SQL gate is LABELLED a double-mutation observable, not an ON CONFLICT proof — 143-02 measured that a two-tick single-session gate cannot fail; both single neuters were run to confirm the labelling
- [Phase 143]: 143-03: the plan's neuters (6) MATERIALIZED and (7) bare-INSERT are FALSE — executed, GREEN in isolation, substitutes N6b (23505) and N7b (LIMIT removed) added and observed RED; N7b is the only real bound proof
- [Phase 143]: 143-03: a SQL gate's Part-1 text anchors MASK its behavioural arms under ON_ERROR_STOP=1 — neuter runs must isolate the part under observation or six of eight REDs prove nothing about the arms
- [Phase 143]: 143-03: the neuter campaign found a real vacuity in this plan's own marker-contract gate (a Sentry TAG satisfied a bare-literal check); fixed to pin the comparison operator, re-observed RED (f62c3866)
- [Phase ?]: 145-03: csv-finalize folded into one SECDEF transaction (finalize_csv_strategy_with_returns); both parents DROPped; atomicity oracle executed (mid-body fault -> 0/0/0 rows); 10-neuter RED matrix, zero vacuities
- [Phase ?]: 145-04: fold-failure envelope moved to 500 CSV_FINALIZE_FAIL (retry-enabling; the frozen-button CSV_PERSIST_FAIL default would contradict the honest retry copy) — pinning tests updated in the same diff
- [Phase ?]: 145-04: third capture step finalize-resolve-read-fail added so the fail-closed resolve-read arm (window B's successor) is not capture-less
- [Phase ?]: 145-05: NEW-C14-07 deleted (not unskipped) — its upstream-body-spread arm dissolved with hop 0; TS-13 discipline pinned in route.test.ts
- [Phase ?]: 145-05: window E's re-rank trigger fired at PROD=1 but attributed to the known composite (143 D-09) — entry filed mid-term with attribution recorded
- [Phase ?]: 146-01: RATE-05 closed VERIFIED-EXISTING per D-146-1 (no withRateLimit symbol minted; reversal = ship gate); eval limiter reuses adminActionLimiter 20/min per D-146-4
- [Phase 160]: 161-01: KEY_UNDECRYPTABLE arm keyed on ONE code with === (never a blanket seam-code forward) — the cascade stays authoritative so an upstream cannot name our private vocabulary
- [Phase 160]: 161-01: the PROBE_* law brings its OWN two-shape scanner; the incumbent wizardErrors emitterRe is code-first and would see neither of this route's real emitter shapes
- [Phase 160]: 161-02: the MT5 flag->cause builder lives in mt5_probe.py (mt5_validation cannot import it back — cycle) and CALLS terminal_trade_permission_off rather than re-deriving its shape test
- [Phase 160]: 161-02: job_worker.classify_exception reads the Mt5GatewayMisconfigured message through an ALLOW-LIST — a curated cause survives the sink, raw remote text degrades to the generic constant (T-134-01 + honesty at once)
- [Phase 160]: 161-02: when both MT5 blockage flags are set the NAMED external-API option wins (documented precedence, pinned by test); absent/unreadable flags render the generic constant, never a guessed cause (A1 quarantine)
- [Phase 160]: 161-03: the csv-finalize A2 409 sentence was ADJUSTED from the UI-SPEC's proposal — 'this track record' and 'a different flow' are both unestablished at that arm (it runs before the name and series checks, and admin/strategy-review moves a same-flow row to published)
- [Phase 160]: 161-03: the CSV per-row forward is a PROJECTION naming {rule,row,message}, never a passthrough — the producer's no-echo discipline stops being a promise held in another file
- [Phase 160]: 161-04 / WIZERR-02: keep-and-resume — 'Try another key' is a pure step transition; the draft survives and a same-key resubmit resolves kind:'draft' and RESUMES (measured at create-with-key/route.ts:269 + :634-649).
- [Phase 160]: 161-04: deletion now has exactly ONE caller (the confirm dialog's danger button), reachable from two confirmed entrances; a remedy-labeled control is non-destructive by construction.
- [Phase 160]: 161-05: A2 CONFIRMED by re-reading the sweep SQL at HEAD — cleanup_abandoned_wizard_drafts never re-collects an already-orphaned key, so KEY_ORPHANED's copy claims permanence rather than a time-bound
- [Phase 160]: 161-05: 161-UI-SPEC's WIZERR-03 'Manage keys' remedy was replaced — measured unreachable for a manager holding an orphaned key (D-161-05-A)
- [Phase 160]: 161-05: composite/add-key does NOT mirror KEY_ORPHANED — the venue-identity constraint is unreachable there and mirroring would delete a premise-changed alarm
- [Phase 160]: D-161-06-A: the Retry-After wait's ONLY wire source is the response HEADER — service_error_body emits no retry_after leaf (measured); a body fallback would be the second extraction path process-key-client.ts already refused
- [Phase 160]: D-161-06-B: both key-route catches share keyRouteFailureHeaders() — one conditional, documented precedence (breaker wins); this also absorbed the pre-existing duplicated CircuitOpenError ternary
- [Phase 160]: D-161-06-C: AnalyticsUpstreamError is at FIVE positional params — the recorded ceiling; a sixth optional field or a second number|null one makes the trailing-options-object refactor mandatory
- [Phase 161]: 161-07: the examined-refused verdict Set became a Map whose VALUE is the user-visible sentence — a verdict cannot join the class without bringing its own copy
- [Phase 161]: 161-07: BOTH 161-UI-SPEC WIZERR-10 clauses corrected against broker_dailies.py (no size threshold; no per-series examination), and its WIZERR-09 'upload a CSV' remedy replaced — a fifth measured UI-SPEC copy defect
- [Phase 161]: 161-08: widen the terminal 5xx code channel on five seam routes; the shape law's membership requires a 4xx range split, which excludes scenario/optimize whose bare terminal UNKNOWN is correct by construction
- [Phase 161]: 161-10: dashboard routes emit code-first literals; dialogs recognise through ONE shared per-route roster (DASHBOARD_DIALOG_ROUTE_CODES) holding the only guarded cast
- [Phase 161]: 161-10: 4 DASHBOARD_* members minted (pins 84 -> 88) because each near-neighbour's SENTENCE is false on a dashboard dialog
- [Phase 161]: 161-09: keys/validate-and-encrypt derived ZERO under the code:-first coverage predicate — all 11 literal-coded arms reordered so the 4th ROUTES row lands over a real population
- [Phase 161]: 161-09: KNOWN_VALIDATE_AND_ENCRYPT_CODES enforces typed+has-copy only — measured, none of the route's 3 consumers reads its code field. Named debt, not a claimed contract.
- [Phase 161]: 161.1-02: the refresh fan-out ships DORMANT behind app.ledger_refresh_enabled (exact-equality, fail-closed); the binding bound is the 20h attempt cooldown, LIMIT 4 is a burst cap only
- [Phase 161]: 161.1-02 D-15: a refresh-marked failure on an already terminal-success strategy_analytics row records computation_error only — no status flip, no basis-series heal-delete; every unrecognised job falls through to the loud destructive stamp
- [Phase 161]: 161.1-05: gate 7 reads a DECLARATION PRELUDE region, not the dollar-quoted body — SET search_path lives outside the delimiters, so the plan as written would have been RED against a correct file
- [Phase 161]: 161.1-03: the plan's blast-radius claim (a flag-off tick downgrades the MT5 cohort) is FALSE at HEAD — the MT5 kill-switch returns before any stamp and a -10005 wedge classifies transient; runbook states the measured model instead
- [Phase 161]: 161.1-03: the remediation detect query keys on damage + the BEFORE census diff, NOT the fan-out marker — the marked path is the D-15-guarded one, so a marker-only filter returns zero rows on the very incident it investigates
- [Phase 161]: 161.1-03: both gates this plan mandated were VACUOUS — ';'-separated greps under bash -c always print OK (measured), and both task-2 tokens ('stored' 14x, '471-472' 1x) already existed pre-edit. Gate tokens must be counted against the PRE-EDIT artifact
- [Phase 162]: HONEST-02 verdict flat-account: decided on the key-side sync witness (last_fetched_trade_timestamp frozen 111d while the poller succeeds daily), not on the empty trades count
- [Phase 162]: HONEST-01 root cause recorded inconclusive: stage/window/population pinned (poll_positions, 2026-06-10..06-14, 2 strategies) but no str/None site at HEAD and no traceback survives
- [Phase 161]: 162-03: RSC series strip lives in portfolios/[id]/page.tsx, not getPortfolioStrategies — the page needs the series server-side to build curves; only forwarded props narrow
- [Phase 161]: 162-03: mayClaimSyncRecency is a new decided predicate, not a widening of hasComputedAnalytics — that value also gates the rank cell and owner pending chip
- [Phase 161]: 162-04: one rankability boolean gates BOTH the series and the co-served cagr/sharpe on /returns — the scalar gate is not a second status ladder
- [Phase 161]: 162-04: composer distinguishes an unanswered metrics fetch (id absent from addedMetricsById) from a settled null pair — only the settled case renders the absence note
- [Phase 161]: 162-09: failed scope probe renders chips as unknown (em-dash, colorless) and omits the freshness caption — one probe_error gate feeds every claim
- [Phase 161]: 162-02: computation_error is curated at the SQL bridge from compute_jobs.error_kind, never from last_error; the operator column keeps raw text
- [Phase 161]: 162-02: classify_exception is NOT curated (rejected option 2 — it would strip diagnosis from compute_jobs.last_error and redden the api_keys.sync_error invariant)
- [Phase 161]: 162-02: the three compute_jobs error kinds yield TWO honest sentences plus a cautious default — transient and unknown reach failed_final only via attempt exhaustion
- [Phase 161]: OPS-05: configure_logging() at MODULE scope in main_worker.py (not inside main()) — python -m main_worker runs the module top-down, so an import-time log would emit before any main()-time call
- [Phase 161]: MEASURED CORRECTION: structlog Mode B is a pre-configure WINDOW, not a permanent freeze (default config has cache_logger_on_first_use=False, so a plain module-scope proxy self-heals). Only a module-scope .bind() RESULT is permanently frozen
- [Phase 161]: OPS-05 deviation: the stdlib redact bridge was DELETING log lines — scrubbing a %-format template ate conversion specifiers, getMessage() raised, and stdlib logging dropped the record at 3 measured call sites (2 live in PROD). Fix: keep the scrubbed template only if it still formats against record.args
- [Phase 161]: SEC-02: forward-only redaction — founder declined history rewrite; the scan stops new leakage, it does not unpublish
- [Phase 161]: SEC-02 gate has ZERO path exclusions — one value-only exemption for the <user> placeholder; a path carve-out is the gitleaks blindness it exists to fix
- [Phase 161]: Two APPLIED migrations edited comment-only under a RECORDED EXCEPTION — precondition verified read-only first: Supabase CLI reconciles by version, never content hash
- [Phase 161]: HONEST-08: the staler-of-two comparison is between VERDICTS on per-subject ladders (job 12h/48h, series 3d/7d), not raw dates — a daily series' last point is always older than a fresh job, so older-date-wins would have deleted the sync copy product-wide
- [Phase 161]: HONEST-08: the 3d/7d series ladder moved from FactsheetView.tsx into lib/freshness.ts and the chip now imports it — one pair of numbers for the list badge and the factsheet chip
- [Phase 161]: HONEST-08: PostgREST accepts a negative JSONB array index as a projection alias (series_end:returns_series->-1->>date, MEASURED HTTP 200) — but postgrest-js cannot TYPE-parse it, so the call site carries a narrow documented cast
- [Phase 161]: 163-08: the seam body cancel uses a full capability ladder, not res.body?.cancel().catch() — the sketch throws on a present body whose cancel is missing or not callable, measured RED
- [Phase 161]: 163-08: doRemove does NOT clean the abort ref maps (plan deviation, measured) — the catch reads the reason a microtask later, so a synchronous delete reds the funnel with SERVICE_UNREACHABLE; validatePanel's finally already cleans both
- [Phase 161]: 163-08: vi.fn attaches its own handler to a returned promise, suppressing unhandledRejection — a spy is not a neutral observer of promise handling; use a plain closure when the oracle IS the rejection
- [Phase 163]: 164-07: cache-reach guard extends phase-148-owner-lane-cache-isolation.test.ts over the builder's whole 38-module transitive closure; floor >= 30 cites an INDEPENDENT pre-edit measurement, never the walker's own output
- [Phase 163]: 164-07: RED planted at DEPTH 3 (src/lib/utils.ts), not on the entry — all 12 pre-existing assertions in the same file stayed GREEN under that mutation, which is the measured asymmetry justifying the closure pin
- [Phase 163]: 164-05: Plausible mitigated by conditional script omission, NOT data-exclude — the assumed mechanism is pageview-only AND removed from Plausible's current script (both measured 2026-08-28)
- [Phase 163]: 164-05: per-route no-referrer is justified by the SAME-ORIGIN gap; the CONTEXT/PLAN claim that strict-origin-when-cross-origin 'never strips the path' is FALSE (cross-origin it sends origin only) and is recorded as false in code + test
- [Phase 163]: 164-03: deriveShareToken takes THREE arguments (id, nonce, generation) — the mint route round-trips a minted url through verifyShareToken because a 43-char shape assertion passes for the stale two-argument pre-image too
- [Phase 163]: 164-03: MEASURED — the audit-coverage mutating-RPC detector scans line-by-line, so a Prettier wrap between .rpc( and the name disarms it exactly as a method-cast does; both share routes cast the CLIENT and keep the call on one line (deferred-items D-164-C)
- [Phase 164.3.1]: 164.3.1-09: ARMS_FLOOR=30 and FILES_FLOOR=1 RE-DERIVED under the sound primitives and HOLD — 30/30/0, biting 30, 0 of 30 arms moved; comments-only diff, floors test untouched per the lockstep rule. — The gate file blob is byte-identical at the phase base and HEAD (5ae6855f), so the input was fixed and only the mechanism moved — that is what makes no-movement a measurement rather than two different corpora agreeing by luck.
- [Phase 164.3.1]: 164.3.1-09: biting 30 is the SAME integer over a STRICTLY SMALLER admissible set — plan 10 must carry that qualitative fact with the number when it sets absurdity-floor thresholds. — identity ok moved from a transmitted nonce (readable by the gate via current_query()) to a three-legged source-location rule, so a floor of 30 is harder to satisfy than it was pre-phase.
- [Phase 164.3.1]: 164.3.1-10: dedicated 'absurdity' defect kind (instrument failing) kept distinct from 'floor' (corpus regression); lane tally arm-scoped, relation EXACT equality, counter monotonic and read as a snapshot delta
- [Phase 164.3.1]: 164.3.1-10: vitest print-contract pin is cluster-free; the non-zero-through-real-lanes proof lives in --self-test scenario 6 so the unobserved-ubuntu risk (WINDOWS 28) stays out of the blocking vitest shards
- [Phase 164.3.1]: 164.3.1-11: corpus entries pin the runner's VERDICT TABLE through real lanes, each with a passing control in the same run; P5's silent over-neuter is made loud inside the fixture (SURVIVOR LOST) rather than by exposing lane output; the two Primitive-B entries are proven to fail under DIFFERENT neuters (N3 whole attribution → {8,11,12}; N4 chain length only → {12})
- [Phase 164.3.1]: 164.3.1-12: VAC08-JOIN evaluates the gate's clauses via a JS interpreter of the four documented shapes that REFUSES unknown clauses; rows from a fixed table, predicate from the script (a first draft that built rows from the script stayed green under the neuter)
- [Phase 164.3.1]: 164.3.1-12: join clause 2 (version||'_'||name) measured SUBSUMED by clause 4 (desc-only); pinned as EXPECTED_SPECIFICITY, script header :44-47 reported stale not patched
- [Phase 164.3.1]: 164.3.1-12: meta-arm allowlists classified BEFORE keys were transcribed (17 of 68 emissions, four classes); KNOWN_THRESHOLD_SITES exact set of 6; ${GATE} excluded from what counts as a runtime value
- [Phase 164.3.1]: 164.3.1-13: gate-level arms assert the wiring's positive evidence line (readers-ran) as the pass condition, never the D-13 refusal; per-reader-visible fixtures make each VAC-04 union member individually load-bearing; scratch neuters proven by ABSENCE so standing calibration legs stay green under a recorded real-source neuter
- [Phase 164.4]: Fixture strategy for Phase 164.4 RED-UNDER-SETUP lists: STAND-INS, not a stubbed real migration chain — Decided by the rule fixed before any probe ran. The stubbed chain failed rule (i) terminally at stub iteration 3 of 8, reaching 51 of 262 migrations, on a PL/pgSQL SAVEPOINT that cannot parse; it never reached a baseline to time. The stand-in candidate is GREEN at a 1.01 s/lane mean over three runs, projecting ~5.9 min for the 453-lane end state.
- [Phase 164.4]: 164.4-01: the runner DERIVES and PRINTS the 27 excluded non-idiom gate files by name on every run, in both modes, and CI MEASURE_FAILs on absence or on a claimed count that disagrees with the names beside it. — Criterion 1 as amended (founder 2026-09-02) makes a silent exclusion fail exactly like a missing annotation. A hand-maintained list would be one more claim nobody compares, so scanCorpus classifies every unannotated .sql with the runner's own statement tokenizer. MEASURED: 1 annotated + 43 pending + 27 unreachable + 0 inert = 71, matching RESEARCH Option (a) file for file.
- [Phase 164.4]: 164.4-01: the identity CARRIER is read off a statement's RAW text, never off its masking projection. — MEASURED: the masking projection blanks string literals and the identity lives inside the raise message, so reading the carrier from executableText classifies all 70 unannotated files as permanently out of scope (70 unreachable / 0 pending). The RAISE test still runs against executableText, so a raise in a comment or a literal is not one.
- [Phase 164.4]: 164.4-01: GRAMMAR rule 4 — no RED-UNDER-M step may target scripts/pg-lane/fixtures/**. Refused at parse time, keyed on the twin's TARGET and never on a fixture's POSITION in the apply list. — A mutation to a stand-in proves the fixture author's guess, not production, and the arm is counted as biting anyway (threat T-164.4-01). Parse time is the 3a seam: a refused annotation is malformed, never counted as a twin, and the refusal fires in --parse-only with no database. MEASURED 2026-09-02: 0 twins in all 71 files target a fixture, so it refuses nothing that exists. Position-keying was rejected because plan 164.4-00 measured a legitimate stand-in sitting BETWEEN two migrations.
- [Phase 164.4]: 164.4-02: the arm chosen for a section is the identity that ACTUALLY speaks under the mutation, not the section's first identity — TENANT 3b, SERVICE-ROLE 1-grant and REVOKE 1b were each predicted by the file's own prose and confirmed on the lane
- [Phase 164.4]: 164.4-02: ARMS_FLOOR moved 30 -> 45 but FILES_FLOOR stayed 1 — no new FILE was annotated; SECTION coverage moved WITHIN the one annotated file (20/35 -> 35/35). The asymmetry is stated at both constants.
- [Phase 164.4]: 164.4-02: the durable half-annotation control is SET INCLUSION, never a count — 'annotated >= sections' is satisfied by two twins on half the sections, which is exactly the shape the reference file was in until this plan
- [Phase 164.4]: The lane-blocked deferral is PROBED against the lane every run, not just derived from the corpus — pg_cron AVAILABLE with a non-empty class is a lane-blocked-stale MEASURE_FAIL that exits 1 — A printed reason that cannot expire is the control-that-cannot-fail this phase exists to remove: the class is derived from the corpus, but 'the pg-lane cannot host pg_cron' is a fact about the LANE and no derivation measures it.
- [Phase 164.4]: Arm J of a SECURITY DEFINER fan-out gate must move its RLS-enabled tables with the function: left behind, a non-exempt owner reads them empty and the positive arm fires hundreds of lines earlier
- [Phase 164.4]: A non-idiom raise that makes the VIEW itself raise scores NO-IDENTITY, not 'the arm bit' — resolve by choosing a mutation the arm can OBSERVE, never by a waiver (WAIVED_CEILING stays 0)
- [Phase 164.4]: gsd-core `neuter` is per-RAISE, not per-arm: naming an arm suppresses only its FIRST raise, so a section that raises twice cannot be fully suppressed
- [Phase 164.4]: PATTERNS section P4's lockstep checklist is incomplete by at least 4 items — grep scripts/mutation-runner/ as well as src/__tests__/ for every literal a floor move touches
- [Phase 164.4]: 164.4-06: a pg-lane stand-in NARROWER than production can make an arm structurally unfalsifiable while the gate prints ALL PASS — three arms of test_strategies_private_owner_isolation.sql were in that state — 01-fixture-core.sql scopes strategies_read TO authenticated and grants authenticated SELECT only. MEASURED: GUARD 6 and GUARD 7 were refused by the GRANT layer with the same 42501 their handlers read as trigger proof, and anon held no grant at all so RLS 4 could never be reddened by any policy mutation. 10-fixture-strategies-rls-baseline.sql DROPs the stand-in so the REAL 20260405061912_rls_policies.sql defines the object, and restores production's table grants.
- [Phase 164.4]: 164.4-06: an arm behind a runtime SKIP is answered by the APPLY LIST, and the proof is read off the baseline's own state-aware summary line — test_api_keys_venue_identity_uniq.sql hides two assertions behind RAISE NOTICE 'SKIP (...)' unless migration 20260814120000 is applied. The list carries it and its prerequisites; the baseline prints ZERO 'SKIP (' notices and the PASS (structural) variant rather than PASS WITH 3 SKIPS. Section 4's twin drives the v_b_live-armed assertion itself, so its RED is a second independent proof the skip is inert.
- [Phase 164.4]: 164.4-06: FILES_FLOOR 9 -> 13 and ARMS_FLOOR 134 -> 163, both separation directions driven on real lanes; WAIVED_CEILING stays 0 — Read off the run's own lines: coverage files 13/71, arms 163/163/0, biting 163, lane-invocations 163, tallies agree, 191 s wall, exit 0. runCorpus(13,163) SILENT; runCorpus(14,164) FIRES both regressions. ci.yml timeout-minutes stays 15 — a three-point ubuntu fit (1.27 s/arm job cost + ~62 s fixed) projects 163 arms at ~4.5 min.
- [Phase 164.4]: Batch 4 mutations are mostly MIGRATION-TEXT edits, not live-object drift: 24 of 26 new arms carry a find/anchor. Where a migration self-verify re-reads the object it just wrote (allocator_equity_derived STEP 6(c) role checks), the edit aborts the apply and the arm must take a post-apply sql step instead.
- [Phase 164.4]: A stand-in NARROWER than production can pre-empt the REAL migration entirely: 02-fixture-sanitize-tables.sql one-column user_notes made 20260412094453 CREATE TABLE IF NOT EXISTS a no-op, so every object the gate asserts on would have been missing from a table that nonetheless existed. 16-fixture-user-notes-baseline.sql DROPs it.
- [Phase 164.4]: ci.yml timeout-minutes stays 15. Four-point ubuntu fit (45/119s, 86/171s, 134/232s, 163/278s) = 1.35s per arm of JOB cost plus ~58s fixed, so 189 arms projects to ~5.2 min and the phase end state to ~6.9 min.
- [Phase 164.4]: 164.4-08: [REDUNDER-WAIVER-01] resolved by founder decision with the ROOT-CAUSE FIX (reorder the anon-EXECUTE precondition ahead of its dependents), not a waiver — WAIVED_CEILING stays 0 and the arm is first-failure mutable
- [Phase 164.4]: 164.4-08: sql-mutation timeout-minutes STAYS 15 — largest MEASURED ubuntu run is 458 s (7.6 min) and the worst-case phase-end projection is 9.8 min, both under the 10-min raise rule; the falsified arm-count linear fit was replaced by a per-lane model citing 1.0s and 1.7s, dated
- [Phase 164.4]: 164.4-09: assertion (b)'s un-twinnable arm resolved by the ROOT-CAUSE FIX (wrap its INSERT in the file's own unique_violation handler), not a waiver — WAIVED_CEILING stays 0
- [Phase 164.4]: 164.4-09: pg_cron goes ON the pg-lane as its own plan, retiring [REDUNDER-PGCRON] — test_compute_jobs_error_kind_copy_parity.sql stays pending rather than being worked around
- [Phase 164.4]: 164.4-09: floors ratcheted to the RUN's printed 28/239, not the plan's projected 29/242 — a five-file batch may not inherit a six-file number
- [Phase 164.4]: Phase 164.4-10: floors ratcheted to the RUN's printed 32/247, not the plan's projected 33/250 — the plan assumed a six-file wave 10 that landed five
- [Phase 164.4]: Phase 164.4-10: arm B1's twin is LAYERED because the single-step mutation was measured GREEN on a real lane — enqueue dedupe has two independent arbiters (RPC look-up + partial unique index)
- [Phase 164.4]: 164.4-11: the mixed files' shadow is PRIVILEGE-shaped — a withdrawn privilege aborts with 'permission denied for table …', which carries no TEST FAILED (…) and scores NO-IDENTITY. The falsifier that works is the RLS ROW filter, which returns zero rows instead of raising (MEASURED, 5 of 15 twins).
- [Phase 164.4]: 164.4-11: SCOPE AMENDMENT #2's 40 files / 255 sections is SUPERSEDED — measured end state 39 / 252 / 262 twins. Corrected in all seven ledger sites as an ARITHMETIC CORRECTION, not a new decision; it follows from plan 09's founder-decided pg_cron deferral.
- [Phase 164.4]: 164.4-11: WAIVED_CEILING stays 0 — Phase 164.4 finished with ZERO waivers across all eight arms moves. Every shadowed arm was reached by mutating a layer its shadow does not observe.
- [Phase 164.4]: 164.4-11: ci.yml's sql-mutation timeout projection counts LEGS (arms + 2 × annotated files), not arms — the job runs a baseline and a restore leg per FILE. Phase end 340 legs ≈ 494 s ≈ 8.2 min; timeout-minutes stays 15.
- [Phase 164.4.1]: 164.4.1-02: D-04 pending pin moved to the MEASURED empty set, guarded by a pending AIM (D-04) arm that classifies a stripped copy of a real gate — the AIM proven able to fail by neutering classifyGateIdiom's pending branch
- [Phase 164.4.1]: 164.4.1-02: FILES_FLOOR 39->41 and ARMS_FLOOR 262->272, read off the run's own coverage:/biting: lines; separation driven both ways on real lanes ((41,272) one lane-blocked-stale row only; (42,273) adds both floor regressions). WAIVED_CEILING UNEDITED at 0 — nine arms moves, zero waivers
- [Phase 164.4.1]: 164.4.1-02: a gate assertion's genuine falsifier may be REJECTED when it kills an earlier assertion first as a raw driver error (derive assertion 5 narrows the coherence arm instead of deleting it); and a LAYERED twin can be forced by defence-in-depth, where removing either half alone is a measured no-red (derive assertion 2)
- [Phase 164.4.1]: 164.4.1-04: section 3 of the reaper gate RECLASSIFIED (identity removed), not waived — second use of the fcbc0159 precedent; WAIVED_CEILING stays 0 across 11 arms moves
- [Phase 164.4.1]: 164.4.1-04: FILES_FLOOR 43 / ARMS_FLOOR 324, measured and separated both ways; new stand-in fixture 29-fixture-compute-jobs-priority.sql because migration 20260428120836 cannot coexist with 20260515114555 on one lane (42725)
- [Phase 164.4.1]: 164.4.1-05: ARMS_FLOOR is 363, not the plan's projected 365 (324+39). Floors are set to what the run PRINTS.
- [Phase 164.4.1]: 164.4.1-05: the lane-blocked-stale tripwire is CLEARED BY ANNOTATION — parse.mjs, the probe fixture and the probe/defect code are untouched (0 non-comment changed lines matching lane-blocked-stale|pg_available_extensions) and SELF-TEST 17/17 still fires.
- [Phase 164.4.1]: 164.4.1-05: FIVE arms use GATE-FILE falsifiers (3 oracle preconditions, 1 seed-integrity control, 1 sum-of-pinned-counts invariant), each with its domination measurement at the site. A gate-file falsifier is NOT a waiver — the arm still raises, names itself first and counts in biting. WAIVED_CEILING unedited at 0.
- [Phase 164.4.1]: D-07 closed by DOCUMENTING the classifier's text-only boundary and pinning it with a hand-built test — the proposed apply-list widening was retired because it would classify UNANNOTATED files by a line only ANNOTATED files carry (dead code behind a passing test)
- [Phase 164.4.1]: sql-mutation timeout-minutes STAYS 15 and ci.yml is byte-unchanged by plan 06: the DECISION rule accepts only a measured ubuntu run, and that measurement was scoped out of the executor (worktree branch is not the phase branch, so a dispatch would not be SHA-bound)
- [Phase 164.1]: ARMS_FLOOR is the literal 4 while only ONE prober arm is registered — the live run exits 1 on '1 registered arm(s) < floor 4' until plans 03/04 land — A floor ratcheted up as arms land can only ever agree with reality, which is not a floor. An incomplete prober must be loud.
- [Phase 164.1]: KIND_ASSERTIONS lives INSIDE selfTest() — a table-driven isolation loop asserting through a variable is invisible to the plan-05 source-scanning coverage extractor — MEASURED: with the map at module level the extractor reported pyapi06-absent-uncoded and pyapi06-wrong-key-accepted as UNCOVERED.
- [Phase 164.1]: PYAPI-06 closed at BOTH halves: analytics-client.ts throws a named SeamConfigError above the try when ANALYTICS_SERVICE_KEY is empty (and X-Service-Key is now unconditional), and verify_service_key answers an absent header with its own 401 code SERVICE_KEY_ABSENT. — The truthiness-guarded header spread was TODOS 0.04: with the secret absent every wrapper sent an anonymous request, the service answered 401, a 401 never trips the 140.2 breaker, and the seam ran dark for seven days behind a green board. Absent and wrong had identical bodies, so two faults with opposite remedies were indistinguishable.
- [Phase 164.1]: SERVICE_KEY_ABSENT is dispositioned as a reasoned EXEMPTION in VENUE_WIRE_CODES_WITHOUT_VERDICT, never a verdict row — the hand-typed roster was OBSERVED going red before the row was typed. — SEAM_MISCONFIGURED's user copy says nothing was submitted, which is false by construction here: a request WAS sent, it simply carried no credential. After the TypeScript half the code cannot arrive from our own client at all, so it reaches no user-facing surface.
- [Phase 164.1]: 164.1-04: MT5_PROBE_PY emits terminal_info in BOTH branches — the healthy reading must be a positive marker, not the absence of a key
- [Phase 164.1]: 164.1-04: a non-zero railway ssh exit is DATA, not a measure-fail — a CLI exiting 255 while the terminal answered -10004 still gets the REDEPLOY remedy (proven by a positive control)
- [Phase 164.1]: 164.1-04: the two IPC remedies are asserted different on the DEFECT ROWS, not on the REMEDIES table — the rows are what an operator reads
- [Phase 164.1]: 164.1-05: the prober ships as its OWN hourly workflow (prod-prober.yml) with mode identity to the script — the two bare commands, self-test first, status captured on the next line — and a vitest pin whose every predicate is calibrated on a mutated copy. — A script proven by its own self-test proves nothing about a CI invocation that wraps it. ci.yml carries zero references (D-18) so a red prober can never make Railway skip the analytics deploy that would fix it.
- [Phase 164.1]: 164.1-05: the self-test scenario count is pinned by EXECUTING the runner and counting the headers it prints, not by scraping literals from its source. — The runner auto-numbers its headers at runtime off the same counter its completeness assertion reads, so there is no 'k/50' literal in the source to count; the plan's stated source-grep would have matched zero headers and read as a passing pin.
- [Phase 164.2]: 164.2.1-01: deriveWizardResumeOverrides gained a 4th positional incomingApiKeyId defaulted to null (D-01), so all 25 pre-existing three-arg calls compile and pass byte-unmodified; null incoming = no key claim and changes nothing.
- [Phase 164.2]: 164.2.1-01: an ABSENT or null stored apiKeyId meeting a PRESENT incoming key DECLINES the session-id restore (D-02) — the deliberate inversion of the '?? "api"' back-compat idiom, because the defaulting population is exactly the drafts carrying the dead end. Cost: one fresh token for pre-existing drafts.
- [Phase 164.2]: 164.2.1-01: the loadWizardState validator arm for apiKeyId follows the failedCsvSubmitSig shape (absent OR null accepted, else bounded string) — a source-shaped arm would refuse every CSV payload, since nine of the fourteen save sites write null.
- [Phase 164.2]: 164.2.1-01: persistPointer takes an explicit keyId argument and handleConnectSuccess passes result.apiKeyId — a closure read is the PRE-connect key, and on the reuse arm it coincidentally equals the preselect id, so the WIRE test's responder answers a third distinct key id.
- [Phase 164.2]: 164.2.1-01 DEVIATION: the new component spec installs explicit storage doubles rather than the preselect spec's guarded clear — MEASURED on Node 25, window.localStorage.setItem is not a function, writeWizardState swallows it, and the seed silently never existed (SC-1c was passing for the wrong reason). An applied-ness probe in the seed helper now names that failure.
- [Phase 164.2]: 164.2.1-02: criterion 2 is CLOSED by two INDEPENDENT neuters, not one — the helper's key clause (7 RED arms incl. both component cases) and the call site's 4th argument (2 RED component cases, helper untouched). A single neuter at the helper cannot distinguish a correct helper the call site never feeds; the wiring needs its own proof.
- [Phase 164.2]: 164.2.1-02: criterion 3's REAL evidence is the six SEAMRIM-03 pins staying GREEN *under neuter A* — the whitespace-stripped clause grep is only a tripwire, since it detects a REWRITE of the source clause but not an additive narrowing. Both were taken; both hold.
- [Phase 164.2]: 164.2.1-02: `--reporter=verbose` is MANDATORY for any "these pins stayed green" claim — the default reporter prints zero occurrences of a passing test's title, so a file-level pass count cannot name a pin, and a `tail` on the log cuts the SEAMRIM names that sit mid-file.
- [Phase 164.2]: 164.2.1-02 DEVIATION (Rule 3): 8 pre-existing LOCAL-USERNAME violations in this phase's own PLAN/RESEARCH artifacts (from planning commit bedda506) reddened check-planning-hygiene and the full suite. Fixed at the cause with the repo's existing `<user>` placeholder convention. ⚠️ The scanner's needle is the LIVE `USER`, so it never fires on CI — a local-only gate that any phase skipping `npm test` will keep re-introducing.
- [Phase 164.2]: 164.2.1-02 MEASURED: `state.record-metric` and `state.record-session` BOTH clobber STATE.md's hand-set `progress:` block, contradicting the banner plan 01 left saying they were safe. No `state.*` handler may be assumed safe; re-read and restore the five lines after every call.
- [Phase 164.1.1]: Phase 164.1.1 plan 02: expansion arm ordering (G1,S1,O1,A1,U1,V1,N1) is load-bearing — arms mutating shared staleness logic (G1/S1) must run before arms depending on it, and arms sensitive to same-transaction now() pollution (N1) must run after every self-observability-row-producing arm. — Discovered via mutation-runner cross-arm interaction bugs; documented in the gate file's own header for future arms in this family.
- [Phase 164.1.1]: 164.1.1-04: escalation window set to 3600s (Claude's discretion, unspecified by CONTEXT.md) — Bounds Sentry noise to one capture/hour of sustained staleness regardless of future cron.schedule() cadence; the structured log still fires on every occurrence.
- [Phase 164.1.1]: 164.1.1-04 MEASURED: `state.add-decision` ALSO clobbers STATE.md's hand-set `progress:` block the same way `state.record-metric`/`state.record-session` do (see the line above from plan 02.1) — `completed_phases` 20→18, `percent` 45→41, plus two stray blank-line insertions at ~L205-208. Confirms the prior finding generalises to a third handler; treat every `state.*` write as suspect and diff before trusting it.
- [Phase 164.1.1.1]: 164.1.1.1-01: No-floor-move LANE-ONLY exclusion — skip execution plus the three "$out"-derived checks only; the static accounting (sentinel declaration, roster-vs-count coherence, n_arms<=RAISE-sites) stays outside the branch and runs for every file including the excluded one, so SENTINEL_FLOOR (11) and ARMS_FLOOR (213) never move.
- [Phase 164.1.1.1]: 164.1.1.1-01 MEASURED (re-confirms the pattern above, a fourth time): `state.add-decision` and `state.update-progress` both clobber the `progress:` block downward again this session (`completed_phases` 20→18, `total_plans` 201→203, `percent` 44→40, plus stray blank-line insertions at ~L252-255). Reverted both calls; kept only the decision text, applied by hand.
- [Phase 164.1.1.1]: 164.1.1.1-01: the static-accounting contract-test scenario counts occurrences of "completion sentinel OK: ALL 7 ARMS EXECUTED" rather than bare presence/absence, because test_sync_status_curated_sentence_survives.sql independently declares the identical "ALL 7 ARMS EXECUTED" text and a presence check could not distinguish the excluded file's line from that other file's.
- [Phase 164.9.3]: 164.9.3-01: CLAIMPAIR gate seeds a real parent row per partition id under the replica role; replica-only seeding fails at the claim with 23503 (same-transaction FK re-check) — Measured on the local-stack lane: W-INTRO red with 23503 on the strategy foreign key until parents were seeded
- [Phase 164.9.3]: 164.9.3-02: the migration's verify anchors pin PLACEMENT as well as text (each pre-rank clause must match between the ranked CTE opening and the deduped opening; the 2-arg C39 port between deduped and the batch UPDATE), so a later edit moving the guard post-rank, the rejected option (a), refuses at apply
- [Phase 164.9.3]: 164.9.3-03: the CLAIMPAIR gate's pg-lane SETUP list is the enqueue dedupe gate's list plus fixtures 29 and 36-fixture-compute-jobs-claim-token.sql, with the migration last; the template entries were kept because the lane run showed no need to drop any
- [Phase 164.9.3]: 164.9.3-04: each CLAIMPAIR twin mutates ONE body and ONE partition (OR TRUE inserted before the pre-rank NOT EXISTS, body chosen by measured nth) and stands down only that body-by-partition anchor; the VAC-04 acks are derived locally from --diff-bodies against origin/main and were cross-checked read-only against the PR's VAC-04 PROD MATCH hashes
- [Phase 164.9.3]: 164.9.3-05: the mutation runner and pg-lane run WITHOUT the shared lane lock (coordinator correction: the lock guards only the local-stack lane); both floors were pushed to measured+1 in ONE full run, whose two defects named each floor
- [Phase 164.9.3]: 164.9.3-06: the release is a MINOR bump to 0.108.0.0 (the migration changes the PROD claim path and auto-applies on merge); SC3 stays OPEN as a ship precondition in 164.9.3-MIGRATION-REVIEW.md (three reviewers before merge)
- [Phase 202]: 202-02: offset stretches are cut at the key mark day S (realized-basis era only); the literal reading is printed beside it
- [Phase 202]: 202-02: a strategy without a strategy-to-key map is unlinked and lands in (d) until plan 05 re-runs with strat_keys
- [Phase 202]: 202-02: final_attribution.py pinned at sha256 prefix 8a62ca3b1215; contradicts is judged for (b) scopes only and before unbound
- [Phase 202]: 202-03: b3 out_of_window_flow is correct behaviour (k15 bybit, not full-history; counterfactual still blocks); window_truncated left unexplained by the plan rule because b6's prediction disagrees with its stored reason; decision on how to read b6 is open
- [Phase 202]: 202-06: groups.json is a list of lists with the group representative first (final_attribution.py's parse shape); all 14 moved scopes are singleton series, so 14 whole-scope row reads
- [Phase 202]: 202-06: c1 pair valid by the D-04 amended content rule; 14 of 54 scopes and 6 of 7 books moved across a deploy-free nightly; prediction 1 failed (s2, s5, s8, s13 outside the set), 4 and 5 held
- [Phase 202]: 202-05: no commit between the two worker commits meets the evidence rule for s6, s9 and s10 (evidence.json is empty), so they stay (d); s1, s15 and s16 pass the offset test and move to (b): b 1142, d 72
- [Phase 202]: 202-05: lead outside the rule, the worker MT5 server clock went from fixed 7200 to the US rule on 2026-11-03; every MT5 strategy re-derived across it moved (s6, s9, s10 and s2, s5, s8, s13); bucket wording for a recorded worker setting needs a founder decision
- [Phase 202]: 202-07: final_attribution.py (hash 8a62ca3b1215) run unchanged gives b 36, d 1178 of the 1214; the alternative reading with undefined one-day stretches not counted gives b 1142, d 72. Both reported; the founder then chose the alternative (D-15), so the attribution of record is a 0, b 1142, c 0, d 72 and the pinned reading is lineage.
- [Phase 202]: 202-07: D-12 routed by the plan's rule to reopened=yes reason=component_disagrees (b6 truncation line, plan 03 rule unamended per D-14); returned to the founder as a checkpoint. D-14: b6's curve counts k18 alone, named at function level only.
- [Phase 202]: D-14 closed to D-17 (founder 2026-11-07): D-14 closed as intended behaviour, no flag (b6 and b5 omit unknown-account revoked Bybit keys by `departed_history_inclusion`); D-15 an undefined one-day stretch is not a fail (b 1142, d 72 of record); D-16 bucket (c) is not widened, the MT5 clock lead is booked as TODOS 202-MT5-CLOCK-LEAD-01; D-17 b3 is not re-opened, its `window_truncated` investigation is Phase 203 B3TRUNC
- [Phase 194]: D-05 (founder, Show don't flag) overrides the plausibility wording of SC-4 and TRUST-05; recorded in ROADMAP and REQUIREMENTS
- [Phase 194]: Engine-constant alignment (365 vs 365.25, ddof 0 vs 1) booked as 194-ENGINE-CONSTANTS, not decided by any D-0x
- [Phase 194]: 194-03: D-15 verdict in figure-gate.ts (total record withholds, window only qualifies); missing-last list contract in list-figures.ts; Scenario VaR/CVaR on historicalVarCvar
- [Phase 155]: 155-01: ordinal labels are sealed into the capture manifest at seal time; an unlabelled ordinal is refused — a label cannot be edited after sealing, and an unlabelled account can never reach a verdict
- [Phase 155]: 155-01: verdict renderer and JSON accept only the typed Verdict; AccountVerdict refuses a label with a 5+ digit run — redaction of the tracked record is a type, not a review habit
- [Phase 155]: 155-02: census-inception and census-flags folded into census-accounts (identity_* and flag_keys columns); census orders by numeric ordinal so k10 follows k9
- [Phase 155]: 155-08: flag classes are a proposal for 155.2 sign-off; digit_run_5 ignores decimal fraction digits so ratio_3sf output never trips the record scan; census/findings CLI writes nothing when its rendering trips a rule
- [Phase 155]: 155-11: added a supplementary picker-window rehearsal beside the plan's explicit windows, since the plan windows are all refused on the real capture
- [Phase 207]: D-05: real ErrorBoundary path shipped in the cross-boundary test; the hand-built-props fallback was not needed
- [Phase 209]: D-03 held: seam log renderer untouched; Sentry path uses its own scrubSeamErrorForCapture
- [Phase 209]: D-05/A2: placeholder covers every non-Error object with no allowlisted field, including arrays and URL/Date/class instances
- [Phase 209]: 209-02: scrubSentryEvent withholds unwritable token-holding values at the nearest writable parent and returns a minimal replacement event (never null) for both hooks; outer try/catch added as a safety net
- [Phase 209]: 209-03: malformed og id is a not-found behind isUuid(id): no read, no log, long cache, Sentry slot untouched; P3 status assertion made non-vacuous via mock status
- [Phase 209]: 209-04 D-13: validate-and-encrypt body guard copied exactly from create-with-key, no new error code; the parse rejection is swallowed (credential hygiene, Pitfall 5)
- [Phase 209]: 209-04 D-14: both emission censuses moved on purpose (KEY_MISSING_REQUIRED_FIELD 2 to 3, expectedSites 12 to 13, rosterFloor stays 4)
- [Phase 209]: 209-05 D-15/D-16: create_scenario_share listed in MUTATING_RPC_NAMES, route call made a plain typed one-line literal, and a positive-control pin (RED under cast, unlisted name, removed audit call) keeps the listing from going decorative
- [Phase 226]: 226-01: soak unit failure is INCONCLUSIVE (unit_unresolved), no USD fallback; unit floors threaded into all five USD reads; USD_FLOORS defaults keep existing helper tests untouched
- [Phase 226]: 226-02: the redundant pre-walk classify_deal pass is dropped; combine_mt5_deal_ledger raises on an unknown type first, so the services.mt5_deals import block is gone
- [Phase 226]: 226-02: the soak walk handles a fixed integer server offset only (RESEARCH A4); a DST-aware soak needs the walk extended and re-fuzzed
- [Phase 226]: 226-03: the soak judges the published returns by its own timed-day set (walk.timing); a day it and the fold disagree on is a named attribution_check mismatch (OQ2)
- [Phase 226]: 226-03: _WalkDayTiming.pnl keeps the two contract fields; the closing deal's instant must resolve but is not stored
- [Phase 226]: 226-04: _walk_day_guard and _WALK_PNL_DOM_RATIO are soak-owned and the ratio is drift-pinned to nav_twr.PNL_DOM_RATIO; the infinity-only timed kind is retired for timed_day_not_finite
- [Phase 226]: 226-05: _MIN_CHECKED_SHARE = 0.5 set from fixture shares (2/3, 4/7, 1/200), not a live soak record; timed days passing the cohort compare count as certified; quiet tiny-base days stay in flat; vacuous stays checked == 0
- [Phase 226]: 226-05: tiny-base NaN is explained by the soak-owned _walk_tiny_base_days (constants pinned to services.tiny_base) and the untimed branch moved onto _walk_day_guard (OQ4 complete)

### Decisions (execution-time, Phase 140.2)

- **140.2-08 (SEAMCORE-06 — `MIN_REDACTABLE_SECRET_LENGTH` = 12 is DERIVED, not picked):**
  the shortest members of the preserve list (`ENOTFOUND`, `ETIMEDOUT`, `EAI_AGAIN`) are
  **9 characters**, so any secret candidate at or near that length cannot be told apart
  from prose and substring-replacing it destroys the syscall token — TRAP-1's
  over-redaction half. A candidate below the floor is **REFUSED** and the refusal is
  SIGNALLED in the line (naming the env var, never its value), because a line that may
  be under-redacted must say so. Ledger row **M33** lowers it to 3 and the message body
  becomes `code: 'E<redacted>REFUSED'`.

- **140.2-08 (the redaction leaf is the ONLY scrubber):** `finalize-wizard`'s route-local
  pair is DELETED, not kept alongside. It knew exactly one env secret, was unreachable
  from the core and both clients (where undici actually produces the leak), and had no
  minimum-length refusal. Its replacement comment deliberately **does not name the
  deleted identifiers** — the acceptance grep would otherwise match its own prose.

- **140.2-08 (scrubbing lives at the chokepoint, not at N call sites):** folded into
  `captureToSentry`, closing all 10 seam captures **and every other capture repo-wide**
  by one edit. Ten sites each remembering to scrub is TRAP-5's "3 of 5" shape, and
  Sentry is a THIRD PARTY — "the caller will remember" is not a control. ⚠️ The Sentry
  clause is **ADDITIVE**: a `captureException`/`captureMessage` grep across the core,
  both clients and all three seam route files returns **ZERO**.

- **140.2-08 (the breaker's transition event):** exactly four fields
  (`breakerKey`, `failures`, `cooldownS`, `correlationId`), asserted as an EXACT key set
  so a future field carrying a path or a header reddens rather than ships. `breakerKey`
  comes from the **verdict** (meaningful only because 140.2-06 made keys per-dependency);
  `correlationId` is `<key>@<armedAtMs>`, derived from the LOCK so the OPEN and CLOSE of
  one lock share it — a request-scoped id could not, because the request that trips a
  circuit is never the request that observes it heal. **CLOSE** fires on the first
  observed tombstone read, deduped per lock per instance; **no half-open state machine
  and no probe scheduler were built** (TTL expiry IS the transition — locked decision 3).

- **140.2-08 (a preserve assertion must read the LINE, not the scrubber's report about
  it):** found while observing M33. The collision notice NAMES the tokens it destroyed,
  so `toContain("ECONNREFUSED")` passed on a body mangled to `E<redacted>REFUSED` — a
  self-referential oracle wearing a different hat. Preserve assertions now strip the
  notices and assert the token IN SITU.

- **140.2-08 (finding, closed):** three error-derived console sites in `finalize-wizard`
  that **no predecessor SUMMARY accounts for** — the body JSON parse, the strategy
  lookup and the finalize RPC. Five structurally identical Supabase `.message` reads in
  the same file were already scrubbed and these three were not. All closed, and the
  log-coverage guard's `*Err`/`error` naming half now stops a fourth appearing.

- **140.2-08 (correction to the plan's premise):** `keys/[id]/permissions` carries **NO**
  per-request credential — the exchange credentials are decrypted inside the Python
  service, never in that route. Recorded rather than invented.

- **140.2-09 (TS-04 / SC7 — ROADMAP SC7's "all nine" is FALSE; corrected in place):** the
  behaviour-derived answer is **6 reachable from `analytics-client`, 5 live, 1 dead, 3
  unreachable by construction**. Re-derived independently: `grep -rn
  "key_func=partial(tenant_or_platform_key" analytics-service/routers/` → 9 sites, each
  route path then grepped across `src/` and the hit READ. `fetch-trades` is reached only
  by an eslint-allowlisted debug raw fetch; `csv/validate` and `verify-strategy` have
  their TS routes re-targeted to `/process-key`, so the Python routes of those names have
  ZERO TS callers. **Those three now have no owner** — whether to flip them or retire
  them as dead is a real open question this plan did not answer.

- **140.2-09 (the cheap pass was available and REFUSED):** SC7's own test clause ("prove
  tenant A cannot consume tenant B's allowance on at least one of the nine") is
  satisfiable with **zero signature changes** via `runPortfolioOptimizer` /
  `findReplacementCandidates`, both of which already carried an actor id. Taking it would
  have satisfied the letter while leaving key-connect (which spends TWO tokens per
  attempt) and the 20/minute optimizer on a platform bucket. Delivered on all five LIVE
  routes instead.

- **140.2-09 (`tenantId` is REQUIRED on `analyticsRequest`, so ALL NINE wrappers mint):**
  optional would permit an identity-less tenth wrapper — the instance-not-class defect.
  Required forced `evalMatch`, the one wrapper with no identity of any kind, to gain one,
  giving an **eighth** route call site beyond the plan's seven. The claim is INERT on
  `match/recompute`, `match/eval` (no Python limiter — TS-21) and `simulator` (still
  IP-keyed — TS-30); minted there anyway rather than special-cased, with a comment saying
  do not optimise it away.

- **140.2-09 (`TenantIdentity` is a one-field OBJECT, not a bare string):** on
  `validateKey`/`encryptKey` a bare `userId: string` sits directly beside `passphrase` —
  a transposition COMPILES and mints the tenant claim over a user-chosen secret, putting
  a credential in an outbound header and collapsing every caller into one bucket keyed on
  it. The object makes it a type error. The five wrappers that already carried
  `actorId`/`userId` keep their string params (no adjacent secret; churn = scope creep).

- **140.2-09 (fail-loud on a missing secret CHANGES the production consequence):**
  `INTERNAL_API_TOKEN` is read at CALL time (never module scope) and its absence THROWS —
  an empty secret still produces a syntactically valid claim that fails `compare_digest`,
  so silence would have made SC7 a production no-op with a fully green suite. The mint
  therefore sits **OUTSIDE** both clients' transport `try`: inside, a refusal would be
  rewritten as "not reachable"/502, i.e. a config fault wearing a dead-Railway costume.
  `process-key-client` returns its existing 503 shape rather than throwing, because
  `postProcessKey` has never thrown at its five caller routes and none has a catch.

- **140.2-09 (the claim is deliberately NOT on the seam-redaction secret list):**
  considered and rejected. It is a derived MAC over a public user id with a 300 s life —
  a short-lived public credential, not a secret — and 140.2-08's leaf redacts by env-var
  NAME, which a per-request value cannot have. Recorded so the omission does not read as
  an oversight.

- **140.2-09 (the plan's own done-criterion was unsatisfiable):** `grep -rn "createHmac"
  src/` cannot return one site — `alert-ack-token.ts`, `demo-pdf-token.ts` and
  `pdf-render-token.ts` are three PRE-EXISTING, unrelated HMAC token systems. Satisfied
  the honest criterion instead: exactly one **tenant-claim** mint
  (`grep -rn 'createHmac("sha256", secret).update(signed)' src/` → 1).

### Decisions (execution-time, Phase 140.1.1)

- **140.1.1-06 (survivors #1/#2 — pin the CLASS by its HIERARCHY, never one member):**
  the old S-06a oracle raised exactly `ccxt.ExchangeNotAvailable`, which in ccxt 4.5.49
  is a `NetworkError` — so BOTH narrowings kept it inside the 424 arm and both mutations
  shipped green while `RateLimitExceeded`/`PermissionDenied` answered **500**. The
  parametrisation deliberately **straddles both ccxt roots** (`ExchangeError`:
  `PermissionDenied`/`AuthenticationError`/`ExchangeError`; `NetworkError`:
  `RateLimitExceeded`/`RequestTimeout`/`DDoSProtection`/`ExchangeNotAvailable`), so no
  single narrowing can satisfy it. The **non-ccxt `RuntimeError` control lives INSIDE
  the parametrisation** on purpose: a "fix" widening the arm to `except Exception` would
  satisfy all seven venue rows and fail that one — the SPLIT is what is pinned, not the

  424. The pre-existing detailed 500 test is left byte-unchanged (TRAP-9 cuts both ways).

- **140.1.1-06 (survivor #7 — a suppression window needs OBSERVED EXPIRY):** asserting
  `capture_message.call_count == 1` against a **free-running** clock is satisfied by any
  window at least as long as the test's own runtime, which is why `300.0 → 1e18` shipped
  green. Rewritten onto a **driven clock** in three phases (fire ⇒ 1; +299 s inside ⇒
  still 1; **+301 s past ⇒ 2**) with `300` as a literal typed into the test. Phase 3 is
  the half a never-expiring window silences, and it is the assertion the mutation reddens.
  The clock is injected by substituting `routers.internal`'s **`time` module attribute**
  (a `_FakeClock`), not by patching stdlib `time.monotonic` globally — `internal.py` uses
  `time.monotonic` and nothing else, so the stand-in is complete and scoped.

- **140.1.1-06 (survivor #12 — an inequality against a DIFFERENT constant is not an
  oracle):** `!= AUTH_FAILED_DETAIL` is satisfied by junk copy, by `""` and by a stack
  trace. The MT5-unconfigured sentence is now pinned by **equality against a string
  literal typed into the test** (never imported from `routers.exchange`), with the
  inequality KEPT as a second guard.

- **140.1.1-06 (M-15 — the fence compares SETS and NEVER counts):** RESEARCH C-20 proves
  the "six" was a **coincidence** — two returns collapse onto one shape (both
  `_wizard_duplicate_reply` call sites) while one expands into two (`_run_validate_only`),
  and one collapse cancelling one expansion is what made six look meaningful. A
  count-based replacement would have looked right and meant something else. The new fence
  walks `routers/process_key.py`'s AST and asserts a **set of 8 fingerprints** (5 wire
  shapes + 2 delegation edges + 1 delegated error envelope) — sorted top-level key names
  for a dict, callee name for a delegation, and a bare-`Name` return resolved to **every
  key ever assigned to that local** (dict literal + conditional subscript adds, so
  `_run_validate_only`'s optional `preview`/`daily_returns_series` are inside the
  fingerprint). Direction: **source-derived ACTUAL vs pinned-literal EXPECTED** — the
  opposite of the deleted literal-vs-literal-in-one-file form.

- **140.1.1-06 (M-15 — the 200-capable filter is load-bearing, checker W-4):** a return is
  200-capable iff it has NO `status_code=` keyword or a literal `200`, applied BEFORE
  fingerprinting. The same handler returns `JSONResponse(status_code=…)` at six error
  sites (401 `:1081`, 422 `:1108`/`:1131`, **403** `:1160`/`:1467`, **424** `:1439` — plan
  02's venue-transient arm). A naive walk would either redden on a legitimate error arm or
  **silently widen** the pinned set, reintroducing the exact defect class the fence exists
  to catch. A companion test names 403 and 424 as excluded (**membership, not equality** —
  so the W-4 probe's added 418 does not redden it) and **fails loud** on a computed
  `status_code=`. Nested `def`s are skipped (`process_key` defines `_write_audit_sync`
  inline; a closure's return never reaches the wire).

- **140.1.1-07 (survivors #3/#4 — pin a key function by its CONSEQUENCE, never its
  IDENTITY):** `assert limiter._key_func is default_platform_key` holds for **any body**.
  `return ""` then ships green AND is silent — slowapi's `__evaluate_limits` builds
  `args = [limit_key, limit_scope]` and only counts a hit `if all(args)`, so an empty key
  takes the `else` branch, logs one `"Skipping limit"` line, and the route is **unlimited
  forever**. The module documented this hazard in prose at `rate_limit.py:152-154` and
  nothing enforced it. The fix is a **driven trip**: real HTTP requests through a route
  declaring NO `key_func`, asserting a 429 actually arrives. Two structural
  requirements — (a) a **throwaway** `FastAPI()`, because every production route declares
  an explicit `key_func` and therefore **no production route exercises the singleton
  default at all**; (b) decorate **once at module scope**, because slowapi APPENDS to
  `_route_limits` on every decoration and all copies share one bucket. Also pin the probe
  itself (its limit value and that its `key_func is default_platform_key`), or the probe
  can silently become vacuous evidence.

- **140.1.1-07 (survivor #8 — an oversize guard needs a WORK spy, and the fixture must be
  VALID-but-oversized):** the obvious fixture — 513 chars of junk — **would not have
  reddened**, because without the length bound `rsplit(".", 2)` raises `ValueError`, the
  never-raise `except` swallows it, and `is None` holds either way. The survivor would have
  been recorded closed on a test that could never fail for it. Use a **correctly minted,
  fully valid, merely oversized** claim (437-char payload + `.` + 10-digit exp + `.` +
  64-hex MAC = exactly 513): with the guard it is refused before the MAC; without it, it
  is **accepted**. And because the guard's purpose is refusing *work*, the oracle needs an
  `hmac.new` spy asserting **zero** calls — substituting the module's `hmac` MODULE
  attribute (plan 06's `_FakeClock` idiom), with a negative control asserting an ordinary
  claim reaches the MAC exactly once.

- **140.1.1-07 (survivor #5 — a bound satisfied by the degenerate value is not an
  oracle):** `assert 0 < seconds <= 3600` passes for `1`. A wrong-but-small `Retry-After`
  is the **retry-storm shape** — the header that exists to prevent a stampede causes one.
  Replace with a **tight band** (`> window * 0.9`) on a freshly-reset bucket, its
  arithmetic derived from the route's **declared limit string typed into the test**, never
  from the function under test. Per §9-M8 the mutation targets the computation
  (`main.py:458-487`) while the oracle reads the **header** (`:526`) — different lines on
  purpose, so the oracle observes the wire.

- **140.1.1-07 (survivor #11 — when one survivor has TWO sites, the RED ASYMMETRY is the
  proof):** the same `==`→`startswith` mutation at `rate_limit.py:333`
  (`tenant_rate_limit_key`, `/process-key`) and `:417` (`tenant_or_platform_key`, the nine
  ex-IP-keyed routes) reddened a **different single test each time**, with the other green.
  A single "covers the anon arm" test would have reddened for both and proved nothing about
  the second site. The review named only `:333`; testing it alone is 1 of 2. Run
  `grep -n` inside each cycle to prove exactly one line was mutated.

- **140.1.1-07 (reconcile collection vs run counts rather than assuming):** `--collect-only`
  reported 4837 while the run accounted for 4839. Traced, not waved through: two
  **module-level** collection skips (`pytest.skip(..., allow_module_level=True)` at
  `test_equity_reconstruction_integration.py:38` and `test_equity_reconstruction_live.py:34`)
  are counted as skips by the runner but are not test ITEMS, so `--collect-only` never lists
  them. 4837 items = 4743 passed + 94 item-skips; +2 module-skips = 96. Pre-existing, proved
  by re-running `--collect-only --ignore=<the new file>` → 4823 = 4837 − the plan's own 14.

- **140.1.1-05 (PYAPIFIX-01 direction — the TYPESCRIPT consumer changed, not Python):**
  `queued` (a job fact) and `code`/`idempotent` (a submission fact) are **orthogonal**, and
  `_resume_duplicate_job` exists precisely to produce the state where both are true — the guard
  encoded a mutual exclusion the domain does not have. The rejection is **deleted** and the union
  widened; the SAME edit bought the teeth back with three invariants (non-empty `code` on either
  arm; `idempotent` present ⇒ `true` **and** `code === "WIZARD_DUPLICATE"`; `verification_id`
  string retained on the `queued:true` arm), each pinned by a negative fixture case in BOTH
  languages. ⚠️ The pairing is enforced **one-directionally by design**: `code ===
  "WIZARD_DUPLICATE"` **without** `idempotent` was legal before 140.1 and nothing retired it, so
  enforcing the converse would reject a shape the contract still permits. The `ok` + `job_state`
  discriminant TS-01 suggested was **NOT** adopted — both TS forward arms still drop `job_state`;
  that is 140.2's call and `route.test.ts` now pins the current forwarding.

- **140.1.1-05 (M-11 — record and defer; now ledger row TS-33, NOT implemented):** onboard's
  double-submit protection is **UNWIRED, not broken** — protection is job-level only, and it is
  unreachable because no live caller sends `wizard_session_id`. **CHOSEN:** wire the mechanism that
  already exists — ONE payload field at `finalize-wizard/route.ts:840-851`. **REJECTED:** porting
  `Idempotency-Key` from `allocator/scenario/commit/route.ts` — needs a migration, and M-19 records
  that migrations auto-apply to PROD with no branch protection; building a second mechanism before
  wiring the first is the point-fix-a-class antipattern this programme exists to stop. **REJECTED:**
  hardening the Python dedupe as dead code — produces a green diff while the real gap stays open.
  **Ordering (binding): strictly AFTER PYAPIFIX-01** — adding the field first converts H-5 from
  latent into a live 502. TS-01 is now DONE, so the constraint is **satisfied**.

- **140.1.1-04 (OQ-2, the code string):** `ADAPTER_INIT_FAILED` — **not**
  `EXCHANGE_INIT_FAILED` (semantically names the venue, contradicting a
  SERVICE-PERMANENT verdict in the one field 140.2 discriminates on) and **not**
  `INTERNAL` (the S-06b analog's code — PATTERNS said copy the shape, not the string;
  collapsing a distinct greppable class into the generic bucket destroys the
  discriminator's value). Registered in `STATUS_CONTRACT.md` §7 for 140.2.
  `EXCHANGE_INIT_FAILED` is **retired** at zero raise sites repo-wide.

- **140.1.1-04 (PYAPIFIX-03 is a 3-SITE CLASS):** closed at `internal.py:421` (B1, the
  review's only named site), `exchange.py:447` (B2), `portfolio.py:2269` (B3 — named by
  NOBODY; found only by the pattern-mapper because British "initiali**s**e" defeats the
  grep). One code, one copy, three sites. B4 (`portfolio.py:2513`, the SAME function's
  second `create_exchange`, already 500) is the in-repo proof the class was real and is
  **byte-unchanged**. **Durable lesson recorded in `STATUS_CONTRACT.md`: the enumeration
  predicate is "an `except` arm around a callee that performs no network I/O" — a
  BEHAVIOURAL property, never a copy string.**

- **140.1.1-04 (`ValueError` → 400 preserved at all three sites):** an exchange name
  absent from `EXCHANGE_CLASSES` IS caller input. All three arms byte-unchanged and now
  pinned by tests, so the remap cannot later widen into "every escape is a 500". No dead
  `ValueError` arms were added — all three already had one.

- **140.1.1-04 (M-14, and why the ZERO case is the load-bearing test):** the
  `service_key.mismatch` line MUST stay inside `if provided:`. Proved falsifiable by a
  neuter probe rather than assumed: dedenting it one level turns **only** the
  absent-header 0-event test RED (1 failed / 3 passed) — all three positive tests stay
  green. A suite without that assertion would have accepted a log line firing on every
  unauthenticated prober, burying the signal exactly as C-11 was buried.

- **140.1.1-03 (PYAPIFIX-01 mechanism):** the guard predicate was **extracted to a pure
  leaf** (`src/lib/process-key-onboard-contract.ts`, **zero import statements**, both
  symbols exported) rather than exported in place. Exporting in place is legal on Next
  16.2.11 but unusable: `route.ts`'s import graph needs **10 `vi.mock` blocks**
  (`next/server`, `server-only`, supabase, ratelimit, email, …), and a contract test
  wrapped in ten mocks is the "second pair of mocks" PYAPIFIX-01 forbids. `route.ts`
  imports the predicate back — **exactly one implementation exists repo-wide**. Logic
  byte-identical (diff vs origin = two hunks, both the word `export`); the
  mixed-envelope rejection is intact, plan 05 owns inverting it.

- **140.1.1-03 (route.ts import shape, Rule 3):** `route.ts` imports **only the
  predicate**, not the type — the type applies via the `body is` narrowing, so naming
  it produced a NEW eslint `no-unused-vars` warning. Comment at `route.ts:19-21`
  records why.

- **140.1.1-03 (fixture is COMMITTED, never generated):**
  `analytics-service/tests/fixtures/process_key_onboard_contract.json` is tracked in
  git because `ci.yml`'s `python` (`:933`) and `frontend-test` (`:206`) jobs are
  **siblings with no `needs:` edge** — a generated golden file is invisible to the
  other job. 5 cases: 2 positive (the real emitted shapes) + 3 negative; N3
  (`queued:true` + `code:"OTHER"`) is the anti-degradation case that stops plan 05's
  widening collapsing to `() => true`.

- **140.1.1-03 (contract-test harness, OQ-1):** the pytest drives the **FULL
  `main.app`** stack (so `verify_service_key`/`_gate_process_key` run), not the bare
  router — a contract test that bypasses the auth middleware is not proving the wire
  shape. The **only** patched symbol is `routers.process_key.get_supabase`; the reply
  builder and handler are never patched, and nothing is imported from
  `routers.process_key`. Both duplicate arms are selected **by DB state alone**
  (`draft` → `queued:true`/`enqueued`; `published` → `queued:false`/`not_applicable`)
  from a byte-identical request body.

- **140.1.1-03 (equality split by intent):** key set exact + the five discriminant
  values (`ok`, `code`, `idempotent`, `queued`, `job_state`) exact +
  `verification_id`/`correlation_id`/`status`/`trust_tier` by **type only** — they are
  per-request identifiers, and pinning their values would pin the fake rather than the
  contract.

- **140.1.1-02 (PYAPIFIX-02 fix shape):** an **ALLOW-LIST of PERMANENT codes defaulting
  to transient** — `PERMANENT_VALIDATION_ERROR_CODES` in `services/exchange.py`, next to
  the assignment sites it classifies. An unknown future venue code fails SAFE (retryable);
  a caller-fault code must be NAMED to become permanent. `MISSING_SCOPE` is allow-listed
  (reachable via the deribit `scope_detail` arm) or a permanently-missing read scope would
  be retried forever.

- **140.1.1-02 (`_envelope_error` shape):** the `recoverable` derivation reads BOTH
  universes — the shared permanent allow-list AND the route's own
  `_ROUTE_TERMINAL_ERROR_CODES` — because they fail safe in OPPOSITE directions (unknown
  venue code → recoverable; unknown route code → terminal). A new
  `recoverable: bool | None = None` parameter lets an arm STATE a verdict the callee cannot
  derive; the 424 arm does, which is the only way an adapter-set `VALIDATION_UNEXPECTED`
  can carry `true` while our own fallback carries `false`.

- **140.1.1-02 (W-3, long_fetch):** `services/ingestion/long_fetch.py` is left
  **byte-unchanged**. Its local `permanent_codes` omits `MISSING_SCOPE`, so re-pointing it
  at the shared constant would silently flip the worker retry path transient→permanent — a
  production behaviour change named in no requirement. Divergence recorded in the
  constant's docstring and in `140.1.1-02-SUMMARY.md`, deferred not overlooked.

- **140.1.1-02 (M-4 carve-out):** `routers/exchange.py:145`, `:152`, `:505` are ENUMERATED
  and DEFERRED as **BLOCKED-BY: TS-05** (migrating them to `service_error(424)` turns
  `body.detail` scalar→object → `"[object Object]"` dead-end render until TS-05 lands).
  Both 400 and 424 are 4xx ⇒ breaker-inert ⇒ no attributability change today.
  `.planning/REQUIREMENTS.md:89` amended to say so; plan 140.1.1-05 owns the
  TS-OBLIGATIONS pairing row.

- **140.1.1-01 (PYAPIFIX-04 placement):** the scalar-`detail` guard lands in
  `service_error_body`, NOT `_validate`. Both entry points (`service_error`,
  `service_error_response`) call BOTH functions, so either location gives complete
  coverage — but `_validate` has no `detail` parameter, so putting it there means
  widening a private signature and threading a sixth argument through two call sites.
  Consequence: PYAPIFIX-06 lands in `_validate` and PYAPIFIX-04 in `service_error_body`,
  so they cannot collide in one hunk despite CONTEXT calling them "the same function".

- **140.1.1-01 (OQ-4b, 429 retryability):** a `429` carries `retryable: true` rather than
  exempting 429 from the `retry_after` ⇒ `retryable` rule. The alternative emits
  `retryable:false` in the body beside a `Retry-After` header on the wire — the
  self-contradicting response R-1 forbids. The 424 arm is the in-file precedent for a
  retryable 4xx. `STATUS_CONTRACT.md` §1 gained a dedicated **CALLER, THROTTLED** row in
  the same plan (C-21: the arm ships already-falsified otherwise).

- **140.1.1-01 (C4(a) form, checker W-2):** the 503 `Retry-After` source guard uses
  `RETRY_AFTER_SECONDS.get(dependency)`, never a bare index. `kek` and `egress-proxy`
  pass the arm's `SERVICE_DEPENDENCIES` membership check but are deliberately absent from
  the table, so a bare index would raise `KeyError` — contradicting the module's
  documented "the guards raise `ValueError`" posture. Pinned by a test asserting
  `pytest.raises(ValueError)` for exactly those two.

- **140.1.1-01 (C3 form):** the 500-`dependency` guard is **MEMBERSHIP**
  (`dependency is not None and dependency not in SERVICE_DEPENDENCIES`), never
  PROHIBITION. Six live sites legitimately name one of ours and seven pass `None`; a
  prohibition reading reddens all thirteen. The four permitted-dependency cases plus the
  `None` case in `test_error_contract_500_dependency.py` exist only to fail if someone
  later "tightens" it.

- **140.1.1-01 (C4 scope, deviation Rule 2):** `STATUS_CONTRACT.md` §3 carried the same
  unqualified "never inlines a number" claim as the code docstring, which the new
  Retry-After-required 429 row would have contradicted. Narrowed alongside the two
  mandated edits, naming the same two helper-bypassing sites (`internal.py:227`,
  `main.py:526`). C4's unguardable half is **documented, not declared closed**.

### Decisions (execution-time, Phase 140.1)

- **140.1-01 (PYAPI-01 SQL half):** uniqueness on `strategy_verifications` is tenant-scoped via
  `UNIQUE (strategy_id, wizard_session_id)` — Option A. The table has NO `user_id` column
  (16 columns verified against the live catalog), so `strategy_id` is the tenant key, matching
  the owner RLS policy's own derivation. Option B (add `user_id` + partial unique) rejected:
  backfill + a write-path change at every SV insert site.

- **140.1-01:** single transactional migration, NOT `CONCURRENTLY`. Measured PROD row count = 20
  (TEST = 0), ~5,000× under the ~100k rule from `20260510173005:75-82`. New index name
  `strategy_verifications_strategy_wizard_session_uniq`; the old name is never reused (would make
  `CREATE UNIQUE INDEX IF NOT EXISTS` a silent no-op). Migration
  `20260726000225_strategy_verifications_tenant_scope_uniq.sql`, applied to TEST with the
  filename timestamp stamped in `schema_migrations`.

- **⚠️ PYAPI-01 is NOT closed by 140.1-01.** The SQL gate A1–A5 all pass with the Python query
  half unfixed. BOTH unscoped service-role read sites — `routers/process_key.py:722-728` and
  `:895-901` — must be scoped by Plan 140.1-02 or the cross-tenant class stays open.
  → **RESOLVED by 140.1-02 (`ca9a9235`).** Both sites now scoped (`:930`, `:1009`); PYAPI-01
  ticked in REQUIREMENTS.md. The PROD deploy-skew window noted below is closed by that commit.

- **140.1-02 (PYAPI-01 Python half):** the pre-check had to **MOVE** below the `strategy_id is
  None` branch before it could be scoped at all — at its old position `strategy_id` did not
  exist yet. That one move also un-shadowed the csv-finalize branch (C-20). A scoped read is
  necessary-not-sufficient because `strategy_id` is caller-supplied, so a `strategies` id+user_id
  ownership gate runs ahead of the first read. **Missing `context.user_id` on a non-teaser flow
  fails CLOSED (403 `STRATEGY_NOT_OWNED`)** — a row cannot be owned by nobody, and treating
  absence as a skip would make the gate opt-out by omission. Blast radius verified zero: every
  non-teaser caller that sends a `strategy_id` already forwards `user_id` (`keys/sync:417`,
  `finalize-wizard:1310`, `validate-and-encrypt:210`, `csv-finalize:1183`); there is no
  `internal_report` caller in `src/`.

- **140.1-02 (PYAPI-09):** `queued` redefined from "this call reached the enqueue" (unobservable,
  and false by construction on the duplicate path) to **"a non-terminal `compute_job` exists for
  this verification at the moment of reply"**, and the duplicate path now MAKES it true by
  re-calling `enqueue_compute_job`. New `job_state` discriminator with three literals —
  `not_applicable` / `running` / `enqueued` — on BOTH `WIZARD_DUPLICATE` emitters, which now
  share one reply builder. Re-enqueue is gated on the SV row still being `draft`: the shared RPC
  dedupes only over non-terminal JOB statuses, so an ungated replay of a finished session would
  mint a job per refresh. That shared-RPC behaviour is pinned by
  `supabase/tests/test_enqueue_compute_job_dedupe_non_terminal.sql`.
  ⚠️ Discovered while fencing it: the dedupe has **TWO** layers — the RPC's optimistic SELECT
  *and* the partial unique index `compute_jobs_one_inflight_per_kind_strategy`.

- **140.1-03 (PYAPI-05 contract):** the four-class contract is a committed artifact at
  `analytics-service/docs/STATUS_CONTRACT.md` with the executable half in
  `services/error_contract.py`. **The R-2 envelope always lives at `body.detail`** — FastAPI's
  default handler serialises `HTTPException` to `{"detail": <detail>}`, and
  `service_error_response()` (for `BaseHTTPMiddleware` sites that must RETURN) nests it
  identically, so 140.2 has ONE envelope location regardless of mechanism. Precedent:
  `routers/simulator.py:453` already raises a dict `detail`.

- **140.1-03:** **on a `424`, `dependency` names the caller's VENUE**, not one of ours — the
  envelope's key set is fixed, so this is how Q2.2's "venue name in the body" is satisfied
  without adding a key. `error_contract._validate` REFUSES a `424` whose `dependency` is one of
  our service dependencies, so the two vocabularies cannot collide by accident.
  `RETRY_AFTER_SECONDS` holds only dependencies with a genuinely transient arm
  (`mt5-gateway: 30`, `supabase: 15`); `kek` / `egress-proxy` are absent on purpose because
  advertising a wait for a permanent fault contradicts R-1.

- **⚠️ 140.2 OBLIGATION (140.1-03) — `body.detail` is now an OBJECT on deliberate 4xx/5xx from
  `service_error`.** The three Class-5 TS sites doing `err.detail ?? "..."`
  (`analytics-client.ts:179`, `keys/[id]/permissions/route.ts:147`,
  `ScenarioCommitDrawer.tsx:622`) will render `"[object Object]"` until 140.2 reads
  `body.detail.detail` / `body.detail.code`. This does NOT apply to the 422/429 handlers
  (140.1-08), which keep a scalar top-level `detail`. Nine numbered obligations O-1…O-9 are
  written into `STATUS_CONTRACT.md` §6 so they survive without this file.

- **⚠️ 140.2 OBLIGATION — the `queued`/`WIZARD_DUPLICATE` contract changed.** Two TS readers are
  now stale and must be fixed in 140.2 (NOT edited in 140.1): `keys/sync/route.ts:438` branches
  on `queued === false && code === 'WIZARD_DUPLICATE'`, a combination resync can no longer
  produce at all; `finalize-wizard/route.ts:1419-1420` documents `{queued:true,
  code:WIZARD_DUPLICATE}` as *illegal* when it is now the normal resumed-wedge reply. Safe
  pre-merge — nothing reaches `main` until 140.2/140.3 land on the same branch.

- **140.1-02 flagged, NOT done:** `/process-key` still passes no `p_idempotency_key` to
  `enqueue_compute_job` (fresh path or duplicate path), so dedupe is purely
  `(strategy_id, kind, non-terminal status)`-based. Cheap tightening, deliberately out of scope.
  Also: existing PROD wedges (`status='draft'` with no `compute_jobs` row) are repaired by the
  user's next retry but are NOT swept — RESEARCH Q4's read-only blast-radius count was not taken.

- **140.1-04 — the PYAPI-05 EMIT SIDE IS COMPLETE.** All **21 explicit** S-table sites are now
  classified (plan 03: S-01..S-12; plan 04: S-13..S-20 **+ S-23**), plus S-21/S-22 implicit and
  S-24 (`/health`) deliberately unchanged ⇒ **21 + 2 + 1 = 24**. S-23 is counted explicitly
  because it is a `JSONResponse` literal and does NOT appear in a `grep "status_code=5"`
  `HTTPException` sweep — the off-by-one the plan-checker found in the count gate itself.

- **140.1-04:** three sites changed CLASS, not just attribution — **S-16 503→400**
  (`EVAL_WINDOW_TOO_LARGE`: an oversized caller `lookback_days` window is a caller fault and must
  never be a breaker input), **S-19 500→503** (a Supabase insert returning no row is a blip, not a
  permanent fault), **S-23 503→500 `retryable:false`** (an unset `SERVICE_KEY` is operator-only, so
  a 503 there flaps the breaker forever). S-23 uses `service_error_response`, so it is still
  RETURNED, never raised (QUANTALYZE-4), and 140.2 has ONE envelope location.

- **140.1-04:** `routers/match.py` no longer interpolates exceptions into `detail` (the S-15/S-17
  `{err}` leaks). The message + traceback move to a structured `logger.error` under a minted
  `uuid4` correlation_id that the response envelope ALSO carries, so the operator diagnostic is
  moved, not deleted. Two canary oracles (`CANARY_ERR`) bite if the interpolation returns.

- **140.1-04 hands Phase 146 a live gap:** `/api/match/recompute` and `/api/match/eval` have **NO
  rate limiter at all** (the only throttle in the file is the per-allocator 30 s `force=True`
  floor, a duplicate-work guard). `/eval` is an unbounded aggregation, and the accidental
  back-pressure its old 503 gave via the breaker is now gone by design.

- **140.1-05 (PYAPI-10a) — the 200 surface has ONE discriminator.** All **six** shapes carry
  `ok: bool` (shapes 1, 2 and 5 gained it; shape 1's two emitters share one builder so they cannot
  drift), and `code` is a non-empty string whenever `ok` is false. Shape 5 — the synchronous
  success, the shape consumers actually sniff (`verify-strategy/route.ts:197-198`,
  `csv-finalize/route.ts:1213-1214` key on `verification_id` being *present*) — gets an explicit
  **`code: null`** rather than a synthetic success code: it names no sub-condition, and the explicit
  null means a consumer reading `body.code` never gets `undefined` on exactly that shape. Diff is
  additive: **zero** response keys removed. `job_state` (140.1-02) rides these shapes, not a 7th key.

- **140.1-05 (PYAPI-10b) — no security verdict under a success status.** The write-capable-key
  rejection answers **403**, using the route's **OWN** top-level DESIGN-05 envelope
  (`ok`/`code`/`human_message`/`debug_context`/`correlation_id`/`recoverable`), **not**
  `error_contract`'s `body.detail` envelope. `/process-key` is **S-22** — zero explicit 5xx sites —
  so it is not on the PYAPI-05 emit surface, and all four of its sibling 4xx refusals already use
  `_envelope_error`; a second body shape for one of five refusals would be the parallel envelope the
  plan forbids. The status still obeys PYAPI-05: 403 is CALLER-class, breaker-inert, non-retryable.
  Bare `_envelope_error` returns that are security verdicts: **0**.

- **⚠️ 140.1-05 FINDING — the rejection gate is UNIFIED, so more than the scope arms moved.**
  `_scope_rejected` (`process_key.py:1245-1249`) is a three-arm OR — `not val.valid` **or**
  `read_only is False` **or** `error_code in {TRADE_SCOPE, WITHDRAW_SCOPE}` — behind **one** return.
  Moving that return therefore also moves ordinary validation failures (`AUTH_FAILED`, a malformed
  CSV on the synchronous path) off 200. Executed literally per plan: the plan cited the three-arm
  predicate by line, and its acceptance criterion ("zero bare `_envelope_error` returns outside the
  validate-only arm") is unsatisfiable if the gate is split. All three arms are CALLER-class.
  **Residual, recorded not fixed:** a malformed CSV answers 403 where **422** would be sharper.
  Splitting into 403 (authorization) + 422 (malformed input) is a clean follow-up for the phase's
  consolidation plan — deliberately NOT taken unilaterally.

- **140.1-05 scope fence, proven not asserted:** `_run_validate_only`'s failure arm
  (`process_key.py:686`) deliberately **stays 200 + `ok:false`**, and the csv-finalize 401/422
  envelopes deliberately stay put. Both are pinned by their own tests, so a fix applied to
  `_envelope_error` itself instead of to one return site is caught. `routers/csv.py`'s
  200-with-`ok:false` is a **different route** with its own documented design intent and consumer —
  restated OUT of scope so a later sweep does not "find the third site".

- **140.1-06 (PYAPI-04) — `/process-key` is auth-first.** Gate order was pydantic 422 → slowapi
  429 → handler 403; it is now **bearer 500/401 → 422 → 429 → 403**. The middleware carve-out in
  `main.verify_service_key` became a GATE (`main.py:_gate_process_key`) because middleware is the
  only layer that runs before pydantic. **Unset `INTERNAL_API_TOKEN` ⇒ 500
  `INTERNAL_TOKEN_UNCONFIGURED` `retryable:false`, checked BEFORE any comparison** — the naive
  `compare_digest(provided, getenv(...) or "")` matches empty-vs-empty and ADMITS the request
  (plan-check blocker B4); 500 not 401 because it is OUR misconfiguration (R-1). Missing/wrong
  bearer ⇒ **401 `UNAUTHENTICATED`**. Both use `service_error_response` (the middleware envelope,
  nested at `body.detail` — the sibling of S-23 six lines below), NOT the route's top-level
  `_envelope_error`; both RETURN, never raise (QUANTALYZE-4), pinned by an `ast.Raise` assertion
  over both functions. `_verify_internal_token` STAYS in the handler as defence-in-depth.
  Mutation M3 (restore the bare skip) ⇒ 8 tests RED, reverted.

- **140.1-06 (PYAPI-02) — per-tenant throttling on an HMAC claim.** `X-Tenant-Claim` =
  `<payload>.<exp>.<hmac-sha256>` keyed on `INTERNAL_API_TOKEN` — **no new secret, no new
  library** (the endpoint already authenticates with it, so zero new trust surface). Buckets:
  `process_key:t:<user_id>` 100/hour · `process_key:anon` 30/hour · `process_key:unverified:<hash>`
  100/hour + WARN · stacked ceiling `process_key:ceiling:<hash>` 500/hour. The key functions
  **never raise** (a raising `key_func` escapes slowapi as a bodyless 500 `text/plain`). A forged,
  wrong-secret, or expired claim falls to **unverified**, never to a tenant bucket or anon;
  `X-User-Id` alone can never select a tenant bucket (PR#241, pinned permanently). Per-bucket
  sizing uses slowapi's **callable limit provider** (`exempt_when()` takes no args and cannot see
  the request). **No new IP-derived key.**
  → **Hand-off to 140.1-07:** `services/rate_limit.py` exports scope-parameterised
  `tenant_rate_limit_key` / `platform_ceiling_key` / `verify_tenant_claim` / `credential_hash`;
  adopt with `functools.partial(..., scope="<route>")` (safe — slowapi looks for a param named
  `request`, which `partial` preserves). `_credential` already falls back to `X-Service-Key`, so
  the nine routes hash the right credential with no second change.
  → **140.2 obligation:** `src/lib/analytics-client.ts` mints NO claim; its routes land in the
  unverified bucket after 07 re-keys them. That is safe but not per-tenant. It is 140.2's file.

- **140.1-06 TRAP-9 — a FOURTH test casualty found by reading source, not listed in the plan.**
  `test_process_key_skipped_by_verify_service_key_middleware` **still passed** while asserting a
  contract that no longer exists ("the middleware MUST skip /process-key"). Renamed, restated,
  and strengthened with a `_gate_process_key` delegation assertion. Plan-check blocker B2 is
  exactly this class and found four; this is the fifth. **A silently-passing test whose prose is
  wrong is worse than no test** — future plans must enumerate invalidated tests by BEHAVIOUR,
  not by "will it go red".

- **PROD-apply watch obligation (140.1-01):** the index swap auto-applies to PROD at merge while
  Railway redeploys the Python service on its own schedule. In that window the OLD unscoped
  `.maybe_single()` pre-check can see 2 rows and error — accepted, because it requires a
  cross-tenant `uuid4` collision (~2^122). Window closes when 140.1-02 lands.

- **140.1-07 (PYAPI-03) — the IP-keyed class is CLOSED at 9/9.** 3 private `Limiter()` deleted;
  all 9 decorators carry `key_func=partial(tenant_or_platform_key, scope=<literal>)`; claimless
  callers land in the DOCUMENTED `platform:<route-path>` ceiling, which flips to per-tenant with
  zero further code changes the moment 140.2 mints `X-Tenant-Claim` on `analytics-client.ts`.
  Limit VALUES untouched (RATE-04 / Phase 146). 63 oracles in `tests/test_limiter_identity.py`.

- **140.1-07 — the singleton's DEFAULT key is no longer IP-derived.** `get_remote_address` is gone
  from `services/rate_limit.py` entirely; the default is `default_platform_key`. L-9 was acquired
  **by omission** (optimizer.py imported the shared limiter correctly and never overrode its key),
  so a comment marking the old default deprecated would not have prevented the next omission. The
  new default is deliberately the CONSERVATIVE platform bucket, never per-tenant: a route must NAME
  its scope to get isolation.

- **⚠️ 140.1-07 FINDING-10 — a TENTH IP-keyed route the plan did not predict.**
  `routers/simulator.py:92` returns `f"simulator:ip:{get_remote_address(request)}"`. The plan's
  do-not-touch list calls it "correctly user-keyed"; the PR#241 follow-up reverted that (its own
  docstring records it, and its MODULE docstring is now stale too, still claiming the key function
  reads `X-User-Id`). Reported, NOT folded in, quarantined by an EQUALITY gate
  (`IP_KEYED_QUARANTINE = frozenset({"simulator.py"})`) so the exemption cannot grow and goes red
  when it is repaired. **Needs its own plan.**

- **140.1-07 TRAP-9 — 60 casualties, none predicted by the plan; and 2 latent test-infra defects.**
  (a) Consolidating onto one `Limiter` RELOCATED the stub target: 7 files stubbed
  `slowapi.Limiter` (a *class* the routers no longer construct) → 58 reds. `tests/limiter_stub.py`
  now stubs the INSTANCE. (b) Shared storage now persists across a pytest session → 2 reds on a
  real 5/hour limit; reset per call, the `test_simulator_router` idiom.
  (c) **`sys.modules.pop("routers.X")` never re-imported anything** — importlib's
  `_handle_fromlist` skips the import while the parent package keeps the attribute, so fixtures
  silently got the STALE module. Latent for years; exposed only because a new file imported the
  router first. (d) `test_process_key.py` re-popped `services.rate_limit` at collection, minting a
  SECOND singleton and breaking the API-5 invariant now that 4 routers bind it at import — removed,
  and its cause removed (siblings import the module BEFORE swapping `slowapi.Limiter`).

- **140.1-07 vacuous-test finding.** `test_simulator_router.py::
  test_main_app_state_limiter_is_same_singleton` says it checks `app.state.limiter`; its body is a
  verbatim copy of its sibling and never touches `app.state`. Passes, covers nothing. Pre-existing;
  the real invariant is now asserted in `test_limiter_identity.py`. The misleading test still exists.

- **140.1-07 plan-vs-source contradiction, resolved explicitly.** Task 2's "zero `get_remote_address`
  under routers/" criterion and critical-warning-2's do-not-touch list cannot both hold (simulator
  legitimately uses the symbol). Honoured the MORE SPECIFIC instruction (the do-not-touch list) and
  made the gate an equality against a literal one-file allow-list rather than reinterpreting the
  count. Gate uses `tokenize` NAME tokens, not `grep -v '#'` — the grep form is both too weak (drops
  any line containing `#`) and too strong (docstrings naming the symbol count as references).

- **140.1-08 (PYAPI-06/07/08) — three app-global contracts in `main.py`.** A `RequestValidationError`
  handler builds a SCALAR `detail` from `type` + `loc` ONLY (dropping `input`, `ctx`, `msg`, `url`),
  so a caller-supplied `api_secret` can no longer reach any 422 on any route (C-13). A
  `RateLimitExceeded` handler replaces slowapi's `{"error": ...}` with `code:"RATE_LIMITED"` + a
  scalar `detail` + `Retry-After` (C-14/C-15). `REQUIRED_PLATFORM_SECRETS` +
  `assert_platform_secrets_configured()` (lifespan, never `sys.exit`) + rate-limited Sentry captures
  on all four secret arms + `/health` `config_ok`/`config_degraded_secrets` at HTTP 200 (C-11).

- **140.1-08 — the 422 and 429 need ZERO TypeScript change, and that is deliberate.** `body.detail`
  is an OBJECT for `service_error()` 4xx/5xx but a SCALAR STRING for these two handlers
  (STATUS_CONTRACT §2). `analytics-client.ts:179` / `permissions/route.ts:147` /
  `ScenarioCommitDrawer.tsx:622` all render it correctly as-is. **X-6's one-line 429 TS fix is
  unnecessary — do not schedule it in 140.2.** Do NOT "unify" the two handlers onto the object
  envelope: that reintroduces `"[object Object]"` on the two most common error statuses.

- **⚠️ 140.1-08 — `main.py`'s mypy count went 6 → 5, by instruction not by cleanup.** The eliminated
  error WAS `add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)`, whose
  `(Request, RateLimitExceeded)` signature fails Starlette's overloads. Task 2's action is to replace
  that registration; the correctly-typed `(Request, Exception) -> Response` replacement adds zero
  errors. None of the six pre-existing errors was "fixed". `type: ignore` count in `main.py` = 0.

- **140.1-08 TRAP-9 — ONE casualty, not predicted by the plan, and it was a contract INVERSION.**
  `test_process_key_auth_order.py::test_authenticated_invalid_body_still_422_naming_the_flag`
  asserted `"SFOX_ENABLED" in resp.text` for an AUTHENTICATED caller. Dropping `msg` makes that
  FALSE BY DESIGN, so the assertion was inverted (all four `_FLAG_SUBSTRINGS` now asserted ABSENT on
  both the 401 and the 422) and its anti-vacuity role re-carried by the literal
  `"body.source: value_error"`. Renamed to `..._reaches_validation_and_422s`.

- **⚠️ 140.1-08 FINDING-11 — a coverage hole, not a vacuous test.** Six test modules mount a bare
  `FastAPI()` + `include_router` (`test_match_router.py:37`, `test_process_key.py:103,516`,
  `test_simulator_router.py:115,851`, `test_status_contract_exchange_internal.py:391`,
  `test_process_key_200_discriminator.py:58`, `test_sfox_internal_probe.py:42`), so the app-global
  422/429 handlers are INVISIBLE to them and their 422s still render FastAPI's leaking default.
  No assertion in any of the six is falsified today, but PYAPI-07 is gated by exactly ONE file
  (`test_validation_error_contract.py`, which drives the real `main.app`). A shared app-factory
  fixture would close it. Reported, not fixed — outside the plan's fence.

- **140.1-08 FINDING-12 — two 429 SHAPES now coexist.** `routers/match.py`'s force-throttle and
  `routers/simulator.py`'s per-user window raise plain `HTTPException(429, detail="<string>")`, so a
  140.2 discriminator keying on `body.code` finds none on those two. Pre-existing, not in the S-table
  (which enumerates 5xx-capable sites). `service_error()` migration candidates.

- **140.1-08 — neither `VALIDATION_FAILED` nor `RATE_LIMITED` exists in the TS `WizardErrorCode`
  union.** `src/lib/wizardErrors.ts` has `KEY_RATE_LIMIT` and `CSV_VALIDATION_FAILED`, not these;
  `RATE_LIMITED` has ZERO hits anywhere in `src/`. Critical warning 6 is true PYTHON-side
  (`process_key.py:359`'s recoverable set) but does NOT imply a TS consumer exists. 140.2 obligation.

- **140.1-08 — C-11 residual for ops.** The Vercel-side stale `ANALYTICS_SERVICE_KEY` now leaves a
  `config_fault=mismatched` Sentry trail per 401 (rate-limited, 1 per 5 min per process — so up to
  N per window with N Railway replicas). That is detection AFTER the fact; proactive detection needs
  a credential-carrying probe, which belongs with the `warm-analytics` warmer. A-12/O-7 forbid
  routing `/health` through the seam core, so it cannot be a `/health` extension.

- **140.1-08 — ASSUMPTION-1 CLOSED.** slowapi v0.1.10's `_rate_limit_exceeded_handler`
  (`extension.py:76-87`) and `headers_enabled: bool = False` default (`:135`) are byte-identical to
  the installed 0.1.9. Read from the GitHub tag via `curl` into the scratchpad — no package installed.

- **140.1-08 — a fixed-call-count limiter trip loop is WRONG in a full-suite run.** slowapi APPENDS
  to `limiter._route_limits[endpoint]` on every decoration and sibling suites reload
  `routers.portfolio`, so N duplicate limits share one bucket key and ONE request costs N tokens.
  `test_rate_limit_contract.py` passed in isolation and failed in the suite until the loops became
  bounded-and-driven. Same class as plan 07's "iterate, don't index `[0]`".

### Load-bearing carry-forwards

- **WEDGE-01 (PR#632):** heavy pandas on the worker's shared loop froze `healthz` → container killed mid-job. No reaper/sweep on the worker loop — pg_cron only; JOB-07 regression test (Phase 142) proves it.
- **106-janitor revert:** a reaper keyed on `updated_at`/`computed_at` reaps mid-compute rows. Needs writer-stamped `computing_started_at` set in the SAME statement as the `computing` transition (JOB-01).
- **WORKER-04 2h→4h:** reaper thresholds come from batch-tail math (`batch_size × max_per_kind_timeout`), never intuition; the 4h `compute_jobs` number does NOT transfer to `strategy_analytics` (JOB-03).
- **Teaser is deliberately NON-idempotent** — a retry mints a duplicate verification + `public_token` + lead. Retry allowlist per `flow_type`, gated on the SEAM-05 audit.
- **Supabase migration ops:** new migrations MCP-apply to TEST (`qmnijlgmdhviwzwfyzlc`) before merge; merging to main AUTO-applies to PROD — watch + verify. Never edit shipped migration `20260720120000`; layer a new one.
- **Railway ops:** deploys silently SKIP on red main CI (verify commitHash + `/health`; `railway up` from repo root to force); env key `SUPABASE_SERVICE_KEY`.
- **Review policy:** per-phase = `gsd-code-reviewer` + `gsd-verifier` ONLY; one BIG review at milestone end.
- **Money-math/economic oracles pin ECONOMICS not the impl's own formula** (P115) — applies to any invariant tests here (threshold math, idempotency proofs).

### Blockers / Concerns

- **⛔ 164.6.2 FOUNDER GATE IS OPEN — the three MT5 Railway variables are NOT set** (`MT5_LOGIN`, `MT5_PASSWORD`, `MT5_SERVER` on the `quantalyze-analytics` service, production). Plan 03 handed over the exact command with placeholders (`164.6.2-HANDOVER.md`); plan 04's D-06 measurement cannot begin until the founder acts. ⛔ **Never satisfy this by inference:** a green `/health`, a passing suite, a completed redeploy and a quiet log are ALL consistent with the variables being ABSENT — the heal logs once and continues in exactly that case. Clears on an explicit founder statement in words PLUS a KEY-ONLY listing showing all three names.
- **⛔ `[164.6.2-HYGIENE-PROSE-SELF-TRIP]` — `npm run lint` is RED, and was before Phase 164.6.2 plan 03 wrote anything.** `check:planning-hygiene` reports 3 `ABSOLUTE-HOME-PATH` violations, in `164.6.2-01-SUMMARY.md`, `164.6.2-03-PLAN.md` and `164.6.2-04-PLAN.md`. All three are the bare structural prefix appearing in prose or inside a verify regex, with **no username after it** — nothing identifying leaks. NOT hand-patched: two of the three are runnable verify commands (one of them plan 04's, which wave 4 will execute). Routed to plan 04's decision checkpoint. Remedy is the gate's own: spell the pattern escaped.
- ~~**PR #656 is OPEN and unmerged**~~ — **RESOLVED: #656 MERGED** (v0.51.0.0, seam retry — 141 + 141.1 + 141.2). Verified 2026-08-08; the entry was stale.
- **⚠️ Phase 140's `human_verification` item was never dispositioned — still owed as live ops.** "Watch Sentry during the next real Railway degradation window: confirm `CIRCUIT_OPEN` 503 envelopes appear and that no cascade-500s occur in the same window." It cannot be closed from the repo (no live Upstash in CI/local — 20+ test files delete the env vars — and no controllable Railway failure injection); it was declared manual-only in `140-VALIDATION.md`. `140-VERIFICATION.md` still reads `human_needed` for this one reason. Mirrored into TODOS.md.
- **📋 Close-out lesson (2026-08-01):** the SEAM group's phase-close bookkeeping went un-run because the phases were hand-driven per-phase rather than under `/gsd-autonomous`, so nothing owned **autonomous step 3d (post-execution routing)**. Consequences found and fixed in one pass: 141.1 sat at `gaps_found` for a day after all three of its gaps were closed in the tree (`22332e34` + the ledger reconciliation) simply because the VERIFICATION was never re-run; 141.2 sat at `human_needed` with four probes nobody had been asked to run (three were dischargeable read-only in minutes); 141.1/141.2 had **no milestone-list entry at all**; and 41 plan checkboxes across 140.4, 140.5, 141, 141.1 and 141.2 were never ticked, plus 8 missing G-series rows under 140.3. See memory `feedback_hand_driving_gsd_skips_orchestrator_gates`. **If a phase is hand-driven, run the close-out explicitly — the verifier flags these as "orchestrator-owned" and then nothing owns them.**
- **SEAM-05 audit is the Phase 141 long pole** — retry-safety of `recomputeMatch` / `computePortfolioAnalytics` / optimizer / simulator / bridge is UNAUDITED; `_get_recompute_lock` may be process-local, not distributed. Default everything unproven to no-retry.
- **Phase 143 needs a short design pass** — "what counts as orphaned" per strategy source (csv vs wizard vs resync) before it becomes one migration.
- **⚠️ OPS (140.2-09 / SC7) — confirm `INTERNAL_API_TOKEN` in the Vercel PRODUCTION env, and that it MATCHES the analytics service's value.** RESEARCH A3 could not verify it, and 140.2-09 changed the consequence: an ABSENT token now 500s every `analytics-client` route and 503s `/process-key` (intended fail-loud, better than an invisible platform bucket). A **MISMATCHED** token is the one state that still degrades silently — every claim fails `compare_digest` and every route sits on `platform:<path>` with no error anywhere. Likely present (`process-key-client` and `keys/[id]/permissions` already read it and `/process-key` works in prod), but unverified. `vercel env ls production | grep INTERNAL_API_TOKEN`.
- **The cross-language parity gate for `X-Tenant-Claim` is HALF-BUILT (owed as TS-36, owner 146).** `tests/fixtures/tenant-claim-parity.json` is read by two TS suites; NO pytest reads it. Until one does, the only thing pinning the Python verifier to the TS mint is a single hand-copied literal in `test_process_key.py`.
- **Phase 145 scope is unsettled by design** — reproduction result decides fold-RPCs vs compensating cleanup; CONTRIB-02 `p_terminal_status` owner-only variant must survive any RPC fold.

### Deferred / open items carried from prior milestones (unchanged by v1.16)

- **v1.13 founder LIVE ops recorded human_needed at close (2026-07-22):** WORKER-01/03 cutover/reschedule; E2GT-01 live E2 anchor run; FLIP-01 prod backfill enqueue; sFOX EGRESS/GOLIVE items — per memory, sFOX flags flipped ON in prod 2026-07-22; the Nautilus-DD-API reframe supersedes parts of that spine — reconcile in TODOS.md, not here.
- **v1.14 deferred:** LIVE acceptance of `smoothed_mtm` on a real Deribit options key (no such key in prod; founder action).
- **v1.15 open non-blocking:** MT5 server-UTC offset confirm on a TRADING day; DST edge founder VNC-confirm.
- **Standing latent bugs (TODOS.md):** quantstats price-detection Sharpe sign-flip (strategy-analytics path — v2 MONEY-03); blend unknown-asset_class annualization (v2 MONEY-04); `allocator_equity_snapshots` retirement (post-FLIP only).
- **Backlog ground truth = root TODOS.md** — add/close items ONLY there.

<!-- ⛔ THE HEADING AND FIELD NAMES BELOW ARE LOAD-BEARING. Do NOT rename the heading to
     "Session Continuity", and do NOT reword the three field labels.
     gsd-sdk matches the section with /##\s*Session\s*\n/i and reads three fields by name
     (Last Date / Stopped At / Resume File). With "## Session Continuity" the section match
     FAILED, so `state.record-session` reported "No session fields found", the body copy went
     stale, and three executors in a row "restored" frontmatter stopped_at FROM that stale copy.
     Two sources of truth for one fact, only one maintained. Keep this block and the YAML
     frontmatter in agreement — the SDK rebuilds frontmatter FROM this block.
     ⚠️ Keep prose out of the section body: any commentary containing the literal field
     markers is matched by the SDK's regex INSTEAD of the real data. That is why this note
     sits ABOVE the heading. Diagnosed 2026-08-09. -->

## Session

**Last Date:** 2026-12-19T23:12:30.000Z
**Stopped At:** Phases 290 FXRATES and 300 OUTOFWINDOW complete (2026-12-21)
**Resume File:** None

**Last Date:** 2026-11-23T18:28:35.274Z
**Stopped At:** v1.24 archived; next milestone v1.25 not started (/gsd-new-milestone); six phases carried into it
**Resume File:** None

**Last Date:** 2026-11-14T07:30:26.000Z
**Stopped At:** v1.18 archived; next milestone not started (/gsd-new-milestone)
**Resume File:** None

**Last Date:** 2026-11-13T13:51:21.051Z
**Stopped At:** context exhaustion at 75% (2026-11-13)
**Resume File:** .planning/phases/201.1-polishresiduals-the-residual-ui-defects-found-in-the-phase-2/201.1-UI-SPEC.md

**Last Date:** 2026-09-24T06:17:00.000Z
**Stopped At:** Completed 167.1-06-PLAN.md
**Resume File:** None

**Last Date:** 2026-09-24T04:36:00.000Z
**Stopped At:** Completed 164.6-02-PLAN.md
**Resume File:** .planning/phases/164.6-gate-hygiene-ops-08-f9-sentinel-plus-the-two-ci-yml-integers/164.6-03-PLAN.md

**Last Date:** 2026-09-24T03:57:00.000Z
**Stopped At:** Completed 167.2-06-PLAN.md (wave 6; three commits `4de1ba074`, `df83f863a`, `2b6079c7a`, not pushed). No migration (the KCS-17 checkpoint did not fire). All ten 167.2 plans have a SUMMARY. Finding for review, logged to the phase's `deferred-items.md`: the locked KCS23-COMPOSITE line says the composite "reads from every key below" while the card lists all of the owner's keys. Pending founder visual checks: the S2 sync panel and the KCS23-COMPOSITE line at 320px. Next: 167.2 review and verification.
**Resume File:** None

**Last Date:** 2026-09-24T03:44:00.000Z
**Stopped At:** Completed 167.2-05-PLAN.md (wave 5; three commits `f916c78e1`, `2ff5bd203`, `2fea0ad9a`, not pushed). No migration; `/api/keys/sync` unchanged (maxDuration 300). After a bound expires the handler still awaits the late answer so it is logged, and the liveness guard drops it. Pending founder visual check (carried from 03): the S2 sync panel at 320px. Next: 167.2-06.
**Resume File:** None

**Last Date:** 2026-09-24T03:38:00.000Z
**Stopped At:** Completed 167.2-04-PLAN.md (wave 4; five commits `6bbc07a38`, `3816edd57`, `ed6e00750`, `0e2ac686b`, `bb2146069`, not pushed). No migration; the wizard's ladder arm is unchanged. KCS22-NOROW kept; SyncProgress PIN 7 moved to the poll cap (a failed read is not evidence that nothing was recorded). Pending founder visual check (carried from 03): the S2 sync panel at 320px. Next: 167.2-05.
**Resume File:** None

**Last Date:** 2026-09-24T03:25:00.000Z
**Stopped At:** Completed 167.2-10-PLAN.md (wave 3; two commits `dc2cdc397`, `32d9ba109`, not pushed). No migration; the route, limiter and poller hook are unchanged. Pending founder visual check (carried from 03): the S2 sync panel at 320px.
**Resume File:** None

**Last Date:** 2026-09-24T03:15:00.000Z
**Stopped At:** Completed 167.2-09-PLAN.md (wave 2; five commits `e5156c652`, `7c1449f07`, `6e54b4871`, `da9c04ebc`, `2dc93bd48`, not pushed). Verification residual for the orchestrator to route: a computed row whose series cannot build shows no share note (not decidable from an owner-readable column). Pending founder visual check: the S4/S5 band at 320px.
**Resume File:** None

**Last Date:** 2026-09-24T03:05:00.000Z
**Stopped At:** Completed 167.2-08-PLAN.md (wave 2; two commits `baac7438c`, `186ec544e`, not pushed). The 167 D-04 share-route checkpoint was not taken: the read is bounded by the matched id, projects five fields, and both SL-1 tests stay unedited and green.
**Resume File:** None

**Last Date:** 2026-09-24T02:55:00.000Z
**Stopped At:** Completed 167.2-07-PLAN.md (wave 2; five commits `6808c4aa6`, `217a6fe47`, `c892dfcb5`, `06a613b6f`, `ac08bc590`, not pushed). Out-of-scope finding logged to the phase's `deferred-items.md` (discovery-detail fallback still says "still computing").
**Resume File:** None

**Last Date:** 2026-09-24T02:40:00.000Z
**Stopped At:** Completed 167.2-03-PLAN.md (wave 2; two commits `d68dc02b3`, `1518841dd`, not pushed). Next: 167.2-10 (KCS-18 job-state check on this gate).
**Resume File:** None

**Last Date:** 2026-09-24T02:30:00.000Z
**Stopped At:** Completed 167.2-02-PLAN.md (wave 1; four commits `315e15691`, `cbba4e5b8`, `cfb907acf`, `c1743fa42`, not pushed). Wave 1 complete. Next: 167.2 wave 2.
**Resume File:** None

**Last Date:** 2026-09-24T02:15:48.000Z
**Stopped At:** Completed 167.2-01-PLAN.md (wave 1; three task commits `016cfc73c`, `9275ff5ac`, `42353f928`, not pushed). Next: 167.2-02.
**Resume File:** None

**Last Date:** 2026-09-23T22:01:27.358Z
**Stopped At:** Phase 167.2 UI-SPEC approved
**Resume File:** .planning/phases/167.2-keycardsync-the-key-card-never-shows-one-key-s-sync-result-a/167.2-UI-SPEC.md

**Last Date:** 2026-09-19T20:05:00.000Z
**Stopped At:** Completed 164.5.1.4-04-PLAN.md (Phase 164.5.1.4 SYNCCURSOR, plan 04 of 4, wave 4 — the closure; isolation `worktree`, branch `feat/164.5.1.4-synccursor`). `files_modified` was `TODOS.md` alone; no code, test, migration, `VERSION`, `package.json` or `CHANGELOG.md` was touched. **`SYNC-CURSOR-PER-KEY-STRANDS-STRATEGY-01` is disposed of in TWO statements rather than one, deliberately:** CLOSED IN CODE 2026-09-19, and explicitly NOT closed in production, because the thing the entry tracks is the stranding in production and that is not closed until the migration applies there. Its measured history, reachability list and the PRE-EXISTING-AND-DELIBERATE note are kept unchanged; the "not fixable by tweaking `should_advance_cursor`" note is now CONFIRMED rather than inherited (the expression is byte-identical to `origin/main` and 0 removed lines in the branch's whole `cron.py` diff touch it, `synced_count` or `update_data`); and the entry's stale research instruction is ANSWERED instead of left open — migration 045 is an `ALTER TABLE api_keys ADD COLUMN`, so it is per-KEY, the very granularity that causes this defect, and the fenced `advance_sync_cursor` RPC takes `p_api_key_id` first, so it is the right mechanism on the wrong axis. The TRIGGER is re-pointed at production: both new Supabase paths fail open, so while the marker table is absent every strategy falls back to the key cursor and that fall-back state IS the defect; confirm from the `Supabase Migrate` workflow run for the merge commit, never from the file being in the tree. **VERDICT 1 — the per-KEY cursor is SUPPLEMENTED** (not replaced, not merely kept): it is still the fallback for every strategy with no marker row, still carries `account_balance_usdt` on the same `api_keys` UPDATE, and still is the only cursor for a key with no eligible strategies, while the marker took over the resume FLOOR and the per-strategy HOLD; evidence is the byte-identical expression, the 0-removed-lines diff check, the 3 unchanged `TestC0198CursorOnlyAdvancesWhenStored` members and the two calibrated gates. **VERDICT 2 — SYNCADMIT is unblocked BY THE MIGRATION APPLYING TO PROD, not by this branch merging**; the repo has the fix, production does not until `apply-test` and then the `Production`-gated `apply` have run, and a widening deployed ahead of the table re-opens the closed path silently. **NON-REGRESSION, mechanical:** `gate_governor_files_changed = 0` against the branch base across `mutation-runner/run.mjs`, `mutation-runner-floors.test.ts`, `vac08-ledger-baseline.txt`, `lint-app-guc.mjs`, `lint-sql-gates.mjs`; `FILES_FLOOR` 47 / `ARMS_FLOOR` 402 / `WAIVED_CEILING` 0 all UNMOVED; hygiene OK over 6673 tracked files. The SUMMARY carries the written reviewer handoff with all three reviewers named individually, the additive claim re-derived (`functions_created=0 existing_tables_altered=0 destructive_statements=0 create_table=1 cron_schedule=0 raise_arms=7`), the deploy-order skew, and the note that a red VAC-08 or applied-ness probe on this PR is expected by construction and must never be cleared by widening a baseline. ⚠️ **Recorded rather than glossed:** `c93ce86a` closed the migration reviewers' findings but touches the MIGRATION FILE ONLY — the two `cron.py` findings from the same round are NOT in this branch's committed history at `4af31b8f` and must be confirmed committed before the merge. One task commit `4d71155c`, NOT pushed. ⛔ No database command of any kind; nothing applied, merged or pushed. `roadmap.update-plan-progress 164.5.1.4` ran and was CLEAN (3/4 → 4/4 plus the plan-04 checkbox, no collateral); `state.advance-plan` refused on an ambiguous Current Position and wrote nothing; `state.update-progress` NOT run; `completed_phases` 28 and `percent` 62 deliberately unmoved (the phase closes on a VERIFICATION, not on a plan count), `completed_plans` 206 → 207 by hand. Next: the three reviewers' `cron.py` half confirmed on the branch, then ship — and Phase 164.5.1.3 SYNCADMIT may be planned but must not be deployed before the PROD apply succeeds.
**Resume File:** None

**Last Date:** 2026-09-19T19:30:00.000Z
**Stopped At:** Completed 164.5.1.4-03-PLAN.md (Phase 164.5.1.4 SYNCCURSOR, plan 03 of 4, wave 3 — isolation `worktree`, branch `feat/164.5.1.4-synccursor`). The advance condition's SECOND conjunct is now proven on its OWN failure axis: `test_failed_recompute_enqueue_holds_that_strategys_marker` makes BOTH `sync_trades` RPCs SUCCEED and fails only strat-B's `enqueue_compute_job`, so `stored > 0` is TRUE and only `sid not in recompute_enqueue_errors` can hold the marker — the one injection plan 02's gate cannot express, and the exact case RESEARCH's Pitfall 1 says a storage-only gate would wave through. ⭐ The key-level status on that axis is `ok`, READ off the classifier not assumed: the tick looks HEALTHY from the key's side while strat-B's dashboard is frozen against trades that exist. CALIBRATED: the conjunct was DELETED (reducing the condition to the verbatim per-strategy mirror of `should_advance_cursor`), `cmp` proved it applied (`differ: char 39834, line 760`, exactly one hunk), and the OBSERVED RED is quoted in `164.5.1.4-CALIBRATION.md` section 2. ⚠️ Two things recorded there that a tidy green board would have hidden: plan 02's two tests STAYED GREEN under this neuter (`1 failed, 2 passed`) — so the two gates measure different things rather than one riding on the other, which is structural, since plan 02's injection drives the first conjunct False by itself — and because the first RED landed on a marker-ROW assertion that short-circuits, a SECOND observation was taken with the row assertions temporarily disabled, showing the fetch-window arm (`since_ms == t0_ms`) bites too. Restores from `cp` byte backups only, proven two ways (`git diff --quiet` = 0 and working-tree sha256 == `git show HEAD:<path>` sha256, `9d06eeb2…`). Also shipped: `_make_mock_supabase_for_cron_sync` now SERVES `strategy_sync_cursors` (`sc_data=`) and captures its upsert — MEASURED why that was load-bearing, and the first draft of the docstring had the mechanism WRONG: with no chain a bare MagicMock's `.data` iterates EMPTY, so NOTHING raises, the fail-open wrapper never fires and no `strategy_cursor_lookup_error` reaches the response; the wiring was green, unexercised, and silent about it. `TestCronSyncDeliversStrategyCursorsToFanOut` now runs a REAL `cron_sync` with a pass-through spy on `_sync_key_with_timeout` and proves the served marker reaches the fan-out with the unserved strategy ABSENT (membership, not a null) plus one batched upsert carrying both. The accepted per-key fetch-window growth is FIXED as a runtime signal rather than routed to a phase: `strategy_cursors_held` in the envelope plus ONE warning per key naming the cost, asserted both positively and negatively; no new `SyncStatus` value. Three measured pieces of stale prose corrected (the C-0198 partial-success docstring, the drift class's docstring AND its inline comment, and `cron.py`'s "a failed enqueue is NOT re-driven" note, which this phase makes false) — assertions untouched, each site carrying the greppable `164.5.1.4 SYNCCURSOR (shipped)` token; the three stale phrasings now grep to 0. MEASURED: full `analytics-service` suite **5892 passed / 89 skipped** (plan 02's close was 5888/89 — delta exactly +4, this plan's four new tests), `mypy --strict` clean, `should_advance_cursor` byte-identical to `origin/main`, 0 removed diff lines touching `synced_count`/`update_data`, hygiene OK over 6672 tracked files, 0 stub hits in the plan diff. Three task commits `889f4bc3` / `9c2649b5` / `d11cc510`, NOT pushed. ⚠️ `.venv`/`node_modules` absent in a worktree, so pytest and tsx ran from the MAIN checkout by absolute path with cwd in the worktree; module resolution and `rootdir:` both verified to point at the worktree. ⛔ `state.update-progress` NOT run (plan 02 measured it inventing a completed phase); `completed_phases` 28 and `percent` 62 deliberately unmoved, `completed_plans` 205 → 206 by hand. `roadmap.update-plan-progress` ran and was CLEAN (2/4 → 3/4 plus the plan-03 checkbox, no collateral); `state.advance-plan` refused on an ambiguous Current Position and wrote nothing. Next: plan 04 — the closure, which OWNS the disposition of `SYNC-CURSOR-PER-KEY-STRANDS-STRATEGY-01` (untouched here) and the SYNCADMIT verdict.
**Resume File:** None

**Last Date:** 2026-09-19T18:45:00.000Z
**Stopped At:** Completed 164.5.1.4-02-PLAN.md (Phase 164.5.1.4 SYNCCURSOR, plan 02 of 4, wave 2 — the tracer and the heaviest plan in the phase; isolation `worktree`, branch `feat/164.5.1.4-synccursor`). `strategy_sync_cursors` is now wired END TO END in `analytics-service/routers/cron.py`: a chunked, fail-open marker SELECT in `cron_sync` at `_CRON_IN_LIST_PAGE_SIZE`; `_strategy_resume_point`, the ONE membership-correct resolver shared by the read floor and the hold-write so the two cannot drift; `_resume_floor_ms`, the N-way fetch-window floor; and a persist-on-hold upsert placed AFTER both the storage loop and the recompute-enqueue loop, because it reads `recompute_enqueue_errors`. ⭐ Two coupled properties, neither droppable: EVERY strategy in the fan-out gets a row (held or advancing — advance-only writing passes a row-was-written assertion and fixes nothing), and the reader tells row-ABSENT from present-and-NULL by MEMBERSHIP, never by a `.get()` that returns the same `None` for both. The advance condition is deliberately NOT a mirror of `should_advance_cursor`: the extra `sid not in recompute_enqueue_errors` conjunct is what closes the recompute-stranding criterion. PROVEN, not asserted: `TestSyncCursorPerStrategyResume` runs `_sync_single_key` TWICE with tick 2's inputs DERIVED from tick 1's captured outputs, and asserts on the `since_ms` that reaches `fetch_all_trades` — RED against unmodified code (`collected 2 items`, 2 failed), GREEN after (2 passed), with a control proving the window DOES advance on full success. All three `TestC0198CursorOnlyAdvancesWhenStored` members pass with bodies UNCHANGED; MEASURED 0 removed diff lines touching `should_advance_cursor` / `synced_count` / `update_data`. CALIBRATED: the marker READ was neutered while the WRITE stayed intact (the sharpest target — "a marker nothing reads" cannot survive it), `cmp` proved the neuter applied (`differ: char 24155, line 494`), the OBSERVED RED was the fetch-window assertion and NOT any row assertion, and the restore was proven byte-identical two ways (`git diff --quiet` = 0 and working-tree sha256 == `git show HEAD:<path>` sha256). Full `analytics-service` suite 5888 passed / 89 skipped both before and after the restore (pre-phase baseline 5886/89; delta = exactly these two tests); `mypy --strict` clean; `check:planning-hygiene` OK over 6671 tracked files. Three task commits `9a58e668` / `ac2a5586` / `b3974d2e`, NOT pushed. ⚠️ `.venv` and `node_modules` are absent in a worktree, so pytest and tsx were run from the MAIN checkout by absolute path with cwd in the worktree — module resolution verified to point at the worktree's `cron.py`, and every arm read off a real `collected N items` / `OK —` line rather than an exit code. Next: plan 03 (calibrate the recompute-enqueue conjunct independently, appending section 2 to `164.5.1.4-CALIBRATION.md`), then plan 04.
**Resume File:** None

**Last Date:** 2026-09-19T18:12:51.639Z
**Stopped At:** Completed 164.5.1.4-01-PLAN.md (Phase 164.5.1.4 SYNCCURSOR, plan 01 of 4, wave 1 — isolation `worktree`, branch `feat/164.5.1.4-synccursor`). Shipped `supabase/migrations/20260919120000_strategy_sync_cursors.sql`: a per-STRATEGY trade-sync resume table, PK `strategy_id` alone with an `ON DELETE CASCADE` FK to `strategies`, nullable `last_sync_at` (mirroring `api_keys.last_sync_at` in meaning, NOT a payload maximum) and `updated_at`. No api-key column in any form — that FK is mutable and `ON DELETE SET NULL`, so a composite key would strand the row on a re-point; and deliberately not a column on `strategies`, whose `strategies_read` policy is PUBLIC-read. RLS is `USING (false) WITH CHECK (false)` on the shipped `compute_jobs_deny_all` precedent rather than the `allocator_holdings_service_all` explicit-role form, taken on the table's posture (no owner tier, one service-role writer) and on ADR-0003's default RLS bypass; no `REVOKE` was added on top, because that would move the live control from the POLICY to the GRANT and make any later denial assertion vacuous. Self-verify is CATALOG-ONLY with 6 arms (relation, PK column set exactly `{strategy_id}`, cascading FK, RLS enabled, named policy, `polcmd = '*'`), so it cannot pass PROD and refuse shared TEST. PROVEN, not reviewed: the disposable pg-lane cluster applied the file as both `--apply` and `--gate`, so it executed TWICE and exited 0. MEASURED static arms over the comment-stripped file: `row_count_assertions=0 scheduled_job_calls=0 api_key_id_refs=0 raise_exception_arms=6 deny_all_policy=6 cascade=2`. Two recorded decisions in the SUMMARY: the RLS form (both precedents named), and NO dedicated `supabase/tests/*.sql` gate — MEASURED 7 `*_rls.sql` gates, all 7 owner-facing (`auth.uid()`), zero deny-all, and `compute_jobs_deny_all` named by zero of the 76 gate files; the migration's own every-apply self-verify stands in its place. The plan's text said "two" such gates; the measured count is 7 and the SUMMARY carries the correction. `FILES_FLOOR` 47, `ARMS_FLOOR` 402, `WAIVED_CEILING` 0 all UNMOVED; nothing was applied, merged or pushed to any database. `check:planning-hygiene` OK over 6670 tracked files (run with the main checkout's `tsx` by absolute path — `node_modules` is absent in a worktree, so the plain `npm run` would have been a false RED). Next: plans 02/03/04 (read path, criterion-4 axis, closure), then the three migration reviewers before any apply.
**Resume File:** None

**Last Date:** 2026-09-18T17:12:00.000Z
**Stopped At:** Completed 164.1.1.1-01-PLAN.md (Phase 164.1.1.1 LANEONLYGATES, plan 01 of 2, wave 1 — sequential on the main working tree, isolation `none`, branch `chore/164.1.1.1-laneonlygates`). `supabase/tests/test_prod_prober_cadence.sql` gained one `-- LANE-ONLY: {json}` header line naming `net._lane_posts`, fixture 34, and `sql-mutation` as the owning job — no executable change. `ci.yml`'s "Run SQL self-tests" step reads that marker pre-execution via `lane_only_marker()`, censuses and prints every exclusion (`::notice::` per file) before the loop, and skips only the `psql` invocation plus the three `"$out"`-derived checks inside the loop for a marked file — the whole static-analysis half (sentinel declaration, roster-vs-count coherence, `n_arms` <= RAISE-EXCEPTION-sites) keeps running for every file including the excluded one, so `SENTINEL_FLOOR` (11), `ARMS_FLOOR` (213) and the per-file derivation table stay byte-unchanged (confirmed via `mutation-runner --parse-only` and a whitespace-blind `git diff -w`). The closing summary now reports executed/found, excluded count, and sentinels verified-this-run vs. declared, plus a fifth standing limit. `ci-anti-skip-gate.contract.test.ts` gained `STUB_INVOCATION_LOG`/`STUB_FAIL_BASENAME` and three new scenarios (a real stub-psql invocation log proving the file is never executed, a defect-injection calibration pair reproducing the shipped `relation "net._lane_posts" does not exist` failure, and a static-accounting scenario) plus one honest rename — 21/21 passing. All three new properties individually neutered, observed RED for the predicted reason, and restored byte-identically (`shasum -a 256` equal pre/post every cycle). Three commits (`1bd4e681` feat, `6c3fce03` test, `346e0850` docs), NOT pushed. Collateral check: the five named suites + contract test show only the pre-existing, box-local `Test timed out in 5000ms` in `lint-sql-gates.test.ts` (carved out by the plan's own `<fails_when>`); a full `npm test` surfaced two further pre-existing, out-of-scope failures (`check-planning-hygiene.test.ts`, `verify-plan-anchors.test.ts`, both against this phase's own PLAN.md content authored before this execution session) logged to `deferred-items.md` rather than fixed. Next: plan 02 — the cross-check pinning the excluded SET as sites (not a count) per threat-register item T-164.1.1.1-01.
**Resume File:** None

**Last Date:** 2026-09-18T10:06:01.000Z
**Stopped At:** Completed 164.1.1-05-PLAN.md
**Resume File:** None

**Last Date:** 2026-09-18T07:35:00Z
**Stopped At:** Completed 164.1.1-03-PLAN.md (Phase 164.1.1 PROBERCADENCE, plan 03 of 6, wave 1 — sequential on the main working tree, branch `feat/164.1.1-probercadence`). Task 1's checkpoint (`gate="blocking-human"`, decide the alarm's terminal channel) was already answered by the founder before this executor ran: `SENTRY_DSN` IS set on Railway → analytics-service → production → Variables, option `a-sentry-already-set`, measured 2026-09-18 — recorded as presence only, no value written anywhere, with the outside-this-repo delivery caveat carried forward explicitly. Task 2 pinned criterion 4 (already corrected in `126517a8`, verify-only): added one `describe` block to `src/__tests__/prod-prober-wiring.test.ts` slicing the `.github/workflows/prod-prober.yml` schedule region by named anchor and asserting it states the measured delivery rate (27%), median gap (3.28h), max gap (7.13h), a date and a Phase 164.1.1 reference, with a calibration twin stripping those figures from a scratch copy and asserting each is reported missing BY NAME — manually neutered the predicate, observed the calibration test go RED with the exact expected diff, then restored and confirmed byte-identical via `cmp`. `.github/workflows/prod-prober.yml` stays byte-unchanged (`git diff` — 0 lines). Two commits (`9a1b0a8b` test, `3ce0d461` docs), NOT pushed. Full suite `npx vitest run src/__tests__/prod-prober-wiring.test.ts` → 102/102 green. Next: whichever of plan 02 / plan 04 the orchestrator dispatches — plan 04 is now unblocked to implement the Sentry escalation route against this checkpoint's answer.
**Resume File:** None

**Last Date:** 2026-09-18T06:33:31Z
**Stopped At:** Completed 164.1.1-01-PLAN.md (Phase 164.1.1 PROBERCADENCE, plan 01 of 6, wave 1 — the phase's tracer, sequential on the main working tree, isolation `none`, branch `feat/164.1.1-probercadence`). Shipped the forward migration `supabase/migrations/20260918120000_prod_prober_cadence.sql` (`public.prod_prober_cadence_check()`, SECURITY DEFINER, pinned search_path, service-role-only EXECUTE, a measured-and-dated 10h25m ceiling constant, an absent-contact-row-is-stale guard, an unconditional self-observability row, and a stale-only `net.http_post` reusing `match_engine_cron_tick()`'s destination and Vault key — zero `cron.schedule(...)`), the prober's own unconditional contact write (`recordProberContact`, gated `arms === ARMS` so isolated self-test scenarios and a credential-blocked-all-4-arms run are both unaffected), a lane-only `net.http_post` recording stand-in (fixture 34), and a two-arm matched-pair SQL gate (`test_prod_prober_cadence.sql`, arms G1/S1 — renamed from the plan's bare G/S after `sectionOfIdentity()`'s digit-suffix rule left a bare SETUP raise un-twinned) proven RED on a disposable pg-lane. Both mutation floors moved from a measured full-corpus run (`FILES_FLOOR` 46→47, `ARMS_FLOOR` 395→397) with every sibling pin (`gate-family-meta.test.ts`, `mutation-runner-floors.test.ts`, `mutation-annotation-parser.test.ts`, a new dated `ci.yml` leg-count entry — 491 legs, ~975s local macOS, 20-minute ceiling still clear but flagged as closer than the prior reading) moved in the same Task 3 commit. Three commits (`d1d6ca63`, `2e03771b`, `16e962ad`), NOT pushed. Full plan-level verification green: `dump-sql-functions --self-test/--check`, `prod-prober --self-test` 83/83, full-corpus `mutation-runner` `✅ No defects` (`files 47/74`, `arms 397/397/0`, `biting 397`), `lint-sql-gates --self-test` + full corpus (0 findings), all four sibling vitest files 310/310, zero lines changed in any migration older than this plan's own, and nothing ran `supabase db push`/`db reset`/`--project-ref`/`--db-url`. Next: plan 02 (the observer's own error-row self-observability arm).
**Resume File:** None

**Last Date:** 2026-09-16T19:51:21Z
**Stopped At:** Phase 164.1 complete, ready to plan Phase 159
**Resume File:** None

**Last Date:** 2026-09-16T19:20:00Z
**Stopped At:** Completed 164.5.1-07-PLAN.md (Phase 164.5.1 CRONREPOINT, plan 07 of 9, wave 2 — sequential on the main working tree, isolation `none`, branch `feat/v1.20-phase-164.5.1-cronrepoint`, depends_on 164.5.1-04). The `T-OPEN-04` / `164.8.5-MANIFEST-SIDE-LOOP-DEAD` RESIDUAL (the GATE, not the data — the DATA half was already discharged by the 2026-09-11 re-capture, PR #776) is closed: a new `[164.5.1-07]` vitest describe block reads the COMMITTED `scripts/prod-prober/cron-manifest.json` from disk (via newly-imported `MANIFEST_PATH`) and asserts its `normalization`/`schema_version` agree with `cron-drift.mjs`'s exported `NORMALIZATION`/`MANIFEST_SCHEMA_VERSION`, calibrated with 5 mutants (superseded value, third never-used value, schema_version bump, missing key, empty object with its own dedicated anti-vacuity-guard message) each proven to throw. Paired with a fourth `--self-test` broken-oracle scenario in `run.mjs` (`HOIST: the PROD credential scan fires with the oracle STALE (normalization superseded)`, scenario 48/82) proving the PROD-side `cron-secret-in-command` finding survives a normalization-stale oracle and zero `cron-drift` fires — grouped beside the three existing HOIST scenarios. New fixture `scripts/prod-prober/fixtures/cron-drift/manifest-normalization-stale.json` (one-key mutant of `manifest.json`). `SELF_TEST_SCENARIOS` moved 81 -> 82 in Task 2 alone (Task 1 verified in isolation at the pre-bump count first, preserving per-task atomicity). Anti-vacuity proven against the REAL committed file: neutered `cron-manifest.json`'s `normalization`, confirmed the byte change applied via `cmp` against a `cp` backup, observed 3 tests go RED, restored and verified byte-identical via `cmp` + matching sha256, re-ran green. `node scripts/prod-prober/run.mjs --self-test` -> 82/82; `npx vitest run src/__tests__/prod-prober-wiring.test.ts` -> 93/93. Two commits (`191b5e1e`, `8ae43f8b`), NOT pushed. Full-suite `npx vitest run` surfaces 4 PRE-EXISTING, unrelated failures (network-dependent, 5000ms-timeout-sensitive, a stale plan-anchor elsewhere in `.planning/`, and a missing TypeScript disposition for `KILL_SWITCH_UNAVAILABLE` from plan `164.5.1-02`) — documented in this phase's `deferred-items.md` and `.planning/WINDOWS.md` entry #56, NOT fixed here per scope boundary. `T-OPEN-04`, `T-OPEN-03` and `164.8.5-MANIFEST-SIDE-LOOP-DEAD` are ROADMAP/TODOS-tracked IDs only (zero REQUIREMENTS.md hits), so `requirements-completed: []`. Next: plan 08 (P3-C repair + runbook go-live section) or later Wave B/C plans, per phase ordering.
**Resume File:** None

**Last Date:** 2026-09-16T18:45:18Z
**Stopped At:** Completed 164.5.1-06-PLAN.md (Phase 164.5.1 CRONREPOINT, plan 06 of 9, wave 2 — sequential on the main working tree, isolation `none`, branch `feat/v1.20-phase-164.5.1-cronrepoint`, depends_on 164.5.1-02). Criterion 9: `cron_recompute()` batched with a count bound (`CRON_BATCH_SIZE`, default 10) AND an elapsed-time bound (`CRON_BATCH_BUDGET_S`, default 25.0s, strictly below plan 03's 45s `statement_timeout`), whichever comes first — no longer performs its whole unit of work inside one gateway-bounded request. New keyset-paginated allocator query (`.gt(id,cursor).order(id).limit(N+1)`, the extra row as a has-more flag, trimmed before the demo-allocator M-3 filter). `_read_cron_cursor`/`_write_cron_cursor` in `analytics-service/routers/match.py` are the FIRST Python read/write path against `public.system_settings` in this service (measured: zero non-test hits before this plan) — stated explicitly as first-of-kind, not described as reuse of Phase 164.7's mechanism. Three return outcomes: batch boundary reached → `status="partial"` + `next_cursor` at the last COMPLETED allocator (budget check runs strictly BETWEEN allocators, never mid-allocator); set exhausted → cursor wraps to the empty-string marker, existing `ok`/`degraded`/`total_failure` discriminator untouched (`partial` is a FOURTH, orthogonal axis); mid-run kill-switch flip → returns the kill-switch status, cursor left completely UNWRITTEN so the next tick re-attempts the same slice. `docs/runbooks/match-engine.md`'s `match_engine_recompute_total{status}` bullet extended with `partial` + `kill_switch_unavailable`, bound to the router by a new AST-derived contract test (`TestRunbookStatusVocabulary`, never a hand-typed status list) with an anti-vacuity floor and a calibration case. Four commits (`4185f28d`, `1fc837f0`, `f869afcc`, `bdc13131`), plus the SUMMARY commit (`eba2b36b`), NOT pushed. One self-correction disclosed rather than squashed: the batching tests were first written as a fresh parallel class, violating the orchestrator's explicit "extend `TestCronResponseShape`" guardrail — caught before finalizing and folded in via a separate `f869afcc` commit. Full suite `5849 passed, 89 skipped, 0 failed` (>= plan 02's `5828` baseline); coverage 91.21% against the 80% gate; `mypy --strict --follow-imports=silent routers/match.py services/db.py` clean (`tests/` is outside CI's mypy scope). `164.5.1-GATEWAY-CEILING-INVERSION` stays blocked (shared across plans 01/02/03/05/06/09) until the last declaring plan finishes. Deliberately NOT verified here: the post-change `duration_s` on PROD against the measured 44.67s baseline — that is plan 09's live session, after deployment. Next: plan 07 or later Wave B/C plans, per phase ordering.
**Resume File:** None

**Last Date:** 2026-09-16T17:57:00Z
**Stopped At:** Completed 164.5.1-05-PLAN.md (Phase 164.5.1 CRONREPOINT, plan 05 of 9, wave 2 — sequential on the main working tree, isolation `none`, branch `feat/v1.20-phase-164.5.1-cronrepoint`, depends_on 164.5.1-02). `dispatch_tick`'s priority claim call and `watchdog_tick`'s reset call in `analytics-service/main_worker.py` both swapped from `db_execute` to plan 02's `db_read_with_retry` seam; both legacy-claim fallback call sites deliberately stay on `db_execute` (fail-fast, no second retry budget for an already-failed tick). The except arm's 42883 classification, `_FALLBACK_CLAIM_RPC` latch and re-probe interval are byte-identical apart from two explanatory comments — proven by a source-scan acceptance criterion (exactly 2 `db_read_with_retry(` sites) and a three-lever anti-vacuity procedure (two call-site neuters plus a dynamic-dispatch mutant on the shared `_is_gateway_timeout` predicate), each proven applied via diff against a cp byte backup and restored byte-identical (cmp exit 0). 5 new tests (`TestWorkerGatewayTimeoutRetry`, `pytest -k gateway_timeout`). Two commits (`4bd9028f`, `9a1eae99`), NOT pushed. Full suite `5833 passed, 89 skipped, 0 failed`; `mypy --strict --follow-imports=silent services/ routers/ models/` clean. `164.5.1-GATEWAY-CEILING-INVERSION` stays blocked (shared across plans 01/02/03/05/06/09) until the last declaring plan finishes. Deliberately NOT verified here: whether Sentry `QUANTALYZE-11`/`QUANTALYZE-X` actually stop accruing gateway-timeout events on PROD — that is plan 09's live session, after deployment. Next: plan 06 or later Wave A/B plans, per phase ordering.
**Resume File:** None

**Last Date:** 2026-09-16T19:25:00Z
**Stopped At:** Completed 164.5.1-04-PLAN.md (Phase 164.5.1 CRONREPOINT, plan 04 of 9, wave 1 — sequential on the main working tree, isolation `none`, branch `feat/v1.20-phase-164.5.1-cronrepoint`). New verb `preflightCronRepoint` in `scripts/prod-prober/run.mjs`, beside `captureManifest`: reads the committed cron manifest, the live database marker and `cron.job`, then calls the SAME `CRON_DRIFT_MOD.compareManifest` the live `cron-drift` arm uses. Mirrors `captureManifest`'s exit-code partition (3/1/0) and its `Nothing was written.` refusal sentence; never prints a defect's command text. New `--preflight-repoint [--manifest <path>]` CLI flag, mutually exclusive with `--capture-manifest`. Proven by a new `--self-test` scenario (MATCH -> 0, MISMATCH via `prod-schedule-moved.json` -> 1 naming `match_engine_cron` with no command text, marker-failure -> 3 seam-tally-proven never to reach `cron.job`), with "writes nothing" proven by a sha256 digest of the fixture manifest before/after every leg, not inspection. `SELF_TEST_SCENARIOS` 80 -> 81 (ONE-EDIT RENUMBER, both sides). Self-test 81/81 passed; `npx vitest run src/__tests__/prod-prober-wiring.test.ts` 87/87 passed. One deviation: the self-test's own source-scan anchor self-matched its own scenario text twice before being fixed by anchoring off the preceding `captureManifest` export. Three commits (`d38f96f1`, `1ade4f2e`, `5b8d5167`), NOT pushed. `CRON-DRIFT-01` stays blocked (shared across plans 04/08/09) until the last declaring plan finishes. Deliberately NOT verified here: whether the pre-flight returns 0 against the REAL PROD `cron.job` after the repoint — that is plan 09's live PROD session. Next: plan 05 or later Wave A/B plans, per phase ordering.
**Resume File:** None

**Last Date:** 2026-09-16T19:10:00Z
**Stopped At:** Completed 164.5.1-03-PLAN.md (Phase 164.5.1 CRONREPOINT, plan 03 of 9, wave 1 — sequential on the main working tree, isolation `none`, branch `feat/v1.20-phase-164.5.1-cronrepoint`). Wrote the reviewable forward migration `supabase/migrations/20260916120000_service_role_statement_timeout.sql` (`ALTER ROLE service_role SET statement_timeout = '45s'`, strictly inside the (44.67s, 60s) band) and its calibrated vitest static gate `src/__tests__/service-role-statement-timeout-migration.test.ts` (12/12 passed, 9 calibration mutants covering both value-band directions, comment-embedded and concatenation-assembled schedule verbs, and misapplied prod-body-ack/APP-GUC-LINEAGE pragmas). No local push performed — the schema-push gate's recorded project override was honored throughout; apply path is merge -> `apply-test` (shared TEST) -> PROD's human-reviewed `apply`. Measured (not transcribed) the superseded prod-body-ack pragma count at HEAD: 6 across 4 files. Two commits (`5acfb710`, `6dfcdf44`), NOT pushed. `164.5.1-GATEWAY-CEILING-INVERSION` stays blocked (shared across plans 01/02/03/05/06/09) until the last declaring plan finishes. Deliberately NOT verified here: whether the ALTER ROLE statement applies on PROD — that is plan 09's D4-gated, recorded `pg_roles.rolconfig` read. Next: plan 04 or later Wave A plans (batching/retry consumers), per phase ordering.
**Resume File:** None

**Last Date:** 2026-09-16T16:42:29Z
**Stopped At:** Completed 164.5.1-02-PLAN.md (Phase 164.5.1 CRONREPOINT, plan 02 of 9, wave 1 — the phase's TRACER, sequential on the main working tree, isolation `none`, branch `feat/v1.20-phase-164.5.1-cronrepoint`). Fail-closed kill switch: async tri-state guard, `db_read_with_retry` seam beside `db_execute`, fail-closed TTL cache contract, anti-vacuity neuter/observe-RED/restore proof for both levers (disposition + predicate wire type). Tracer feedback gate was APPROVED by the founder after the orchestrator independently re-measured every Task 1 claim. Four commits (`43ce2233`, `a909136c`, `1817bfff`, `fce3c151`), NOT pushed. Full suite `5828 passed, 89 skipped, 0 failed`; coverage 91.18% against the 80% gate. `164.5.1-GATEWAY-CEILING-INVERSION` stays blocked (shared across plans 01/02/03/05/06/09) until the last declaring plan finishes. Next: plan 03 (statement_timeout migration).
**Resume File:** None

**Last Date:** 2026-09-16T09:21:41Z
**Stopped At:** Completed 164.5.1-01-PLAN.md (Phase 164.5.1 CRONREPOINT, plan 01 of 9, wave 1 — the phase's FIRST act, sequential on the main working tree, isolation `none`, branch `feat/v1.20-phase-164.5.1-cronrepoint`). Closed `FANOUT-GLOBAL-01` for `[164.5.1-GATEWAY-CEILING-INVERSION]`, `[T-OPEN-03]`, `[T-OPEN-04]` (each previously ROADMAP-only prose, zero `TODOS.md` hits measured 2026-09-16, now dated and owned). Discharged criterion 6 (amended 2026-09-16) across three LIVE files with a redirect beside every historical "Phase 164.5 item (7)" mention; all applied migrations under `supabase/migrations/` stayed byte-identical throughout. `lint-app-guc.mjs --self-test` and its corpus scan both green at 0 findings, `occurrences: 4` / `successor:` unmoved. Three commits (`4890536b`, `9f964f2d`, `c9bd80cd`), NOT pushed. Plan 02 (the phase's tracer — fail-closed kill switch) is next, wave 1, file-disjoint from this plan.
**Resume File:** None

**Last Date:** 2026-09-15T16:30:00Z
**Stopped At:** Completed 164.6.4-02-PLAN.md (wave 2, the TRACER, sequential on the main working tree, isolation `none`). Criteria 1–3 have their mechanism: `services/mt5_session_episodes.py` writes ONE ROW PER TRANSITION into `public.cron_runs` under the new `cron_name` `mt5_session_episode` (D-5, no migration), and `services/mt5_session_monitor.py` is the SIXTH `main.lifespan` task on a DETECTION POLL CADENCE. ⛔ The KEEPALIVE INTERVAL was NOT chosen — MEASURED: 0 symbols, 0 env vars, 0 constants, 0 defaults and 0 file names carry the token anywhere in `analytics-service/services/` (9 PROSE occurrences, all refusals). `_LIFESPAN_CREATE_TASK_COUNT_AT_164_6_2` re-cut 5 → 6 in the SAME commit as the sixth entry, ⛔ never weakened to `>=`, and its mutant sibling's "falls by exactly one" arithmetic re-confirmed. `_PRODUCTION_LEASE_SITES` MEASURED at SIX before and after — the tick DELEGATES. Two commits on `phase-164.6.4-fold-raiselast` (`dfd1540a`, `9949e8ab`), NOT pushed. Full analytics suite `5653 passed, 89 skipped`; mypy --strict clean; **26 neuters each observed RED and restored from a byte backup**, of which **FOUR were real HOLES the calibration found** (a `limit 1` read, `status` following the reading, the loop's outer containment guard never exercised where it lives, and a rejected-cadence assertion driving only one of `_env_float`'s two fault classes) — all four now gated. ⛔ Plans 03–05 are WAVE 3 and were deliberately not started. ⚠️ THREE post-deploy human checks are OUTSTANDING and are the phase's real risk: assumption A4 (no Python code has ever written to `public.cron_runs`, so READ THE ROW BACK on the first deploy), assumption A2 (the gateway's rpyc thread counter across two prober runs), and criterion 2's cross-check against the hourly prober.
**Resume File:** None

**Last Date:** 2026-09-15T15:35:00Z
**Stopped At:** Completed 164.6.4-01-PLAN.md (wave 1, sequential on the main working tree, isolation `none`). Criterion 5 CLOSED: `Mt5Client._raise_last` redacts BY VALUE at the one shared site via an optional keyword-only credential triple; the asymmetry gate became a SYMMETRY gate and the signature-derived transport gate now covers BOTH arms of every drivable verb; a calibrated AST fence keeps `assert_session_authorized` credential-free. `[164.6.2-RAISE-LAST-SHAPE-ONLY]` CLOSED at every occurrence (ROADMAP 4/4, STATE 5 lines/6 occ, TODOS 0). Two commits on `phase-164.6.4-fold-raiselast` (`4f1963fd`, `5ce04acd`), NOT pushed. 312 passed across the five named suites; mypy --strict clean; seven neuters each observed RED and restored. ⛔ Plans 02–05 are LATER WAVES and were deliberately not started — plan 02 carries `depends_on: ["164.6.4-01"]`, which this plan satisfies.
**Resume File:** None

**Last Date:** 2026-09-14T05:40:00Z
**Stopped At:** 164.6.2-03-PLAN.md task 1 COMMITTED (`0036f45f`, `2d738684`) — the founder handover `164.6.2-HANDOVER.md` and the runbook's `Step 2a`. ⛔ **STOPPED AT TASK 2, a `checkpoint:human-action` with `gate=blocking-human`, and it is OPEN.** Plan 04 must NOT begin until the founder sets the three MT5 variables on `quantalyze-analytics` and a KEY-ONLY listing confirms all three NAMES. ⛔ No credential was entered, read, echoed or requested (criterion 3) — the only `railway` calls made were `--help` reads. ⚠️ Two premise failures reported, neither designed around: `npm run lint` is RED on 3 PRE-EXISTING hygiene violations (zero on either file written here; see Blockers), and the `.planning/WINDOWS.md` append was REFUSED for the third consecutive wave with the same byte-identical ledger-count message. ⚠️ A competing agent mutated both artifacts between the write and the commit; every verify leg was RE-RUN against the committed bytes and one reading moved (7 → 5, still ≥3), and a duplicate `Step 2a` it created was resolved by picking one section, not averaging. Previously: Completed 164.6.2-02-PLAN.md — Phase 164.6.2 MT5RELOGIN wave 2 (2/4). ⛔ CRITERION 1 DISCHARGED AS A MEASUREMENT: the boot heal is built, wired into `main.lifespan`, and OBSERVED to red on two levers when the call is removed. It ships safely with the three MT5 variables still unset. Wave 3 (the founder handover) is unblocked and its failure modes are measured rather than guessed. Three commits on `phase-164.6.2-mt5relogin`, not pushed. ⚠️ Open: D-06's healing-window measurement (closes the phase, owned by wave 4) and [164.6.2-KILLSWITCH-COMMENT-DRIFT] needing a destination phase at plan 04's decision checkpoint. Previously: Phase 164.6.2 wave 1 — the ordered security precondition discharged. Previously: Phase 164.8.3 PROBERAUTH COMPLETE (4/4, verification passed, not yet shipped).
**Resume File:** None
**Last Date:** 2026-09-13T00:16:55.388Z
**Stopped At:** Completed 164.6.3-01-PLAN.md (tracer, wave 1). ⛔ BLOCKER raised for wave 2: [164.6.3-MW02-DOCSONLY-BLIND] — see the phase's deferred-items.md.
**Last Date:** 2026-08-25T22:26:01.687Z
**Stopped At:** Completed 162-03-PLAN.md
**Last Date:** 2026-08-25T22:28:04.096Z
**Stopped At:** Completed 162-04-PLAN.md
**Last Date:** 2026-08-25T22:14:55.798Z
**Stopped At:** Completed 162-09-PLAN.md
**Last Date:** 2026-08-25T23:19:36.303Z
**Stopped At:** Completed 162-02-PLAN.md
**Resume File:** None
**Next step:** Phase 161 (WIZERR — honest error surfaces) is next and NOT yet planned — run `/gsd-plan-phase 161`. Phase 161.1 (LEDGER-REFRESH) was inserted after it on 2026-08-24 for the founder-reported MT5 staleness; it is URGENT and production-facing, so it may be pulled ahead of 161 if you prefer the live data-integrity fix first.

⭐ **Foundation names later waves import by name** (from `153.1-02-SUMMARY.md`, all in
`src/lib/closed-sets.ts`): `VenueCapabilities` (`:77`), `VENUE_CAPABILITIES` (`:133`),
`venueSupportsScopeProbe` (`:180`, 153.2's probe gate), `venueIsSubstitutable` (`:194`,
153.1-03's copy filter), `venueIsSerialized` (`:205`, 153.4's long-wait copy),
`MAGNITUDE_CAPS.MIN_DESCRIPTION_CHARS` (`:702`, = **10**; 153.1-05 re-points
`finalize-wizard/route.ts:389` at it **without changing the value**).
⛔ The row lookup `venueCapabilities()` is **module-private** — read the predicates, never
index the record, or the per-capability default is bypassed.
⚠️ Every `closed-sets.ts` symbol below `:56` shifted **+151**; `closed-sets.test.ts` symbols
below the new `venue capabilities` describe (`:285`) shifted **+130**.
⚠️ Three hand-typed `1`s pin "only mt5 opts out" (probe / substitutable / serialized). If
153.2 or 153.4 adds a second opt-out those tests red **by design** — move the count in the
same commit, deliberately.

⭐ **Three numbers 153.1-06 must reconcile against** (measured in `153.1-01-SUMMARY.md`):
`deriveRoster(SubmitStep.tsx, "KNOWN_FINALIZE_CODES")` = **10** (comment-stripped path);
`deriveEmittedCodes(finalize-wizard, "[45]\\d\\d")` = **0** at HEAD — if the D-34 reorder
leaves it at 0 the scanner is blind, not the route clean; `EMITTER_BODY_MAX_CHARS` = **160**
(longest real body 90, nearest-neighbour reach 202), so a `finalize-wizard` error body longer
than 160 chars makes its emitter invisible.
⚠️ `DERIVED_FLOOR` is still **14** — 153.1-06 must re-size it against the REORDERED total
(14 pre-existing finalize-wizard arms + the 9 new codes), never against the 9.
⚠️ 153.4 moves the hand-typed `60` in the DERIVED A-25 assertion
(`seam-constants.pin.test.ts:790`) to `90` in the SAME commit as the budget raise.

⚠️ **Post-land CI state (2026-08-08):** `secret-scan` went RED on main at `e0481411` — a
false-positive `generic-api-key` hit on the Phase 151 E1 fixture `E1_KEY_DERIV = "e1-key-deriv"`
in `ScenarioComposer.test.tsx` (green on PR #668; the push-to-main full scan flags what the
PR-diff scan does not — the same asymmetry six existing `.gitleaks.toml` entries document).
**Red main CI blocks the Railway analytics deploy**, so the Phase 151 worker fixes
(`sync_error` copy selection, MT5/sFOX holdings) are NOT yet live — the service is still serving
pre-merge `e0493913`. Fix is PR #669. Supabase migrations and the Vercel frontend DID land.

⚠️ **Env changed and LEFT changed:** `slowapi` was synced **0.1.9 → 0.1.10** (the CI pin at `analytics-service/requirements.txt:226`) and deliberately NOT restored — matching CI is the point, and every #3/#4/#5 mutation row is version-stamped against it. A verifier re-running those cycles on 0.1.9 would not be reproducing this evidence.

**Gates at `39688d69`:** pytest **4743 passed / 96 skipped / 0 failed** · `mypy --strict` **89 files clean** · `npx tsc --noEmit` **0** · full `npm run test:coverage` **8878 passed / 287 skipped / 0 failed** (697 files, all four thresholds clear) · `npm run lint` **0 errors** · **0** new `# type: ignore` across `56fb7167..HEAD` · `grep -rn MUTANT` → 0 · tree clean (only the orchestrator's `TODOS.md` and the pre-existing untracked `scripts/nautilus_factsheet.py`, neither touched).

**Open items the verifier inherits (not this plan's):** the two Phase 140.1 `gaps_found` warnings (`simulator.py:92` IP-keying → PYAPI-03 is 9/9 not 10/10; the two in-handler `HTTPException(429)` sites), O-1..O-4 in the repair programme, and the 12 non-environmental pytest skips.

### Blockers

- ~~143-01 leaves SC#1's alert MUTE until SENTRY_DSN is verified on the WORKER Railway service~~ — ⛔ PREMISE FALSE, RESOLVED 2026-08-17 (Plan 04). There is NO separate worker service and has not been since April: the loops were merged into the FastAPI process (main.py:80-86, after the 2026-04-20 'jobs queued but never processed' incident), dispatch_loop runs in the app lifespan (main.py:271), that process calls init_sentry() at import (main.py:69, since Phase 16), and SENTRY_DSN IS set on its Railway service. SC#1's alert half is TRUE in production. 143-01's init_sentry() covers the STANDALONE path only.
- 161-07 D-161-07-A: the wizard COMPOSITE arm still renders GATE_SERIES_PROVENANCE_UNVERIFIED for sampled_gapped — a false sentence on a reachable path (the 142.2 FIX-2 downgrade). Fix = route that arm through the examined/unexamined split; requires re-cutting one 142.2 oracle.
- 161.1: OQ-3 still OPEN — closes only when a founder executes the runbook's step 1 and records whether the database-level or role-level app.* GUC form verified. Also: deribit has ZERO live refresh coverage until plan 04's stitch_composite arm lands (TODOS 0.3)
- 161.1-04 (wave 4, 2026-08-25): the composite arm LANDED DORMANT — `enqueue_ledger_composite_refresh` (migration `20260825140000`), 8-arm SQL gate, static gates 10-11, and the D-15 non-destructive guard EXTENDED to `run_stitch_composite_job._stamp_failed` (a second destructive stamp plan 02's guard never covered; found by measurement, fixed under Rule 2). ⛔ **Task 3 is a BLOCKING founder LIVE op and is NOT done:** one manual `stitch_composite` enqueue for the one live PROD composite must be observed to completion (`last_return_date` advancing in the staleness view, NOT a job going green) before the composite schedule is documented as activatable. The runbook's composite section is deliberately UNWRITTEN until then. TODOS 0.3 stays OPEN — half of its close condition (the arm exists) is met, half (a composite observed to refresh) is not.
- 164-05 MEASURED: the phase-148 guard does NOT catch a second unstable_cache call site outside factsheet/[id]/v2/page.tsx (12/12 green under NEUTER-D). 164-07's closure guard does not close it either — the page imports the builder, not the reverse. Closed for the token route by src/app/factsheet-share/[token]/page.no-cache-reach.test.ts; the general repo-wide call-site pin is still unowned.
- `state.advance-plan` REFUSES on this STATE.md (measured 2026-09-01 by 164.3.1-09): the `## Current Position` section carries a **second** `Phase:` line — line 129, inside the retained `### Retained — Phase 156 close-out` block — so the verb returns `ambiguous_position_phase` and will not advance rather than silently picking the first. Left UNRESOLVED on purpose: that block is marked *do NOT lose this*, and restructuring a retained ledger is outside a measure-only plan's scope. ⚠️ Consequence: the `Plan: 1 of 12` line under Current Position is **STALE** (9 of 12 plans now have SUMMARYs on disk). Read the frontmatter `progress` block or count `.planning/phases/164.3.1-*/`, never that line. Fix = move the Phase-156 retained block out of `## Current Position` into its own top-level section, or teach the verb to ignore `###`-nested entries.
  ✅ **RESOLVED 2026-09-06, SUPERSEDING the entry above (kept as the dated diagnosis).** The two
  offending field labels in the retained Phase-156 block were relabelled `Retained phase:` /
  `Retained plan:`; `/^Phase:.*$/gm` no longer matches them, the `## Current Position` slice now
  carries exactly ONE `Phase:` line, and no sentence of the retained block was cut — the block
  carries its own dated SHAPE FIX note saying so. The relabel was chosen over the proposed
  "move the block to its own top-level section" because promoting its heading to `##` would have
  swallowed `### Phase 142.1 scope` and `### Phase 140.1 close-out` into a Phase-156 section.
  ⚠️ The entry above also cited "`Plan: 1 of 12` … 164.3.1" — that pointer is long gone; both
  pointer lines were re-cut in the same 2026-09-06 pass and now read the live 164.2 position.
  ⛔ Still true and unchanged: `state.patch` cannot write `Current Phase` / `Next recommended run`,
  because `## Current Position` is hand-maintained PROSE with bare `Field: value` lines rather than
  the `**Field:** last_activity_desc
  edited by hand, on purpose.
- ⚠️ **A working branch that is BEHIND main makes every GSD phase-directory reading lie, silently.**
  Measured 2026-09-06 on `phase-164.2-curated-copy`: 1 behind / 5 ahead of `origin/main`, missing
  exactly `d679f638` — the commit that carried 119 planning artifacts for 164.1 / 164.3.1 / 164.4 /
  164.4.1 onto main after `/gsd-pr-branch` filtered them out of PR #746's reviewer diff. In that
  checkout all four directories hold only `.gitkeep`, so `roadmap.analyze` calls four SHIPPED
  phases `empty` / `no_directory` and the derived progress integers drop. There is no gate for
  this. ⛔ Before trusting any `disk_status`, `completed_phases` or `next_phase` reading, run
  `git rev-list --left-right --count origin/main...HEAD` and confirm the left number is 0.
  See `## Current Position` for the full diagnosis and for why the two counters differ by design.
- [REDUNDER-PGCRON] **4** idiom gate files (**100** of 355 sections, incl. Phase 164.4 rank 1) cannot be falsified on the pg-lane, which has no pg_cron. Mechanism re-measured 2026-09-03 and it is **2 RAISE + 2 green-skip**, not the blanket all-files-RAISE this line used to claim: reconcile `:268` and retention `:212` RAISE EXCEPTION on the absent extension so their baseline is never GREEN; derive `:159` and the reaper `:282` baseline GREEN but withhold whole Parts behind a pg_cron-conditional NOTICE, so those arms are un-falsifiable. DEFERRED by founder decision 2026-09-03 (SCOPE AMENDMENT #2) and printed by the runner as `lane-blocked:` every run, with a per-run lane probe that reddens the gate (`lane-blocked-stale`) once pg_cron IS available. Needs a lane-substrate plan. Booked in TODOS.md.
- 164.4-01 <human-check> UNMET: the PR number, merged head SHA and SHA-bound sql-mutation ubuntu run id + wall clock are PENDING in 164.4-01-SUMMARY.md. Plan 164.4-02's precondition is gate=blocking-human and reads exactly those fields — it WILL halt until 164.4-01 is landed (/ship, /gsd-pr-branch + the CLAUDE.md deletion guard) and its CI board read SHA-bound.
- 164.4-02 <human-check> OPEN: the batch (b5fa08c2 / c850a790 / 9cffb584) was NOT pushed and no PR was opened, so there is no SHA-bound sql-mutation ubuntu green for it. Plan 03's precondition reads that run id / head SHA / wall clock out of 164.4-02-SUMMARY.md coverage D6, which is status: pending.
- 164.4-04 human-check CLOSED 2026-09-03: landed as PR #734 (head 03fb3bc9, squash-merged 6644dd3b, v0.77.5.0). CI run 33774615747 reports sql-mutation success in 171 s, the ubuntu job's own log carrying `arms: 86/86/0`, `biting: 86`, `lane-invocations: 86`, `tallies agree`, `coverage: files 4/71`, `per-arm lane time: mean 1.0s` — IDENTICAL to the macOS measurement, so the two hosts agree on this batch and the identity attribution held on the ubuntu PostgreSQL build. Recorded in coverage D9 of 164.4-04-SUMMARY.md. Plan 164.4-05 is UNBLOCKED.
- 164.4-05 human-check CLOSED 2026-09-03: landed as PR #735 (head f0d19bf7, squash-merged 5b97aadb, v0.77.6.0). CI run 33785233457 reports sql-mutation success in 232 s, the ubuntu job's own log carrying `arms: 134/134/0`, `biting: 134`, `lane-invocations: 134`, `tallies agree`, `coverage: files 9/71`, `per-arm lane time: mean 1.0s`, `No defects` — again identical to macOS. Recorded in coverage D11 of 164.4-05-SUMMARY.md. Plan 164.4-06 is UNBLOCKED.
- ⏱️ THREE ubuntu timing points now exist for `sql-mutation`: 45 arms/119 s, 86/171 s, 134/232 s. Linear fit **1.27 s per arm of JOB cost + ~62 s fixed overhead** — larger than the runner's own `per-arm lane time: mean 1.0s`, which measures the LANE only. The ~265-arm end state projects to ~399 s ≈ 6.6 min, inside `timeout-minutes: 15` without a raise. Plan 164.4-08 still re-justifies the timeout against its OWN measured run.
- 164.4-06 human-check CLOSED 2026-09-03: landed as PR #736 (head ba6fe1e2, squash-merged 6d6368ef, v0.77.7.0). CI run 33794810067 reports sql-mutation success in 278 s; the ubuntu job's own log carries `arms: 163/163/0`, `biting: 163`, `lane-invocations: 163`, `tallies agree`, `coverage: files 13/71`, `No defects` — identical to macOS for the fourth batch running. Recorded in coverage D10 of 164.4-06-SUMMARY.md. Plan 164.4-07 is UNBLOCKED.
- ⏱️ FOUR ubuntu timing points: 45 arms/119 s, 86/171 s, 134/232 s, 163/278 s. Refit **1.35 s per arm of JOB cost + ~58 s fixed** (the runner's own `per-arm lane time: mean 1.0s` measures the LANE only). ~265-arm end state projects to ~416 s ≈ 6.9 min, inside `timeout-minutes: 15`. The 3-point fit predicted 269 s for this run and measured 278 — 3% over, so the model is slightly optimistic; plan 164.4-08 re-justifies the timeout against its own run.
- 164.4-07 human-check CLOSED 2026-09-03: landed as PR #737 (head 4a9f33da, squash-merged 214184d7, v0.77.8.0). CI run 33804312706, sql-mutation success, 23/23 checks. Corpus identical to macOS (`arms: 189/189/0`, `biting: 189`, `lane-invocations: 189`, `coverage: files 17/71`, `No defects`). Recorded in coverage D10 of 164.4-07-SUMMARY.md. Plan 164.4-08 is UNBLOCKED.
- ✅ 164.4-09 human-check CLOSED 2026-09-04: landed as PR #741 (head f9f455b6, squash-merged a55ff918, v0.77.10.0), **24/24 green**. `sql-mutation` run 33872399902, 369 s: `coverage: files 28/71`, `arms: 239/239/0`, `biting: 239`, `lane-invocations: 239`, `mean 1.0s`, `No defects`. FILES_FLOOR 28, ARMS_FLOOR 239, WAIVED_CEILING still 0. Batch 6 landed REDUCED — 5 files, not 6.
- ⚖️ FOUNDER CALL 2026-09-04 on the pg_cron blocker: **retire the deferral, do not grow it.** A FIFTH file (`test_compute_jobs_error_kind_copy_parity.sql`) turned out to be un-baselineable because its apply list needs `20260826140000`, the only migration widening `compute_jobs_error_kind_check` to admit `'orphaned'`, and that migration hard-RAISEs `0A000` at :206-208 without pg_cron. Rather than defer a fifth file, pg_cron goes ON the lane. Inserted as **Phase 164.4.1 PGCRON-LANE** (`gsd-tools phase next-decimal` resolved the number; precedent 164.3 → 164.3.1). ⚠️ It is a PHASE, not a plan in 164.4: adding it inside 164.4 would silently reverse SCOPE AMENDMENT #2, and pg_cron changes lane startup for EVERY arm while 164.4's floors are still ratcheting sequentially. STATE's `current_phase` pointer was deliberately NOT advanced to it — 164.4 has waves 11 and 12 left.
- ⚖️ ORCHESTRATOR CALL 2026-09-04 (by precedent, not re-escalated): `test_resync_retry_single_job.sql` assertion (b) was the SAME shape as `[REDUNDER-WAIVER-01]` — arm bites, no first-failure mutation — which the founder had already resolved one wave earlier as *fix, not waive*. (b)'s INSERT now uses the `EXCEPTION WHEN unique_violation` idiom assertion (c) already uses ten lines below it in the same file. Measured: `TEST FAILED (` occurrences 0 before, exactly 1 after, and it is (b). `WAIVED_CEILING` stays 0; the phase has taken ZERO waivers across ten waves.
- ⚠️ TWO CHECKS WERE WEAKER THAN THEY CLAIMED, both found by MEASURING rather than reading. (1) `test_resync_retry_single_job.sql`'s header credited assertion (a)'s dedup to `compute_jobs_one_inflight_per_kind_strategy`; excluding `process_key_long` from it — proved applied by re-reading `pg_indexes.indexdef` — left the gate at exit 0, and so did deleting the RPC's select-existing ALONE (the index dedups via `ON CONFLICT DO NOTHING` and the lost-race re-read returns the same id). (a)'s twin had to be LAYERED; a single-anchor twin would have shipped looking correct and proving nothing. (2) Plan 09 claimed the RED-arm fixtures "derive from GREEN_LOG and follow automatically" — false, 15 literal integers live in their own regexes.
- ⚠️ THE ci.yml TIMING PROJECTION UNDERCOUNTS: it multiplies ARMS by per-lane time, but the job also runs a baseline AND a restore leg per FILE (the runner prints `plus 28 baseline / 28 restore leg(s)` — those are lanes too). Measured wave 9 → 10: +20 arms cost +36 s, because 5 new files added 10 further legs. Phase end is ~7.9 min, not the 6.6 min the comment projects. Inside `timeout-minutes: 15` either way, so it is a MODEL correction, not a budget problem — fix the formula to count LEGS, not arms, in the next batch that touches the comment.
- ✅ 164.4-08 human-check CLOSED 2026-09-04: landed as PR #738 (head 33e5a8c6, squash-merged f82d9c1b, v0.77.9.0). `sql-mutation` SUCCESS on ubuntu, run 33854344121: `coverage: files 23/71`, `arms: 219/219/0`, `biting: 219`, `lane-invocations: 219`, tallies agree, `No defects`. FILES_FLOOR 23, ARMS_FLOOR 219, WAIVED_CEILING still 0 — the phase has taken ZERO waivers. Plan 164.4-09 is UNBLOCKED.
- ⭐⏱️ **THE WAVE-8 TIMING SCARE IS RESOLVED: IT WAS HOST VARIANCE.** Wave 9 measured **333 s for 219 arms at `mean 1.0s`/lane** against wave 8's **458 s for 189 arms at 1.7s**. LARGER AND FASTER — a real per-lane cost cannot be unpaid by a bigger corpus, so run 33804312706 is an outlier. The linear model holds at ~1.0 s/lane + ~130 s fixed, putting the ~265-arm phase end near **6.6 min** against `timeout-minutes: 15`. ci.yml now records both observations and says which reading a future 1.7 s would falsify.
- ⚖️ FOUNDER CALL 2026-09-04 on `[REDUNDER-WAIVER-01]`: **reorder, do not waive.** `test_get_published_trust_signals.sql` assertion 5 proves the anon EXECUTE grant that assertions 1-3 need in order to call the function at all, so it is a PRECONDITION that belonged ahead of them; `REVOKE EXECUTE` used to abort at assertion 1 with a raw 42501 naming no arm. Now it fails as `TEST FAILED (5)`, first and only error, zero 42501 in the log. Byte-identical relocation (6 non-comment lines out, the same 6 in) and the phase's ONE authorised executable-SQL edit to a gate file.
- ⚖️ FOUNDER CALL 2026-09-04 on the Phase 29 frozen-spine collision: **tighten the pin, do not retire it.** `test_scenarios_rls.sql` was pinned by FILENAME-absence from the phase delta, which a comment trips. It now compares the file's NON-COMMENT lines against the baseline and requires them byte-identical — stricter than the Phase 59 precedent (which retired the sibling pin in favour of a guard-regex presence check) and stricter than the filename proxy it replaces. Proven falsifiable: executable line changed -> RED naming the file; whole-line comment appended -> GREEN; restored -> 7/7.
- ⚠️ CI IS ADVISORY-RED ON MAIN AND IT IS NOT THIS PHASE'S DOING — `[CI-GDPR-TIMEOUT-01]`. `gdpr-export-coverage-hook.test.ts` B10 #8 times out at 30 s on slow runners; PROVEN pre-existing by control PR #739 (empty commit, main's tree unchanged) failing identically, run 33856182272. Runner spread measured at 2x (714 s vs 356 s for the same shard). ⛔ FIX IT BEFORE WAVE 10 so the remaining waves land on a clean board and no real failure hides in the noise.
- ⚠️ TOOLING TRAP measured 2026-09-04: `gh run view --log` TRUNCATES — it cut the two minutes holding the `Failed Tests` block, so a clean assertion failure read as a HANG with no summary for three investigations. Use `gh api repos/<owner>/<repo>/actions/jobs/<id>/logs`.
- ⛔⏱️ THE TIMING MODEL BROKE ON WAVE 8 AND THE TIMEOUT MARGIN IS NO LONGER COMFORTABLE. Run 33804312706 took **458 s** against a 313 s projection (46% over). The cause is in the job's OWN log: `per-arm lane time: mean 1.7s over 189 arm run(s)`. Every earlier ubuntu run reported **1.0s**, and the orchestrator's LOCAL run of the identical corpus also measured 1.0s — so this is NOT arm count and NOT the batch's content; the ubuntu lanes ran ~70% slower. One observation cannot separate CI-host variance from a real per-lane cost this batch's longer apply lists impose only on the ubuntu build. ⚠️ At the WORST observed 1.7 s/arm the ~265-arm end state projects to roughly **11 minutes** against `timeout-minutes: 15`. The earlier 6.9-min projection assumed 1.0 s and is now superseded. **Plan 164.4-08 must re-justify the timeout against the WORST observed per-lane cost, not the mean, and should treat raising it as the likely correct answer** — the trigger its own ci.yml comment names is 'a measured run approaching ~10 minutes'.
- ⛔ ORCHESTRATOR TRAP, measured wave 6: editing ANY tracked file while `run.mjs` is in flight fails the run with a `dirty-checkout` defect (a version bump did it), and `RUNNER_EXIT=1` then reads exactly like a broken batch. Read the defect KIND before concluding — `dirty-checkout` with no arm and no file named is the orchestrator's own hand, not the corpus. Serialise: clean tree -> run -> then bump.
- 164.4.1-03 BLOCKED on a founder decision: the retention gate's 3/JOB-05 section has NO first-failure mutation (measured twice on real lanes), so the corpus carries 1 waiver against WAIVED_CEILING 0. The full mutation-runner run now exits 1 on TWO defects and mutation-runner-floors.test.ts's WAIVER CREEP arm is RED, both deliberately. Decide: raise WAIVED_CEILING to 1, or restructure the gate's three-deep registration guard. See 164.4.1-03-SUMMARY.md.
- SC-1's ubuntu half and SC-3's ubuntu cleared half are UNMEASURED at 164.4.1-06: no SHA-bound workflow_dispatch of the finished 44-file/363-arm tree exists, so there is no ubuntu wall clock, no ubuntu per-arm lane time, and ci.yml's TIMEOUT DECISION block carries no number from this phase. Owed to the orchestrator after merge.
- Plan 164.4.1-06 Task 2's CLEARED grep over 164.4.1-TRIPWIRE-FIRED.log ALREADY returns 1 at base ddfd55d3, satisfied by plan 01's own header sentence — a green there proves nothing. Booked as deferred-items D-164.4.1-06-1; repair belongs in the assertion (bind to run id + 40-hex sha), not the document.
- Phase 164.5 plan 05 task 3 is a blocking-human checkpoint:decision, UNANSWERED: amend ROADMAP criterion 5 to the '0 NEW drift' reading, or hold it open pending the founder's decision on applying the 31 migrations to shared TEST. Tasks 1-2 are complete; ROADMAP.md and TODOS.md were deliberately NOT edited. Criterion 5 is recorded OPEN.

- ✅ **164.8.2 GATEHARDENING SHIPPED 2026-09-10 as PR #772** (head `0c160c28` on the filtered branch `phase-164.8.2-gatehardening-pr`; filter reports picked=102, on-branch=102, skipped-planning-only=14, CODE IDENTICAL at 15965 lines, 0 forbidden paths, deletion-guard count 0, working 54 files -> pr 32). **ZERO migrations** — `supabase-migrate.yml`'s `paths:` filter means the merge applies nothing to any database, so neither the PROD auto-apply nor the TEST-first gate is in play.
- ⭐ **THE RECURSION IS THE RESULT, not any single gate.** Six review rounds ran over this phase. **Rounds one through five EACH found a control weaker than the sentence beside it — including inside the previous round's fixes.** Round 2 found twelve findings against round 1; round 3 found five blockers against those; round 4 found a guard that was unreachable, blind and unfalsifiable at once; round 5 found that the CURE for it had blinded the scanner to 18% of its own file. Round 6 found none, and both reviewers reached that independently by REBUILDING the shipped logic and re-deriving its claims over all 874 test files rather than reading the code. ⚠️ Read that as a standing warning about review depth on gate code, not as a story about this phase.
- ⛔ **THE CLASS THAT COST THE MOST WAS TRIVIAL: `String.indexOf`/`lastIndexOf`/`search` return `-1`.** `s.slice(-1)` is the LAST CHARACTER and `s.slice(0, -1)` is nearly the WHOLE string, so an assertion over either passes VACUOUSLY. Found live, not hypothetically: a byte-identity pin over an entire mutex protocol comparing one newline literal to another; an arm asserting *"the credential gate carries no `if:`"* that passed **because the step no longer existed**; and an adjacency check written `Math.abs(a.indexOf(x) - a.indexOf(y)) === 1`, true when one index is `-1` and the other `0` — it passed exactly when a leg it names was MISSING. Twelve sites closed across eleven files, each behind a helper that THROWS naming the missing anchor. ⛔ No `?? ''`, no `|| 0`, no `Math.max(0, i)`: an absent anchor means the subject is not the shape the code assumed, which is a FINDING, not a value to substitute. A standing gate now enforces the class across every test file in `src/__tests__`.
- ⚠️ **THE GATE ITSELF WAS REBUILT THREE TIMES, THEN CUT BACK.** Its comment stripper was a REGEX, and these files pin SHELL workflows and quote their globs verbatim — `"${outdir}"/*.err` opens a block comment. **Measured: 858 lines, 18% of its own subject, deleted before the scan ever saw them.** Its scope claimed a class and delivered 2 files, then 137 while silently skipping 346 `.test.tsx`. Its own anti-vacuity floor read the RAW source, where both pinned files carry the offending expression in comments BY DESIGN — green forever regardless of the code. Then it lost its self-referential edge: 96 lines of tolerance machinery whose own calibration legs called the untolerated path and therefore COULD NOT FAIL, a duplicate copy that had been given the naive stripper *in the same branch that diagnosed it*, and a 4718-line strip subject replaced by a 201-line synthetic that cannot rot. Deleting the duplication was PROVEN, not assumed — an offender injected at five depths into the file whose local rule was removed is reported by the survivor, each at the correct line.
- Gates re-run by the orchestrator on the merged tree, none delegated: vitest **853 files / 14,644 tests / 0 failed** (19 files / 280 tests skipped), `restore-test-from-baseline.sh --self-test` **27/27**, `test-ledger-drift-check.sh --self-test` **11/11**, `tsc --noEmit` clean, `eslint` clean. Every assertion added or changed was neutered, observed RED, and restored **from a byte backup** — never `git checkout --`.
- `164.8.2-SECURITY.md` written from State B (no prior file, PLAN threat model on disk): **24/24 closed, `threats_open: 0`**, ASVS level 1, `block_on: high`, 3 accepted risks and 7 residuals each recorded with a severity and a destination phase. ⚠️ The auditor found TWO of the orchestrator's own errors: an item claimed by two phases at once, and a FALSE BINARY put to the founder — the refuse-vs-withhold question has a third option that costs neither side, now recorded before anyone is asked to choose.
- 📋 **14 residuals booked in `TODOS.md`, each naming exactly ONE destination phase** (164.8.4 GATERESIDUE, 164.9 TESTISOLATION). **None is CARDINAL** — no control that cannot fail, no assertion vacuous today, no gate green over an empty corpus. The three worth knowing: the published-`.sql` scan **refuses without withholding** (the file it names still ships in a 90-day artifact); one psql read leaves stderr unredirected into a **public** Actions log against its own file's NON-NEGOTIABLES; and a local wrapper's `bun` shebang auto-loaded `.env.local` into a child `vitest`, producing **real INSERTs against shared TEST** — PROD provably untouched, and the ONE residual with a confirmed incident rather than a latent path.
- ⚠️ **THE CLASS-LINT'S SCOPE CLAIM OUTRAN ITS FILTER THREE TIMES ON ONE BRANCH** (2 files -> 137 -> 139, the last still skipping 5 by directory depth). Phase 164.8.4's routed deliverable is explicitly **NOT a fourth widening** but a mechanism that makes claim and file set agree BY CONSTRUCTION. A fourth widening would be the same defect wearing the fix's clothes.
- ⚖️ **ORCHESTRATOR CALL 2026-09-10 on phase creation:** the founder's stopping rule was *"wenn dann immer noch Kardinalsfehler, in eine neue Phase"* — CONDITIONAL on a cardinal error. Round six found none, so opening Phase 164.8.5 SCOPEAXIS was an over-application of the rule; it was FOLDED INTO 164.8.4 and removed, and its empty artifact directory deleted here. ⛔ Separately: the ROADMAP was hand-edited before that was caught. The CLAUDE.md "handlers clobber ROADMAP" warning covers the PROGRESS/STATE handlers ONLY — it does NOT license hand-editing a phase into the roadmap. Phase edits go through `/gsd-phase --edit`.
- ⛔ **PHASE 164.6.2 CRITERION 2 CANNOT CLOSE AT HEAD, and the cause is DEPLOY ORDERING, not the broker.** MEASURED 2026-09-14 (plan 04, `164.6.2-MEASUREMENT.md`): the founder set the three Railway variables and the redeploy fired and SUCCEEDED — ⭐ RESEARCH assumption A5 is now a measured fact — but the deployed analytics sha is `5dead88a` (= `main` = Phase 164.8.3's ship), and `heal_mt5_terminal_session`, `initialize_with_credentials` and `mt5_terminal_key` have **ZERO** occurrences under `analytics-service/` at that sha; `services/mt5_relogin.py` does not exist there; the deployed `lifespan` starts **4** tasks, not 5. **20 of the last 20** analytics deployments carry `branch: main`, and the phase branch is unmerged. ⛔ The gateway was therefore deliberately NOT restarted: a restart has exactly one possible outcome, entailed by the absence of the code, so recording it as outcome 3 would name RESEARCH assumption A3 (a broker-side block) as the live suspect against a state nobody measured. Recorded as **OUTCOME 0**. ⚠️ Question THREE is `verdict: UNSETTLED` (`terminal_info` null ⇒ `trade_allowed` unreadable), so plan 04 task 2 edited NOTHING and both instruments are `cmp`-proven byte-identical to their pre-edit backups. ⚠️ `164.6.2-HANDOVER.md` section 3 is false OF PRODUCTION — it promises the founder that a new analytics process starts the heal. ⛔ **Plan 04's `checkpoint:decision` was DECIDED 2026-09-14 (see the decision entry below); the phase remains deliberately HELD OPEN and criterion 2 does NOT close until wave 5.** ⚠️ The ship that would deploy the heal was itself blocked by `[164.6.2-HYGIENE-PROSE-SELF-TRIP]` — ✅ CLOSED by the founder in `a2ac07ae`, lint GREEN, so that blocker is lifted.
- ⭐ **PHASE 164.6.2 — FOUNDER DECISIONS TAKEN 2026-09-14 at plan 04's decision checkpoint; the checkpoint is now CLOSED and the PHASE is deliberately HELD OPEN.** **DECISION 1:** the FOURTH option was taken — *hold 164.6.2 OPEN on OUTCOME 0, ship the branch, take the real measurement as a post-ship **WAVE 5***. Criterion 2 is UNCHANGED; only its precondition is now explicit. ⛔ `window-acceptable` REJECTED (it presupposes a measured window that does not exist) and `hold-open-outcome-3` REJECTED (it blames a broker-side block, RESEARCH assumption A3, for our own absent code). ⛔ **The keepalive is NOT booked** — no window was measured and an interval chosen now is the guess D-06 exists to prevent. **DECISION 2:** `[164.6.2-RAISE-LAST-SHAPE-ONLY]` (✅ its destination was settled on 2026-09-15 — Phase 164.6.4 criterion 5 — and it is CLOSED there by `4f1963fd`; both mentions in this dated entry are lineage, not live claims) goes to a new phase or a post-ship plan of its own, ⛔ **NOT** Phase 164.6 GATE-HYGIENE — kind mismatch, it edits `Mt5Client.login()` on the live job path while 164.6's remaining scope is lint rules, tests and prose. **ROUTED, all via `/gsd-phase --edit`, milestone scope re-derived before and after (unchanged, 37 phases, identical set) and `roadmap validate` returning zero warnings:** `[164.6.2-KILLSWITCH-COMMENT-DRIFT]` → **164.6** (criterion 17); `[164.6.2-PLAN04-GATE-INTENT-DRIFT]` → **164.8.4** (criterion 10, all three instrument defects recorded concretely); the gateway image digest pin AND the downstream deploy-observation dependency → **164.11** (criteria 7-8); `[164.6.2-CRITERION2-NEEDS-DEPLOY]`, wave 5, question THREE and `[164.6.2-RAISE-LAST-SHAPE-ONLY]` → **164.6.2** (criteria 6-9, `--force`, phase is in_progress). ⛔ No blank destination and nothing booked into a shipped phase. ⚠️ **WAVE 5's PRECONDITION, and it is TWO facts not one:** the branch must be MERGED *and* the merge must be OBSERVED to have DEPLOYED — Phase 164.11 measured FIVE SKIPPED analytics deployments in three days, so confirm `/health`'s `git_sha` matches the merge commit BEFORE restarting anything or reading `trade_allowed`. ✅ `[164.6.2-HYGIENE-PROSE-SELF-TRIP]` CLOSED by the founder in `a2ac07ae` — lint GREEN (`6385 tracked files scanned`); the two RUNNABLE regexes were RESPELLED (`/Us[e]rs/`, identical matched language) and the prose hit spelled escaped, then re-calibrated four ways. ⛔ A respelling, not a relaxation.

## ⛔ Standing constraint from Phase 164.3.1 — do not lose this between sessions

**Hold migration PRs until Phase 164.3.1 AND Phase 164.4 have BOTH landed.**

VAC-04's zero path now fails closed (amended D-07, 2026-09-01, reversing a same-day call that
would have deferred the flip to 164.4 and left success criterion 4 unmet). The wedge risk that
deferral was meant to avoid is carried by ORDERING instead of by weakening the gate.

D-13 narrows what is actually held: a changed set containing **no textual `CREATE … FUNCTION`
anywhere** passes with a notice (measured: 108 of 262 migrations), so only a genuinely BLIND zero
refuses. A block at `scripts/prod-body-drift-check.sh`'s zero path is the gate WORKING — route the
ordering, never the gate. Do not add an ack-pragma; the reopen pin in
`src/__tests__/drift-check-scripts.test.ts` REDs by execution if the path is reverted to `exit 0`,
and by name if the `VAC04-ZERO-PATH-FAILS-CLOSED` marker is deleted.

**SC-4 is MET, not PARTIAL.** Any artifact still saying PARTIAL is superseded — see
`164.3.1-CONTEXT.md` § Amendment 2026-09-01.

## Operator Next Steps

- v1.25 PORTFOLIO is roadmapped: start 287 BOOKBASELINE, 288 BOOKDESIGN, 290 FXRATES and 297 DOLLARREAD (`/gsd-autonomous --only N`); the carried 155.2 LIVEPARITY, 157 FOUNDER-CONFIRM, 228 KEYANSWERS, 271 BALCHG, 276 MT5SERVERLEARN and 286 WRITERS keep their founder waits
- Carried check: `reset-password-no-session` needs one signed-out password reset on PROD, then close the debug session
