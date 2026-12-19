# Roadmap: Quantalyze

## Milestones

- ✅ **v1.21 UX — trustworthy, navigable, lean** — Phases 192–206 (shipped 2026-11-13)
- ✅ **v1.20 Backlog Burndown** — Phases 158–191 (shipped 2026-11-06)
- ✅ **v1.19 JOB/RATE** — Phases 143–146, 146.1, 146.2 (shipped 2026-08-20)
- ✅ **v1.18 MT5-VERIFY & founder confirmations** — Phases 155, 155.1, 207–220 (shipped 2026-11-23; 155.2's remaining work, 157 and 221–225 moved to v1.22 2026-11-23, then 221 and 224 to v1.23 by F-10, and 155.2 and 157 to v1.23 2026-11-25)
- ✅ **v1.22 TRUTH — data you can trust** — Phases 222, 223, 225, 226, 227, 229, 231–241, 250–253 (shipped 2026-12-01; 228 and 230 moved to v1.23 2026-11-27)
- ✅ **v1.23 HARDEN — security, alerting, tooling** — Phases 221, 224, 230, 242–249, 254–266 (shipped 2026-12-07; 155.2, 157 and 228 moved to v1.24 by founder ruling 2026-12-06)
- ✅ **v1.24 TIGHTEN — carried debt, venue robustness, ops and upkeep** — Phases 267–270, 272–275, 277–285, 285.1 (shipped 2026-12-19; 155.2, 157, 228, 271, 276 and 286 carried into v1.25 by founder ruling 2026-12-19)
- 📋 **v1.25 (not yet started)** — holds the carried Phases 155.2, 157, 228, 271, 276 and 286; name, goal and requirements are set by `/gsd-new-milestone`
- ✅ **v1.17 MT5 — ingested, wizardable, surfaced** — Phases 147–154, 156 (shipped 2026-08-14)
- ✅ **v1.16 Production Resilience & Reliability** — Phases 140–142 (shipped 2026-08-14)
- Earlier milestones: see "Shipped Milestones" below.

## Phases

<details>
<summary>✅ v1.24 TIGHTEN — carried debt, venue robustness, ops and upkeep (Phases 267–270, 272–275, 277–285, 285.1) — SHIPPED 2026-12-19</summary>

18 phases delivered and verified. Audit `tech_debt`: 44/44 requirements (43 phase-mapped plus PROOF-01), 6/8 integration seams traced and wired, 3/4 flows. The founder ruled the close on 2026-12-19 (relayed by the coordinator): v1.24 closes now, and the six open phases 155.2 LIVEPARITY, 157 FOUNDER-CONFIRM, 228 KEYANSWERS, 271 BALCHG, 276 MT5SERVERLEARN and 286 WRITERS are carried, unchanged, into v1.25 with their 14 requirements. They are carried, not done and not failed; see `## 📋 Next milestone` below. Full detail: [`milestones/v1.24-ROADMAP.md`](milestones/v1.24-ROADMAP.md), [`milestones/v1.24-MILESTONE-AUDIT.md`](milestones/v1.24-MILESTONE-AUDIT.md), phase directories: `milestones/v1.24-phases/`.

</details>

<details>
<summary>✅ v1.23 HARDEN — security, alerting, tooling (Phases 221, 224, 230, 242–249, 254–266) — SHIPPED 2026-12-07</summary>

24 phases delivered and verified. Audit `tech_debt`: 39/39 requirements (38 phase-mapped plus PROOF-01), 10/12 integration seams traced and wired, 5/7 flows. The founder decided the close on 2026-12-06: "Close v1.23 after 264 (Recommended)", plus "my blockers should be moved to the next milestone", so 155.2 LIVEPARITY, 157 FOUNDER-CONFIRM and 228 KEYANSWERS move to v1.24 with their 12 requirements. Full detail: [`milestones/v1.23-ROADMAP.md`](milestones/v1.23-ROADMAP.md), [`milestones/v1.23-MILESTONE-AUDIT.md`](milestones/v1.23-MILESTONE-AUDIT.md).

</details>

<details>
<summary>✅ v1.22 TRUTH — data you can trust (Phases 222, 223, 225, 226, 227, 229, 231–241, 250–253) — SHIPPED 2026-12-01</summary>

21 phases delivered and verified. Audit `tech_debt`: 67/67 requirements (66 phase-mapped plus PROOF-01), 10/10 integration seams, 3/3 flows. INT-01 was closed by Phase 224 (v1.23). The founder decided the close on 2026-12-01. "Acknowledge, resolve 2 debug (Recommended)": 209 historical open items were acknowledged, two debug sessions were resolved, and 86 archived table-row deferred items are disclosed because the CLI writer cannot acknowledge them. "Book one v1.23 phase (Recommended)": the six carried MEDIUMs went to one v1.23 cleanup phase. 228 KEYANSWERS and 230 MT5NIGHTLY moved to v1.23 on 2026-11-27, and 155.2 and 157 on 2026-11-25. Full detail: [`milestones/v1.22-ROADMAP.md`](milestones/v1.22-ROADMAP.md), [`milestones/v1.22-MILESTONE-AUDIT.md`](milestones/v1.22-MILESTONE-AUDIT.md).

</details>

<details>
<summary>✅ v1.18 MT5-VERIFY & founder confirmations (Phases 155, 155.1, 207–220) — SHIPPED 2026-11-23</summary>

16 phases delivered and verified (155, 155.1, 207–220). Audit `passed`: 5/5 requirements (PARITY-01..04, MT5-06), 11/11 integration links, 4/4 flows. Started 2026-08-14, parked 2026-08-20, resumed 2026-11-13. Phase 155.2 LIVEPARITY's remaining work (with MT5-07..10, MT5-15, MT5-GOAL-01), Phase 157 FOUNDER-CONFIRM (with FCONF-01..04) and Phases 221–225 moved to the next milestone by founder rulings on 2026-11-23; they are listed under `## 📋 Next milestone` below, and their requirement text, with founder decisions D-A..D-E, is carried in [`milestones/v1.18-REQUIREMENTS.md`](milestones/v1.18-REQUIREMENTS.md) under "Carried to the next milestone". The pre-close `audit-open` check still refuses on archived history and was done by hand. Full detail: [`milestones/v1.18-ROADMAP.md`](milestones/v1.18-ROADMAP.md), audit: [`milestones/v1.18-MILESTONE-AUDIT.md`](milestones/v1.18-MILESTONE-AUDIT.md), phase directories: `milestones/v1.18-phases/`.

</details>

<details>
<summary>✅ v1.21 UX — trustworthy, navigable, lean (Phases 192–206) — SHIPPED 2026-11-13</summary>

18 phases delivered and verified (192–206, with 194.1, 194.2 and 201.1 inserted). Audit `tech_debt`: 32/32 requirements, 10/10 integration seams, 3/3 flows. The pre-close `audit-open` check was skipped by founder decision (it refuses on archived history). The composer range-as-dates fix is booked for the next milestone (`201.1-COMPOSER-RANGE-AS-DATES`). Full detail: [`milestones/v1.21-ROADMAP.md`](milestones/v1.21-ROADMAP.md), requirements: [`milestones/v1.21-REQUIREMENTS.md`](milestones/v1.21-REQUIREMENTS.md), audit: [`milestones/v1.21-MILESTONE-AUDIT.md`](milestones/v1.21-MILESTONE-AUDIT.md), phase directories: `milestones/v1.21-phases/`.

</details>

<details>
<summary>✅ v1.20 Backlog Burndown (Phases 158–191) — SHIPPED 2026-11-06</summary>

150 phases in the roadmap: 142 delivered and verified, 8 retired or absorbed (164.6.6.3.6, 165, 165.1, 165.2, 181, 182, 187, 189). Audit `tech_debt`: 62/64 requirements (DEPS-01 descoped, HONEST-07 deferred). Phase 188's SC-4 residual moves to a follow-up phase in the next milestone (D-13). Full detail: [`milestones/v1.20-ROADMAP.md`](milestones/v1.20-ROADMAP.md), requirements: [`milestones/v1.20-REQUIREMENTS.md`](milestones/v1.20-REQUIREMENTS.md), audit: [`milestones/v1.20-MILESTONE-AUDIT.md`](milestones/v1.20-MILESTONE-AUDIT.md), phase directories: `milestones/v1.20-phases/`.

</details>

<details>
<summary>✅ v1.19 JOB/RATE (Phases 143–146, 146.1, 146.2) — SHIPPED 2026-08-20</summary>

6/6 phases passed, 9/9 requirements (JOB-04/05/06/08, RATE-01..05), audit `tech_debt`. Full detail: [`milestones/v1.19-ROADMAP.md`](milestones/v1.19-ROADMAP.md).

</details>

<details>
<summary>✅ v1.17 MT5 — ingested, wizardable, surfaced (Phases 147–154, 156) — SHIPPED 2026-08-14</summary>

Phase 155 was carried to v1.18 and the title amended to match what was delivered. ⛔ MT5 is NOT advertised: nobody has compared our numbers to the terminal's. Full detail: [`milestones/v1.17-ROADMAP.md`](milestones/v1.17-ROADMAP.md).

</details>

<details>
<summary>✅ v1.16 Production Resilience & Reliability (Phases 140–142) — SHIPPED 2026-08-14</summary>

Full detail: [`milestones/v1.16-ROADMAP.md`](milestones/v1.16-ROADMAP.md).

</details>

---

## Shipped Milestones

> Collapsed index — one line per shipped milestone. Full per-milestone detail
> lives in `.planning/MILESTONES.md` and the `.planning/milestones/` archives.
> (Rebuilt 2026-07-25 from MILESTONES.md after a truncation accident; the prior
> inline v1.12/v1.13 detail sections were duplicative of their archives.)

- ✅ **v0.14.0.0 — Sprint 8: Bridge V2**
- ✅ **v0.15.0.0 — Sprint 9: Demo-to-Production**
- ✅ **v0.16.0.0 — Phase 11: Onboarding & Security Readiness**
- ✅ **v0.17.0.0 — Sprint 12: KPI Parity and Discovery v2**
- ✅ **v1.0.0 — API-Key Rewrite** (Diagnose → Fix → Unify → Ship to LPs)
- ✅ **v1.1.0 — Scenario Analysis** (Surface → Honesty → Persist → Read → Quant)
- ✅ **v1.2 — Allocator Cohesion** (tag `v1.2` @ `11775460`)
- ✅ **v1.2.1 — scenario-tab-hardening** (tag `v1.2.1` @ `e5e4f3d2`)
- ✅ **v1.2.2 — scenario-tab-factsheet-parity** (tag `v1.2.2` @ `43e57dd0`)
- ✅ **v1.3 — Mobile & Adaptive UI** (2026-06-28)
- ✅ **v1.4 — Frontend Excellence** (tag `v1.4` @ `4c4ca537`)
- ✅ **v1.5 — Scenario Coverage-Window Blend** (tag `v1.5` @ `f8b502e7`)
- ✅ **v1.6 — Scenario Series-Space Purification** (tag `v1.6` @ `f78f036b`)
- ✅ **v1.7 — Deribit Exchange Coverage & Carry-Forward Burn-Down** (tag `v1.7` @ `9a1e7b8e`)
- ✅ **v1.8 — Flow-Aware Time-Weighted Returns + Native-Unit NAV** (tag `v1.8` @ `eb8e357e`)
- ✅ **v1.9 — Multi-Key Composite Strategy** (tag `v1.9` @ `044bee50`). Archive: `milestones/v1.9-ROADMAP.md`.
- ✅ **v1.9.1 — Composite Onboarding Hardening** (tag `v1.9.1` @ `be215b15`). Archive: `milestones/v1.9.1-ROADMAP.md`.
- ✅ **v1.10 — Demo-Hero Portfolio Intelligence + Options MTM + Backbone Unification** (2026-07-15). Archive: `milestones/v1.10-ROADMAP.md`.
- ✅ **v1.11 — Scenario Composer v2** (tag `v1.11` @ `a42f4bcf`, Phases 109–117). Every source is a daily-series constituent under a coherent manager/allocator role model. Archive: `milestones/v1.11-ROADMAP.md`.
- ✅ **v1.12 — sFOX Verified Integration (Foundation, flag-OFF)** (tag `v1.12` @ `92be47af`, Phases 118–123). Live sFOX `api_verified` foundation shipped dormant; go-live re-homed to v1.13. Archive: `milestones/v1.12-ROADMAP.md`.
- ✅ **v1.13 — Infra: sFOX go-live foundation + worker rebuild** (tag `v1.13`, Phases 125–130, shipped FLAG-OFF 2026-07-19, closed 2026-07-22). Railway static-egress + worker rebuild + trust-tier SECDEF. Archive: `milestones/v1.13-ROADMAP.md`.
- ✅ **v1.14 — Smoothed options MTM (third factsheet basis)** (tag `v1.14` @ `0adde939`, v0.48.0.x, Phases 131–133, shipped + flipped LIVE 2026-07-23; PRs #633 + #635). Additive third `pnl_basis` `smoothed_mtm` (daily ΔMTM redistribution, total-preserving; cash/MTM byte-identical). Archive: `milestones/v1.14-ROADMAP.md`. Review: `v1.14-BIG-REVIEW.md` (SHIP).
- ✅ **v1.15 — MetaTrader 5: live api_verified account sync** (tag `v1.15`, v0.49.0.0→v0.49.4.0, Phases 134–139, shipped DARK 2026-07-24 + flipped LIVE 2026-07-25; PRs #636 + #637/#640/#641/#642). Self-hosted Wine gateway + `mt5linux` net client → deal-ledger equity reconstruction → the ONE backbone with `api_verified`; √252 traditional; 3-field creds. Prod gateway private+live, Vantage acct 26547876 soaked green, flags flipped LIVE. Archive: `milestones/v1.15-ROADMAP.md` + `v1.15-REQUIREMENTS.md`. Audit: `v1.15-MILESTONE-AUDIT.md`.
- ✅ **v1.16 — Production Resilience & Reliability** (Phases 140–142, closed 2026-08-14). Archive: `milestones/v1.16-ROADMAP.md`.
- ✅ **v1.17 — MT5: ingested, wizardable, surfaced** (Phases 147–154, 156, closed 2026-08-14, v0.62.0.0). Archive: `milestones/v1.17-ROADMAP.md`.
- ✅ **v1.19 — JOB/RATE** (tag `v1.19`, Phases 143–146, 146.1, 146.2, closed 2026-08-20, v0.68.1.0). Archive: `milestones/v1.19-ROADMAP.md`.
- ✅ **v1.20 — Backlog Burndown** (tag `v1.20`, Phases 158–191, closed 2026-11-06, v0.133.23.2, audit `tech_debt`). Archive: `milestones/v1.20-ROADMAP.md`.
- ✅ **v1.21 — UX: trustworthy, navigable, lean** (Phases 192–206, closed 2026-11-13, v0.133.39.0, audit `tech_debt`). Archive: `milestones/v1.21-ROADMAP.md`.
- ✅ **v1.18 — MT5-VERIFY & founder confirmations** (Phases 155, 155.1, 207–220, closed 2026-11-23, v0.133.61.2, audit `passed`). Archive: `milestones/v1.18-ROADMAP.md`.
- ✅ **v1.22 — TRUTH: data you can trust** (Phases 222, 223, 225, 226, 227, 229, 231–241, 250–253, closed 2026-12-01, audit `tech_debt`). Archive: `milestones/v1.22-ROADMAP.md`.
- ✅ **v1.23 — HARDEN: security, alerting, tooling** (Phases 221, 224, 230, 242–249, 254–266, closed 2026-12-07, audit `tech_debt`). Archive: `milestones/v1.23-ROADMAP.md`.
- ✅ **v1.24 — TIGHTEN: carried debt, venue robustness, ops and upkeep** (Phases 267–270, 272–275, 277–285, 285.1, closed 2026-12-19, audit `tech_debt`; 155.2, 157, 228, 271, 276 and 286 carried into v1.25). Archive: `milestones/v1.24-ROADMAP.md`.


## Current position

📋 **No milestone is current; v1.25 is next (`/gsd-new-milestone`).** v1.24 TIGHTEN closed on 2026-12-19 (audit `tech_debt`, 44/44 requirements, 18/18 phases; archive `milestones/v1.24-*`). Six phases are carried, unchanged, into v1.25: 155.2, 157, 228, 271, 276 and 286. See `## 📋 Next milestone` below.

⛔ **Do not advertise MT5 until Phase 155.2 passes.** Carried from v1.17 and v1.18 and unchanged by the close. No surface, copy or badge advertises MT5 or calls it verified before 155.2 passes (`milestones/v1.18-REQUIREMENTS.md` Out of Scope).

⚠️ **Public repo:** account labels only (MM2, MM3, FX-AI_V). No login, server name, amount, account number or PROD id in tracked text. Raw captures stay in the untracked capture directory.

⭐ **v1.18 MT5-VERIFY & founder confirmations — CLOSED 2026-11-23** (audit `passed`, 5/5 requirements, 16/16 phases), **v1.21 UX — CLOSED 2026-11-13** and **v1.20 Backlog Burndown — CLOSED 2026-11-06.** Their position notes are in [`milestones/v1.18-ROADMAP.md`](milestones/v1.18-ROADMAP.md) as lineage.

## 📋 Next milestone (v1.25, not yet started) — Phases 155.2, 157, 228, 271, 276, 286

⭐ **Carried out of v1.24 TIGHTEN on 2026-12-19 by founder ruling, relayed by the coordinator: v1.24 closes now, and these six phases are carried, unchanged, into the next milestone v1.25.** Name, goal and requirements are set when v1.25 starts (`/gsd-new-milestone`); until then these phases keep their numbers, directories, plans, verification files, sections and Progress rows unchanged. They are carried, not done and not failed. Requirements carried (14): MT5-07..10, MT5-15, MT5-GOAL-01 (155.2), FCONF-01..04 (157), CONN-02, CONN-04 (228), VROB-05 (271) and VDATA-03 (276); 286 was booked without requirement ids. Their text, with the binding founder decisions V-1..V-4 and D-A..D-E and the Out of Scope table, is in [`milestones/v1.24-REQUIREMENTS.md`](milestones/v1.24-REQUIREMENTS.md) under "Carried to the next milestone". The pending founder work stays scheduled: the founder session of Monday 2026-12-21, the OKX BTC transfer for 271, and for 286 the next daily recompute, its PROD re-measure and a signed-in factsheet look (Railway was paid on 2026-12-19 and the analytics service serves v0.133.161.3). 157's FCONF-04 rotation still waits for 155.2's last live read.

### Phases (next milestone)

- [ ] **Phase 155.2: LIVEPARITY — on a trading day, our MT5 numbers match the terminal's and the broker's within 1%** - The founder's scripted session on MM2, MM3 and FX-AI_V, Gate A and Gate B per account, every surface the same, every gap fixed at its root or ruled on; after 155, session after the 155.1 deploy
- [ ] **Phase 157: FOUNDER-CONFIRM — the observations only the founder can make are made** - Wizard resume, the amber recomputing block and the four 153.7 copy members seen in a real wizard; the spike password rotated after the live reads and gate 1 re-checked; same sitting as the 155.2 session
- [ ] **Phase 228: KEYANSWERS — a reconnect with a changed password and an orphaned key each get an answer that names the key** - Sibling of 225 on seam S4, right after it: the rotated MT5 password reconnect and the KEY_ORPHANED copy for allocators
- [ ] **Phase 271: BALCHG — the OKX archive transfer amount unit is measured against a real transfer bill** - `ARCHIVE_BALCHG_IS_CCY_AMOUNT` checked on a live bill; kept apart because it waits for a transfer inside the 93-day reach
- [ ] **Phase 276: MT5SERVERLEARN — an MT5 broker server is learned on its first successful validation** - Builds on the 164.6.6.3.6 branch; the founder-run headless-resolution gate passes first
- [ ] **Phase 286: WRITERS — the analytics service writes trade metrics and exposure series again** - The writer restoration booked by the 283 founder ruling of 2026-12-09, so the revived factsheet panels carry live figures

### Phase 155.2: LIVEPARITY — on a trading day, our MT5 numbers match the terminal's and the broker's within 1%

**Goal:** On one trading day, with the founder at the terminal, the numbers Quantalyze renders for MM2, MM3 and FX-AI_V are compared with the terminal's and the broker's own figures, and every difference is fixed at its root or ruled on by the founder, until the parity verdict passes on every surface. This is the only phase gate 2 blocks, and the phase whose pass lifts the advertising ban. Research Phase C.
**Requirements**: MT5-07, MT5-08, MT5-09, MT5-10, MT5-15, MT5-GOAL-01
**Depends on:** Phase 155 (dress rehearsal green). The founder session inside this phase also waits on 155.1's reading deployed with a weekday PROD reading row per key; that is a deploy condition, not a completion dependency (see 155.1)
**Plans:** 13/17 plans complete
**UI hint**: no

D-E amended 2026-11-22 (founder): the weekend edge is the Fri 2026-11-20 frozen close, read 2026-11-22 for all three accounts; for that edge only, the Gate B window runs past the 11-19 run day (see `milestones/v1.18-REQUIREMENTS.md` D-E; `REQUIREMENTS.md` was removed at the v1.18 close). ⛔ CORRECTED 2026-11-23: `REQUIREMENTS.md` exists again for v1.22 TRUTH; it carries D-A..D-E again, D-E's 2026-11-22 amendment included, beside the archived copy in `milestones/v1.18-REQUIREMENTS.md`.

**Freeze window (v1.22, roadmap 2026-11-23):** a change that moves MT5 numbers for MM2, MM3 or FX-AI_V merges before plan 12's recapture or after plan 14, never in between, because a merge in between voids plan 13's `computed_at` binding. It binds 225, 229, 234 and 236, and binds 230 and 233 if their fix moves these numbers. The research schedules plan 12's recapture after 225 and 229 deploy, so that their fixes (MM3 no longer publishing MM2's numbers, the `nav_twr.py` gaps) are inside the verdict. Plan 11 waits on the founder's broker statements.

⭐ **Run day 2026-12-01, monthly statements only (founder ruling 2026-11-23; also in `155.2-CONTEXT.md` and `155.2-RULINGS.md`).** Founder (2026-11-23): "I would suggest, we do 155.2 on 1st of december with the new monthly statments only". Gate B's statement oracle is the November 2026 monthly statement per account; plan 12's recapture runs on or after 2026-12-01; plans 11 to 14 are re-planned from the actual statements. The freeze window opens only at plan 12's recapture, so until then number-moving phases (225, 229 and the others it binds) merge freely.

⭐ **Moved to v1.23 HARDEN, 2026-11-25 (founder ruling in chat; recorded here, in both milestone sections, in `155.2-CONTEXT.md` and in `REQUIREMENTS.md`, per the deviation policy).** Founder (2026-11-25): "We will Move 157 and 155.2 into the next milestone". This section moved from v1.22's section with its content unchanged. The freeze window above still binds the v1.22 phases it names until plan 12's recapture actually runs; its "(v1.22, roadmap 2026-11-23)" label records where it was set.

Carried context, not requirements: timeout findings #8 and #10 are tuned only from percentile data across several nightlies, with fresh and cached logins split, and are booked separately if the data is not in by the milestone close (`milestones/v1.18-REQUIREMENTS.md` Future). The product call on MT5 as a composite member stays out of scope.

**Success Criteria** (what must be TRUE):
1. The founder's trading-day session on the live funded accounts MM2, MM3 and FX-AI_V is recorded: real trade mode and the trading day per account, an All-History Report per account, the Summary block at an instant T, the statement figures (D-C), and the terminal-displayed time of 155.1's preselected near-midnight deal (MT5-06's last leg). A demo, the v1.15 soak account or a weekend-only run is refused as the run; the weekend reading (D-E) enters only as a Gate B edge. (MT5-08)
2. For each account the harness reports Gate A (days before `S`, closed-trade balance basis, against the All-History export; D-A) and Gate B (days from `S`, open P&L included, against the statements and the weekend reading) within `MT5_PARITY_TOLERANCE`, as a return gap in points (D-B) checked separately for cumulative return, start level and end level, over windows that end before the run day. The instant-T reading is checked on D+1 after a re-anchoring sync. (MT5-07)
3. Every surface that renders strategy performance, on the list fixed in 155 (the portfolio PDF and `scenario-blend-panels.ts` dropped, cited by symbol), shows the same numbers for these accounts in the founder's signed-in browser, bound to `computed_at`. This closes the data-layer matrix 155 measured. (MT5-09)
4. Every discrepancy, from 155's pre-verification or the live run, is fixed at its root wherever it lives, shared backbone money-math included and never scoped to `exchange === 'mt5'`, and the comparison is re-run. A difference passes only within tolerance, consistently withheld on every surface, or in a named bucket with a recorded founder ruling; an empty `unexplained` list alone is not the exit. Every data-quality flag these accounts carry is eliminated or understood and accepted in writing. (MT5-10, MT5-15)
5. The founder confirms live that an MT5 strategy he uploaded ingests, projects in a scenario and has a viewable factsheet. (MT5-GOAL-01)
6. PROOF-01: every gate the remaining plans add or change, and every fix they land, goes RED on pre-fix code or a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. The Gate A and Gate B verdict proofs recorded in v1.18's Phase 155 are cited, and re-run only if the harness code under them moved.

Plans:
- [x] 155.2-01-PLAN.md — The Report parser reads the real MT5 build 5830 All-History Report (`td` headers, hidden `Cost` column)
- [x] 155.2-02-PLAN.md — `_native_unit_present` no longer makes every real USD account's Gate A unmeasurable
- [x] 155.2-03-PLAN.md — Gate A judged on the three real accounts from a sealed PROD capture
- [x] 155.2-04-PLAN.md — Root-cause the cross_store findings F-155-01..03 (group G1)
- [x] 155.2-05-PLAN.md — Group G2 fixed at its root in shared money-math: the per-key builder stamps each key's asset class
- [x] 155.2-06-PLAN.md — G2 wired into the scenario composer and the scenario compare panel
- [x] 155.2-07-PLAN.md — G2 finished in the server live baseline (`liveBaselineMetricsFromPerKeyDailies`)
- [x] 155.2-08-PLAN.md — Root-cause the G3 convention gaps and the G4 freshness window; founder ruling questions
- [x] 155.2-09-PLAN.md — `csv_source` classified from the code that writes it (MT5-15 machine side)
- [x] 155.2-10-PLAN.md — Full-verdict preparation: run day and instant-T settled by the founder
- [ ] 155.2-11-PLAN.md — Founder-only Gate B readings: weekend reading and broker statements (waits on the statements)
- [ ] 155.2-12-PLAN.md — Re-run after the fixes are live and produce the full parity verdict
- [ ] 155.2-13-PLAN.md — Criterion 3: every surface in the founder's signed-in browser
- [ ] 155.2-14-PLAN.md — Founder-only exits: written rulings and the live MT5-GOAL-01 confirmation
- [x] 155.2-15-PLAN.md — Gap closure G3-1 (a): the stored-curve reader includes the first-day return (TS and Python twin)
- [x] 155.2-16-PLAN.md — Gap closure G4-1 (b): a key-mode derive enqueues the analytics recompute of its linked strategy
- [x] 155.2-17-PLAN.md — Gap closure G5-1..G5-3: `oracle_account_mismatch`, the census counts the share link, Sharpe at the stored precision

### Phase 157: FOUNDER-CONFIRM — the observations only the founder can make are made

**Goal:** The observations only the founder can make about shipped wizard behaviour are made in the same sitting as the 155.2 session, and the spike investor password is rotated once no live read needs it, with gate 1 shown intact afterwards.
**Requirements**: FCONF-01, FCONF-02, FCONF-03, FCONF-04
**Depends on:** the 155.2 founder session (the same sitting, not 155.2's completion); FCONF-04's rotation comes after that session's last live read
**Plans:** 1/3 plans complete
**UI hint**: no (it observes shipped UI; a failed observation is a finding, not a new design)

⭐ **Moved to v1.23 HARDEN, 2026-11-25 (founder ruling in chat; recorded here, in both milestone sections, in `157-CONTEXT.md` and in `REQUIREMENTS.md`, per the deviation policy).** Founder (2026-11-25): "We will Move 157 and 155.2 into the next milestone". This section moved from v1.22's section with its content unchanged. The ruling names only the milestone. Nothing else was ruled on, and the earlier records stand.

**Success Criteria** (what must be TRUE):
1. With a live draft, the founder clicks `+ Strategy`, sees the resume banner, and Resume lands on the draft's step; the 2026-08-04 wizard restart does not recur. (FCONF-01)
2. The founder sees the amber `wizard-sync-recomputing` block render as specified: its heading, no red envelope, no metric numbers. (FCONF-02)
3. The founder sees the four 153.7 copy members render in a real wizard, and no Retry control appears on `SEAM_INTERNAL_FAULT`. (FCONF-03)
4. `MT5_SPIKE_INVESTOR_PASSWORD` is rotated after the last live read that needs it, and gate 1 is re-checked afterwards: all three keys sync `complete` on a sync that ran after the rotation. (FCONF-04)
5. PROOF-01: every gate this phase relies on (plan 01's fail-closed staging router among them) has a recorded neuter, RED on its named arm, byte restore and GREEN before the founder sitting. A founder observation is recorded verbatim with its date, and is not itself a gate.

Plans:
- [x] 157-01-PLAN.md — the staging kit (fail-closed fetch router with a visible marker), its smoke test and the founder script
- [ ] 157-02-PLAN.md — the founder makes the FCONF-01..03 observations under staged responses (founder checkpoint)
- [ ] 157-03-PLAN.md — the MM2 investor password rotation after 155.2's last live read, then the gate-1 re-read on the next scheduled derive (founder checkpoint)

### Phase 228: KEYANSWERS — a reconnect with a changed password and an orphaned key each get an answer that names the key

**Goal:** A reconnect with a rotated or mistyped MT5 password and an orphaned key each get an answer that names the key and matches what was stored; these are the two remaining answers of `create-with-key/route.ts`.
- **Rotated or mistyped password.** Reconnecting an MT5 account with a rotated or mistyped password gets a named answer that matches what was stored. Today `resolveByVenueIdentity` short-circuits on `venue_account_id` before `validateKey`, so the reconnect reports success and stores nothing. Validating and storing the new password, or refusing by name, is a founder ruling at plan time.
- **Orphaned key.** The `KEY_ORPHANED` copy tells an allocator-role owner which key to Disconnect; `keyOrphanedResponse()` takes no parameters today. The archived-composite case is out (F-2).

This phase is 225's sibling on seam S4, ordered right after it. 225 kept the identity members that must ship with its refusal; nine requirements would not fit one phase's criteria (see 225).
**Requirements**: CONN-02, CONN-04
**Depends on:** Phase 225 merged. The same file and seam are involved: `resolveByVenueIdentity` and `keyOrphanedResponse`. Founder ruling at plan time on CONN-02.
**Founder ruling (2026-11-26, CONN-02):** "Validate and update in place". On the MT5 same-account arms, a reconnect with a new password is validated, and on success the stored key's secret is rotated through the rotate-secret seam and the answer names the key. The founder accepted the trade-off: the up-to-120 s validation returns on those arms, which reverses 212-03 SC5 for MT5, and a connect request now changes an existing key. Recorded in `228-CONTEXT.md`.

⭐ **Moved to v1.23 HARDEN, 2026-11-27 (founder ruling in chat; recorded here, in both milestone sections, in `228-CONTEXT.md` and in `REQUIREMENTS.md`, per the deviation policy).** Founder (2026-11-27): "let's then move 228 & 230 to the next milestone and after 252 close the current one and start the next one". This section moved from v1.22's section with its content unchanged, apart from the plan ticks and the plan count, which still read as unstarted although 228 shipped as v0.133.98.0 (#1377) with four plan SUMMARYs. Verification stays `human_needed`: the founder reconnects a live MT5 key with a changed investor password (`228-VERIFICATION.md`).

**Success Criteria** (what must be TRUE):
1. Reconnecting an MT5 account with a rotated password gets a named answer, and what the answer says matches what `api_keys` holds afterwards. A mistyped password is never reported as success. (CONN-02)
2. An allocator-role owner who hits `KEY_ORPHANED` is told, by name, which key to Disconnect; a test drives the allocator and manager roles. (CONN-04)
3. PROOF-01: each test goes RED on a neutered copy of the route arm it guards, with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY.
**Plans:** 4/4 plans complete
**UI hint**: yes

Plans:
**Wave 1**
- [x] 228-01-PLAN.md — The rotate seam reports `secret_changed` (probe-then-compare, UTF-8 constant-time), and its seam call (`rotateKeySecret`) and owner-scoped persist (`persistRotatedMt5Secret`) are shared, with rotate-secret byte-identical (CONN-02)
- [x] 228-02-PLAN.md — The connect step renders the password outcome notice from `key_secret`, the F6 fallback strip stops claiming the credentials are connected, and KEY_ORPHANED's Disconnect bullet names the key (CONN-02, CONN-04)
- [x] 228-04-PLAN.md — The seam-budget census declares the create-with-key `mt5-rotate` branch and pins that it fits the browser deadline (CONN-02)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 228-03-PLAN.md — An MT5 reconnect whose fence picks the caller's own working holder on the exact server is validated and rotated in place and named; failures write nothing; KEY_ORPHANED is the same named answer for every role (CONN-02, CONN-04)

### Phase 271: BALCHG — the OKX archive transfer amount unit is measured against a real transfer bill

**Goal:** `ARCHIVE_BALCHG_IS_CCY_AMOUNT = True` (264, `analytics-service/services/okx_transfer_flows.py`) stops being an assumption: it is measured against a live OKX bills-archive transfer bill, and corrected at its root if it is false. It is a phase of its own because a recorded "no transfer in reach yet" reading keeps it open, and that wait must not hold the other OKX work. This is v1.23 audit tech debt with no `TODOS.md` entry.
**Requirements**: VROB-05
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. A funding-to-trading transfer bill inside the 93-day bills reach is read through a read-only path, and the verdict on `ARCHIVE_BALCHG_IS_CCY_AMOUNT` is recorded with its date. A recorded "no transfer in reach yet" reading keeps the requirement open; it does not close it. (VROB-05)
2. If the assumption is false, the transfer amounts are corrected at their root, with a test that fails first on today's code. (VROB-05)
3. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 0 plans

Plans:
- [ ] TBD — plans not listed yet

### Phase 276: MT5SERVERLEARN — an MT5 broker server is learned on its first successful validation

**Goal:** An MT5 broker server is learned on its first successful validation, instead of being hand-listed in `MT5_KNOWN_SERVERS`. The work builds on branch `feat/164.6.6.3.6-mt5serverlearn` (CONTEXT, RESEARCH, plan 01 and gate protocol S0-S9). Its criterion-1 gate, a founder-run headless-resolution measurement on the founder's MT5 accounts, passes first, so the phase stands alone. It learns the server name only; a per-server clock stays in Future Requirements.
**Requirements**: VDATA-03
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. The founder-run headless-resolution measurement on the founder's MT5 accounts, the branch's criterion-1 gate, passes and is recorded before any other work in the phase lands. (VDATA-03)
2. A validation that succeeds against a broker server missing from `MT5_KNOWN_SERVERS` records that server, and a later validation against it needs no hand-edited list. (VDATA-03)
3. The work follows the branch's CONTEXT, RESEARCH, plan 01 and gate protocol S0-S9, and each gate's result is recorded. (VDATA-03)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 1 plan

Plans:
- [ ] 276-01-PLAN.md — The criterion-1 gate: the founder runs the headless-resolution measurement S0-S9 on the VALIDATION terminal and the verdict is recorded; the build for criteria 2-4 is re-planned from that verdict (D-14) (VDATA-03)

### Phase 286: WRITERS — the analytics service writes trade metrics and exposure series again

**Goal:** The analytics service writes `strategy_analytics.trade_metrics` and the `exposure_series` and `turnover_series` kinds of `strategy_analytics_series` again on every successful compute, so the factsheet's revived Trades & positions and Exposure & benchmark greeks panels carry live figures instead of their reason lines. Booked by the founder ruling of 2026-12-09 on the 283 scope ("Ship panels + book writers"). Measured on PROD that day: 0 of 42 analytics rows carried `trade_metrics`, and only 3 stale exposure and turnover series (2026-05-27 to 2026-06-01) existed; the legacy runner that wrote them was deleted in the 106 Stage B cutover and `compute_exposure_metrics` has no production caller.
**Requirements**: TBD
**Depends on:** Phase 283, Phase 285.1
**Plans:** 4/4 plans complete

Plans:
**Wave 1**
- [x] 286-01-PLAN.md — Tracer and success path: the writer in `run_csv_strategy_analytics` stores trade, volume and exposure metrics and both panel series before the scalar flip; turnover on a base-quantity grid over peak gross exposure; allowlisted trade metrics
- [x] 286-02-PLAN.md — Turnover copy names peak gross exposure (founder Q1); the account-balance approximation plumbing removed end to end

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 286-03-PLAN.md — Eligibility and units: fail-closed unshared-key probe, native-unit and unit-switch nulling with `trade_pnl_unit_unverified`, no dollars in public columns

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 286-04-PLAN.md — Store nothing on writer failure (founder Q2), delete failures propagate, scale arm, phase gate and known limits

### Progress (next milestone)

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 155.2. LIVEPARITY | 13/17 | In progress; verification human_needed since 2026-12-14 (founder ruling "Yes, human_needed (Recommended)"): G5-1..G5-3 closed on main, and the verdict waits on the founder items, plans 11, 12, 13 and 14. Plan 13 may be driven by an agent in the founder's already-signed-in Chrome, never typing credentials (founder ruling 2026-12-14, "Agents may drive it") | - |
| 157. FOUNDER-CONFIRM | 1/3 | In progress | - |
| 228. KEYANSWERS | 4/4 | Shipped v0.133.98.0 (#1377); verification human_needed (a live MT5 reconnect with a changed investor password, `228-VERIFICATION.md`); moved from v1.22 2026-11-27 | - |
| 271. BALCHG | 0/? | Not started | - |
| 276. MT5SERVERLEARN | 0/1 | Planned; the criterion-1 gate waits on the founder | - |
| 286. WRITERS | 4/4 | Shipped v0.133.161.0 (#1536); the analytics service serves v0.133.161.3 since 2026-12-19 (Railway paid that day); verification human_needed until the next daily recompute is re-measured on PROD and the founder looks at a signed-in factsheet | - |

---

_Shipped milestone details: `.planning/MILESTONES.md` + `.planning/milestones/`._
