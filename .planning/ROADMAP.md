# Roadmap: Quantalyze

## Milestones

- ✅ **v1.21 UX — trustworthy, navigable, lean** — Phases 192–206 (shipped 2026-11-13)
- ✅ **v1.20 Backlog Burndown** — Phases 158–191 (shipped 2026-11-06)
- ✅ **v1.19 JOB/RATE** — Phases 143–146, 146.1, 146.2 (shipped 2026-08-20)
- ✅ **v1.18 MT5-VERIFY & founder confirmations** — Phases 155, 155.1, 207–220 (shipped 2026-11-23; 155.2's remaining work, 157 and 221–225 moved to v1.22 2026-11-23, then 221 and 224 to v1.23 by F-10, and 155.2 and 157 to v1.23 2026-11-25)
- ✅ **v1.22 TRUTH — data you can trust** — Phases 222, 223, 225, 226, 227, 229, 231–241, 250–253 (shipped 2026-12-01; 228 and 230 moved to v1.23 2026-11-27)
- ✅ **v1.23 HARDEN — security, alerting, tooling** — Phases 221, 224, 230, 242–249, 254–266 (shipped 2026-12-07; 155.2, 157 and 228 moved to v1.24 by founder ruling 2026-12-06)
- 🚧 **v1.24 TIGHTEN — carried debt, venue robustness, ops and upkeep** — Phases 155.2, 157, 228 (carried from v1.23) and 267 onward (current since 2026-12-07)
- ✅ **v1.17 MT5 — ingested, wizardable, surfaced** — Phases 147–154, 156 (shipped 2026-08-14)
- ✅ **v1.16 Production Resilience & Reliability** — Phases 140–142 (shipped 2026-08-14)
- Earlier milestones: see "Shipped Milestones" below.

## Phases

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


## Current position

🚧 **v1.24 TIGHTEN — carried debt, venue robustness, ops and upkeep — CURRENT since 2026-12-07.** v1.23 HARDEN closed on 2026-12-07 (audit `tech_debt`, 39/39 requirements, 24/24 phases; archive `milestones/v1.23-*`). v1.24 takes the founder-approved scope of 2026-12-06 and carries 155.2, 157 and 228. See the v1.24 section and its Progress table below.

⛔ **Do not advertise MT5 until Phase 155.2 passes.** Carried from v1.17 and v1.18 and unchanged by the close. No surface, copy or badge advertises MT5 or calls it verified before 155.2 passes (`milestones/v1.18-REQUIREMENTS.md` Out of Scope).

⚠️ **Public repo:** account labels only (MM2, MM3, FX-AI_V). No login, server name, amount, account number or PROD id in tracked text. Raw captures stay in the untracked capture directory.

⭐ **v1.18 MT5-VERIFY & founder confirmations — CLOSED 2026-11-23** (audit `passed`, 5/5 requirements, 16/16 phases), **v1.21 UX — CLOSED 2026-11-13** and **v1.20 Backlog Burndown — CLOSED 2026-11-06.** Their position notes are in [`milestones/v1.18-ROADMAP.md`](milestones/v1.18-ROADMAP.md) as lineage.

## 🚧 Current Milestone: v1.24 TIGHTEN — carried debt, venue robustness, ops and upkeep

Started 2026-12-07 at the v1.23 close. Scope: the founder-approved list of 2026-12-06 (carried TODOS items, OKX and MT5 robustness, ops and alerting, missing venue data, product and upkeep), recorded in `REQUIREMENTS.md`. Founder exclusions: FOUNDER OPS (RESEND_API_KEY, Zavara, sFOX/Nautilus) and the `[263-COMPOSITE-*]` entries, which stay in TODOS.

⭐ **155.2 LIVEPARITY, 157 FOUNDER-CONFIRM and 228 KEYANSWERS moved here from v1.23, 2026-12-06 (founder ruling, relayed by the coordinator: "Close v1.23 after 264 (Recommended)", plus "my blockers should be moved to the next milestone").** Their sections and Progress rows below are unchanged. All three wait only on founder actions. Their 12 requirements (MT5-07..10, MT5-15, MT5-GOAL-01, FCONF-01..04, CONN-02, CONN-04) are mapped to v1.24 in `REQUIREMENTS.md`.

⭐ **Phases 267–285, roadmapped 2026-12-07.** The 45 new requirements map to 19 phases, split by topic so that each ships as one PR. No new phase depends on another, so they can run in parallel. A founder wait or an event wait (a transfer bill in reach, the founder's sign-off, a founder-run measurement, a founder-approved worker run) sits in its own phase so that it holds no agent work. Rules for every v1.24 phase, from `REQUIREMENTS.md`: PROOF-01 is one of its success criteria (V-2); a migration follows the TEST-first lane, with every review before the merge and an applied migration only corrected forward (V-3); and its ship deletes the `TODOS.md` entries it closed, in the same PR, and names them in its CHANGELOG entry (V-4). Open founder rulings stay on their requirements, marked **(founder ruling at plan time)**; this roadmap answers none of them.

### Phases (TIGHTEN)

- [ ] **Phase 155.2: LIVEPARITY — on a trading day, our MT5 numbers match the terminal's and the broker's within 1%** - The founder's scripted session on MM2, MM3 and FX-AI_V, Gate A and Gate B per account, every surface the same, every gap fixed at its root or ruled on; after 155, session after the 155.1 deploy
- [ ] **Phase 157: FOUNDER-CONFIRM — the observations only the founder can make are made** - Wizard resume, the amber recomputing block and the four 153.7 copy members seen in a real wizard; the spike password rotated after the live reads and gate 1 re-checked; same sitting as the 155.2 session
- [ ] **Phase 228: KEYANSWERS — a reconnect with a changed password and an orphaned key each get an answer that names the key** - Sibling of 225 on seam S4, right after it: the rotated MT5 password reconnect and the KEY_ORPHANED copy for allocators
- [x] **Phase 267: PROVENANCE — every strategy_analytics row carries a true provenance and completeness stamp** - The DEF-142.2-15 (a)-(c) stamp fixes in `analytics_runner.py` and `broker_dailies.py`, then the NULL `series_completeness` rows re-produced through their own producers
- [x] **Phase 268: ALLOCBOOK — an allocator's book is composed from honest inputs, and its stored history never shows a double count as measured** - Stitched and departed keys in the equity compose, the OKX double count in `allocator_holdings` history, and the pre-D10 holdings fallback removed (completed 2026-12-09)
- [x] **Phase 269: RECOMPUTE — a recompute that fails halfway or races a classification fill leaves the figures whole** - A hop-2 failure restores hop 1's writes; a CSV `asset_class` fill mid-recompute reaches the figures instead of a 409 (completed 2026-12-10)
- [x] **Phase 270: SWITCHEDKEYS — the switched OKX keys finish their derive on time, and their BTC-unit stretch is explained** - The late BTC close against the `switch_anchor_unpriced` retry budget, and the 12-01..12-04 stretch on keys A and B attributed day by day (completed 2026-12-09)
- [ ] **Phase 271: BALCHG — the OKX archive transfer amount unit is measured against a real transfer bill** - `ARCHIVE_BALCHG_IS_CCY_AMOUNT` checked on a live bill; kept apart because it waits for a transfer inside the 93-day reach
- [x] **Phase 272: OKXARCHIVE — OKX fills reads reach as far back as the account needs and stop when OKX says stop** - More than four archive quarters, the `link_expired` cooldown, the measured `begin` floor, and the `_okx_archive_floor_day` docstring (completed 2026-12-10)
- [x] **Phase 273: SYNCFAULTS — a lost seed-hold mark or a moved MT5 terminal never makes the next run skip data** - The seed-hold double fault (founder ruling on the mechanism) and the cross-process MT5 registry handover (completed 2026-12-14)
- [x] **Phase 274: BINANCEINCOME — Binance futures realized P&L, funding and marks reach the derive through methods ccxt really has** - Follows the 187 spec; changes published Binance numbers
- [x] **Phase 275: OPTIONREPLAY — a Deribit options book that cannot be replayed gets replayed values or a named refusal** - Follows the 189 spec; a read-only worker count first, and each worker run approved by the founder (completed 2026-12-14)
- [ ] **Phase 276: MT5SERVERLEARN — an MT5 broker server is learned on its first successful validation** - Builds on the 164.6.6.3.6 branch; the founder-run headless-resolution gate passes first
- [x] **Phase 277: PAGINATE — no read of a growing table silently stops at PostgREST's 1000-row cap** - The census itemised at HEAD, each site counted, paginated or explicitly limited, and a gate on new sites (completed 2026-12-09)
- [x] **Phase 278: MIGRATIONLINT — migration linters refuse role switches and stop leaning on TODOS.md** - The role-switch rule in the sql-gate-lint family, and the data-dependence ledger test pinned on its own invariant (completed 2026-12-09)
- [x] **Phase 279: REDUMP — main stays green between a migration's merge and its baseline re-dump** - The six content-drift reds attributed and the window closed; the DML-only and push-landed `composeAndPush` arms (completed 2026-12-10)
- [x] **Phase 280: PROBER — the prod-prober runs as often as it says, flags partial match runs, and copies no remote text into public issues** - Delivered cadence measured, `cron-obs` defect lines scrubbed, `partial` with `failed > 0` raised (completed 2026-12-19)
- [x] **Phase 281: SEAMS — the key-processing seam logs no credential, and the retry registry claims only the writes it makes** - The `process-key-client.ts` transport catch and the `seam-retry-registry.ts` teaser prose (completed 2026-12-07)
- [x] **Phase 282: ALLOCSURFACES — the allocator workspace says what is true, lays out cleanly at narrow widths, and its Add a Strategy entry does what the founder rules** - Blank-slate Scenario and Holdings empty states, the commit bars at 390, 500 and 735 px, row pluralisation, and the sidebar entry (completed 2026-12-14)
- [x] **Phase 283: FACTSHEETPANELS — the factsheet's Advanced disclosure carries the trades and greeks panels, and a missing BTC day is never one day's return** - The two panels dropped with the v2 route, and the BTC benchmark gap bridge (completed 2026-12-10)
- [x] **Phase 284: SIGNOFF — the founder confirms or changes each accepted risk and default decision booked at the 200 verification** - Founder-only: T-200-06/09/10/13 and D-01..D-15, D-R1, D-06 first; every change booked or made (completed 2026-12-14)
- [x] **Phase 285: UPKEEP — the held lint and rate-limit upgrades ship or stay held with a measured reason, and security.txt is renewed** - `eslint-config-next` 16.4.2+ with every flagged site fixed, `@upstash/ratelimit` read against the real service, and a fresh `Expires` (completed 2026-12-09)
- [x] **Phase 285.1: ANONGRANTS — anonymous viewers can no longer read dollar-valued analytics columns or the exposure arm of the lazy-metrics function** - Revoke the anon column grants and the anon exposure arm (194 D-22 class) before 286 WRITERS restores the writers (completed 2026-12-14)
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

### Phase 267: PROVENANCE — every strategy_analytics row carries a true provenance and completeness stamp

**Goal:** A strategy's `strategy_analytics` row says truthfully where its series came from and how complete it is. A deleted key never turns a broker-derived series into `user_supplied`, a composite is recognised by its structure rather than by a marker that can be cleared, and an account whose NAV history starts late or ends early is not called gapped. The rows whose `series_completeness` is NULL are then re-produced through their own producers, never through a backfill `UPDATE`. The re-production runs after the three stamp fixes are live, so the re-produced rows carry the corrected stamps. The fixes close `DEF-142.2-15` (a), (b) and (c); (e) and (f) are out of scope. DEBT-07 touches composite rows only to keep their provenance stamp honest, and builds no composite feature.
**Requirements**: DEBT-02, DEBT-05, DEBT-06, DEBT-07
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. A recompute after an API key is deleted (`api_key_id` set NULL by `ON DELETE SET NULL`) never stamps `user_supplied` on a broker-derived series, because `_stamp_user_supplied` in `analytics_runner.py` uses a structural check, not a null test. A test with a deleted key fails first on today's code. (DEBT-05)
2. A recompute of a row whose `existing_flags` `'composite'` marker was cleared does not stamp `user_supplied`, because the composite exclusion in `_stamp_user_supplied`'s caller rests on structural identity. A test fails first on today's code. (DEBT-07)
3. `nav_gap_days` in `broker_dailies.py` counts interior holes only. An account whose NAV history starts later, or ends earlier, than the requested span is not stamped `sampled_gapped` for that leading or trailing gap, and a test with a late-starting account fails first. (DEBT-06) ⛔ **CORRECTED 2026-12-10 (Phase 267 discuss, founder ruling the same day): "fails first on today's code" cannot be met, because the premise does not hold at HEAD.** `combine_sfox_balance_history` builds `span_idx` from the observed sFOX NAV days, its input never carries NaN, and out-of-span flow days are dropped before the count, so a leading or trailing gap is already not counted (measured, and identical at `8b327594f`, the commit the finding cited). The founder ruled: no production change; a pinning test (late-start and early-end stay `ledger_complete`, an interior hole stays `sampled_gapped`) proven by PROOF-01 RED on a neutered copy, restored from a byte backup and GREEN; `DEF-142.2-15` (b) closed as already satisfied. The original wording is kept as lineage.
4. A read-only PROD count, marker query first, shows zero `strategy_analytics` rows whose `series_completeness` is NULL, or names each remaining row and why its producer cannot run. Each row was re-produced by its own producer (`derive_broker_dailies` for a keyed strategy, `compute_analytics_from_csv` for a keyless CSV one), and no backfill `UPDATE` was written. 19 of 45 was the 2026-11-14 reading and is re-measured. Whether a composite row is re-stitched is a founder ruling at plan time. (DEBT-02)
5. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 4/4 plans complete

Plans:
**Wave 1**
- [x] 267-01-PLAN.md — `user_supplied` is stamped only on the positive CSV-upload identity (`source = 'csv'`, keyless, zero `strategy_keys` members read at run time); a deleted key or a cleared composite marker stamps nothing; a failed membership read is loud and stamps nothing (DEBT-05, DEBT-07)
- [x] 267-02-PLAN.md — per the founder's DEBT-06 ruling (2026-12-10), late-start and early-end sFOX accounts are pinned `ledger_complete` beside an interior-hole arm, proven on a neutered copy, with no production change (DEBT-06)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 267-03-PLAN.md — the closed `DEF-142.2-15` sub-bullets (a), (b) and (c) leave `TODOS.md` in the ship PR, and the merged phase passes its whole gate (DEBT-05, DEBT-06, DEBT-07)

**Wave 3** *(runs after the phase ships and the Railway analytics deploy of the merge is live)*
- [x] 267-04-PLAN.md — the close-time PROD read, marker first, names every NULL `series_completeness` row by query with its reason; any runnable row is re-produced only through `enqueue_compute_job` at a blocking checkpoint; `DEF-142.2-09` leaves `TODOS.md` on its own PR (DEBT-02)

### Phase 268: ALLOCBOOK — an allocator's book is composed from honest inputs, and its stored history never shows a double count as measured

**Goal:** The allocator equity job treats departed and stitch-source keys exactly like counted keys, and tells a stitched account's empty writer basis apart from an absent one. The stored `allocator_holdings` history that still counts OKX open profit twice, and the scenario-commit audit sizes built on it, are corrected or withheld. The holdings writer drops its pre-D10 fallback once PROD shows the five-column index. Which DEBT-01 path to take is a founder ruling at plan time; the entry's own trigger is a founder request. Any migration follows V-3. ⭐ **Founder ruling 2026-12-07 (DEBT-01): "Withhold (Recommended)".** Every stored row is kept, with no PROD write. Readers leave the pre-fix OKX cash rows out of venue weights and mark them as a named gap until they age out. A test proves that no reader shows them as measured. The audit half records the measured zero (PROD held 0 scenario-commit audit rows from OKX-holding allocators on 2026-12-07). Recorded in `268-CONTEXT.md`.
**Requirements**: DEBT-01, DEBT-08, DEBT-09, DEBT-13
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. No reader presents a double-counted OKX level from the stored `allocator_holdings` history rows, or from the append-only scenario-commit audit sizes, as a measured level. Either those rows are corrected by the founder-ruled path, or every reader stops presenting them as measured until they age out, and a test proves that no reader shows a double-counted level as measured. (DEBT-01)
2. `read_writer_basis` tells an empty-but-present writer basis apart from an absent one. A stitched account whose members all store an empty basis raises `writer_basis_absent_stitched`, and neither case falls back quietly to the legacy roll. A test fails first on today's code; noting that the legacy roll is "still correct" is not a close. (DEBT-08)
3. The allocator compose job splits departed and stitch-source BTC keys at their interior unpriced days exactly like counted keys, or refuses them with `key_inputs_mismatch` when they carry holes. A test fails first on today's code. (DEBT-09)
4. A marker-first PROD read of `pg_indexes` on `allocator_holdings` shows the five-column unique index and not the four-column one, and only then does `persist_allocator_holdings` lose `HOLDINGS_CONFLICT_TARGET_PRE_D10`, its 42P10 retry branch and their tests. The same change makes the header of `supabase/migrations/down/20261011120000-rollback.sql` say that the writer must be rolled back first. (DEBT-13)
5. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
**Plans:** 6/6 plans complete

Plans:
**Wave 1**
- [x] 268-01-PLAN.md — DEBT-01 reader: `getAllocationSeries` withholds each pre-fix OKX cash day as a named gap; the widget never calls a withheld-only window zero notional
- [x] 268-02-PLAN.md — DEBT-08: an all-empty stitched writer basis raises `writer_basis_absent_stitched`; a non-stitched empty basis is flagged; the partial case is unchanged
- [x] 268-03-PLAN.md — DEBT-13: `persist_allocator_holdings` loses its pre-D10 42P10 fallback; the down header says roll the writer back first

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 268-04-PLAN.md — DEBT-09: departed BTC keys split at their holes like counted keys; a joined stitch source with an interior hole blocks as `key_inputs_mismatch`
- [x] 268-05-PLAN.md — DEBT-01 standing proof: a reader census of `allocator_holdings` that fails on an unclassified reader

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 268-06-PLAN.md — V-4 closure (four TODOS entries, runbook pointer) and the whole phase gate

### Phase 269: RECOMPUTE — a recompute that fails halfway or races a classification fill leaves the figures whole

**Goal:** A hop-2 failure restores everything hop 1 wrote, as the founder chose on 2026-08-25 (161.1-DEC D9, "widen the guard"). A CSV `asset_class` fill that lands while a recompute is in flight reaches the figures, instead of the current 409 refusal. DEBT-12 changes the job/worker contract and the queue's dedupe invariant, so its mechanism is chosen at plan time. DEBT-10 carries a verify-at-plan-time mark: its entry says it "is not shown implemented", and no code reading was taken on 2026-12-07. Any migration follows V-3. ⭐ **Founder rulings 2026-12-09.** DEBT-10: "Side table (Recommended)" — a service-role snapshot table keyed to the hop-1 job id with SECDEF capture/restore functions in one migration; the restore runs on a final hop-2 failure or the abort arm; reclaim exhaustion and the unsnapshotted key-level writes are named residuals. DEBT-12: "Record as named residual (Recommended)" — the no-migration fix, with the worker-death window recorded by name. The research found the job-metadata transport impossible (8,192-byte cap against an 18 KB series). Recorded in `269-CONTEXT.md`.
**Requirements**: DEBT-10, DEBT-12
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. A test drives a hop-2 failure and shows every hop-1 write restored: `data_quality_flags`, the by-basis scalars and the persisted basis series, snapshotted at hop-1 entry and restored on the hop-2 failure path. If the snapshot proves large or awkward, atomicity is revisited with the founder before the failure path grows, and the answer is recorded. (DEBT-10)
2. A CSV `asset_class` fill that arrives while a recompute is in flight is never refused. Either the fill forces a follow-on job that `_enqueue_compute_job_internal`'s dedupe does not absorb (a distinct idempotency key or a supersede arm), or the worker re-reads `asset_class` at write time and compares-and-sets. (DEBT-12)
3. A test of a fill landing mid-compute shows that the final figures use the new class. (DEBT-12)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
**Plans:** 6/6 plans complete

Plans:
**Wave 1**
- [x] 269-01-PLAN.md — One migration (`20261209150000_refresh_snapshot.sql`): the service-role-only `strategy_refresh_snapshots` table with typed columns, SECURITY DEFINER `capture_refresh_snapshot` (once per chain) and `restore_refresh_snapshot` (chain-owned, four columns plus three basis series, `computed_at` preserved); rollback, pg-lane fixture, an 11-arm SQL gate with twins, generated function snapshots and ratchet rows (DEBT-10)
- [x] 269-02-PLAN.md — csv-finalize: the case-3 'computing' refusal removed so the fill lands; the fill arm's enqueue awaited after the classification UPDATE with a loud 503 and no placeholder; the unmeasured-status refusal re-worded; fresh path unchanged (DEBT-12)
- [x] 269-03-PLAN.md — Worker hop 1: capture before the first snapshotted write on a protected refresh (once per chain, fail-safe on any unconfirmed answer) and forward `refresh_snapshot_job_id` on the chain edge; named residuals in code (DEBT-10)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 269-04-PLAN.md — Worker restore: `DispatchResult.after_final_failure` attached by `dispatch` on a protected hop-2 failure the queue finalizes (permanent, or attempts >= max_attempts) and run by main_worker only after the failed mark landed, with a live marker re-read; never on a teardown, never masking the failure (DEBT-10)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 269-05-PLAN.md — Worker: `DispatchResult.after_done` and a post-done asset-class check that enqueues a follow-on when the stored annualization basis no longer matches, run only on a confirmed done-mark; the interleaving model, a real-runner pin of the persisted basis, and the named worker-death residual (DEBT-12)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 269-06-PLAN.md — Closing: the end-to-end restore test on the local-stack lane, the SQL-to-worker contract pin, the SQL gate censuses moved to measured values, the two closed TODOS entries deleted (V-4), the ledger-refresh runbook corrected, and the phase gate (DEBT-10, DEBT-12)

### Phase 270: SWITCHEDKEYS — the switched OKX keys finish their derive on time, and their BTC-unit stretch is explained

**Goal:** A switched OKX key ends its derive `done` on a night when its latest BTC close lands late, and the -23.9% move in the USD headline on the two switched OKX keys (keys A and B) over 2026-12-01..12-04 is traced to its causes. Both follow the v1.23 switched-key work of 261 and 264. VROB-06 carries a verify-at-plan-time mark: the -23.9% figure was not found in any tracked file on 2026-12-07, and 264 records only the stretch, as out of scope. ⛔ **CORRECTED 2026-12-09 (Phase 270 plan-time reading):** the -23.9% is the USD headline of keys A and B (-23.93% and -23.83% compounded over 12-01..12-04), not a move in BTC units: their BTC segment moved -0.02%. The verdict is market, no defect (`270-03-SUMMARY.md`). The original wording is kept above as lineage only in this note. The archive `balChg` unit question belongs to Phase 271, kept apart so that its wait for a transfer bill does not hold this phase. Any migration follows V-3.
**Requirements**: DEBT-03, VROB-06
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. The time at which a switched key's latest completed-day BTC close is actually written is measured, and its writer is named. (DEBT-03)
2. A switched OKX key whose close lands after the derive's current retry budget still ends `done` that night: the `switch_anchor_unpriced` retry window outlasts the measured time, or the derive is ordered after the close lands. A derive arm in which the close arrives after the current budget is shown RED on today's scheduling. (DEBT-03)
3. Each day of the move on keys A and B over 2026-12-01..12-04 is traced to a real market or account cause, or to a named defect that is fixed at its root with a test that fails first, and the verdict is recorded. (VROB-06)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
**Plans:** 3/3 plans complete

Plans:
**Wave 1**
- [x] 270-01-PLAN.md — A switched OKX derive whose latest close is missing calls the writer itself, re-reads, and defers with `defer_compute_job` (900 s, claim-token fenced) until 06:00Z, then refuses as today; the late-close arm is RED on pre-fix and GREEN after, through real `dispatch` and a fake queue (DEBT-03)
- [x] 270-03-PLAN.md — The 12-01..12-04 move on keys A and B attributed day by day against Binance and OKX `1Dutc` public closes, with the CoinGecko-fallback gap sized; records only, verdict in the SUMMARY (VROB-06)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 270-02-PLAN.md — Boundary arms (anchor, empty store, writer failure, fence, no marker, sentinel, the queue model's `baseline.sql` pin), PROOF-01 N0b and N1 to N24 by `cp`/`cmp`, full suite and mypy strict (DEBT-03)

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

### Phase 272: OKXARCHIVE — OKX fills reads reach as far back as the account needs and stop when OKX says stop

**Goal:** An OKX history longer than four archive quarters completes on its own, and an archive read that exhausts its retries on `link_expired` starts the chain's cooldown. The fills read's `begin` floor comes from a measured OKX answer, and `_okx_archive_floor_day`'s docstring names every reader. Keeping the manual `fills_apply` path instead of VROB-01, and running TODO-03's probe on a founder account, are founder rulings at plan time. **Founder rulings 2026-12-09 (AskUserQuestion):** VROB-01 "Build it (Recommended)": build automatic quarter-walking inside OKX's apply budget shared with OKXHISTORY. TODO-03 "Run it, agent does the swap (Recommended)": the phase agent swaps the Railway backfill worker's start command, runs the reviewed read-only probe once (GETs only, no applies, no writes, labels, counts and booleans only), checks the deploy fingerprint before and confirms the restore after, and never reads Railway variables. Recorded in `272-CONTEXT.md`. **Founder ruling 2026-12-10 on the probe result (AskUserQuestion): "Keep 90 days (Recommended)".** The probe (one run, 2026-12-10, `272-PROBE-RESULT.md`) measured that OKX served 223 fills aged 90 to 92 days that the shipped floor skips, and that OKX's real edge remains unproven. The fills floor stays at now minus three calendar months plus one day, pinned by a test.
**Requirements**: VROB-01, VROB-02, TODO-03, AUDT-01
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. An OKX strategy whose history needs more than `MAX_FILLS_QUARTERS = 4` archive quarters completes automatically, with successive chained reads walking older quarters, and a chain-plus-job arm shows a five-quarter history completing across two reads. If the founder keeps the manual `fills_apply` path instead, that choice is recorded with the reason. (VROB-01)
2. An archive fills read that runs out of retries on `link_expired` starts the chain's cooldown, so the next sync does not re-chain a fresh read that spends archive applies again. `link_expired` leaves `_UNANSWERED_STOP_CLASSES`, `test_cooldown_unanswered_classes_bind_the_job_sets` matches, and a chain arm in which an exhausted `link_expired` job holds the cooldown is shown RED on the current set. (VROB-02)
3. A read-only probe on an OKX account with fills in the 88-to-93-day band records how OKX answers a `begin` at now minus 94 days, a `begin` at the floor, and no `begin`, and the floor is set from it with a test pinned to the probed edge. The clamp branch logs at WARNING under a log assertion, and `okx_fills_reach_clamped` survives the chained `derive_broker_dailies` prestamp, carried or cleared like the Binance sync flags. (TODO-03)
4. The docstring of `_okx_archive_floor_day` in `analytics-service/services/job_worker.py` names every reader (the OKX write floor, the coin floor, the covered-from check, the archive job seam and `okx_zero_lead`) and no longer says "Only `okx_zero_lead` reads it". No behaviour changes. (AUDT-01)
5. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 6/6 plans complete

Plans:
- [x] 272-01-PLAN.md — `link_expired` leaves `_UNANSWERED_STOP_CLASSES`, so an exhausted dead-link read holds the chain's 14-day cooldown (wave 1) (VROB-02)
- [x] 272-02-PLAN.md — the archive quarter walk: chained reads walk older quarters behind a per-account per-UTC-day spend guard, and a five-quarter history completes across two reads (wave 2) (VROB-01)
- [x] 272-03-PLAN.md — `okx_fills_reach_clamped` is carried and cleared through the derive prestamp like the Binance sync flags (wave 1) (TODO-03)
- [x] 272-04-PLAN.md — the reviewed read-only, counts-only OKX begin probe (wave 1) (TODO-03)
- [x] 272-05-PLAN.md — the clamp WARNING, the bills floor as its own rule, and the `_okx_archive_floor_day` docstring with a reader census (wave 2) (TODO-03, AUDT-01)
- [x] 272-06-PLAN.md — the probe ran once on 2026-12-10, `edge_unproven`; founder ruling "Keep 90 days (Recommended)"; the floor pinned to the probed edge (wave 3) (TODO-03)

### Phase 273: SYNCFAULTS — a lost seed-hold mark or a moved MT5 terminal never makes the next run skip data

**Goal:** Two faults that leave stale state behind stop making the next read skip what was never read: a sync run whose re-read bound RPC is down and whose seed-hold mark is then lost, and a process whose MT5 terminal was moved by another process. Holding the daily writers while a mark is outstanding changes daily-P&L freshness, so TODO-02's mechanism is a founder ruling at plan time. Founder ruling 2026-12-10 (AskUserQuestion), verbatim choice: "Durable hand-off (Recommended)": the reader takes the newest row carrying a mark across `done` and `failed_final`, a mark clears only once a later run records its bound, and the daily writers are not held. A single run that loses both writes with no earlier mark is closed through the job's own failure record if research shows it holds, else booked as a named residual. ⛔ CORRECTED 2026-12-10 (founder rulings "Every status (Recommended)" and the triple-fault booking): the reader takes the earliest mark on any `sync_trades` job row of the strategy, whatever its status, cleared through `clear_compute_job_seed_hold` once a run has recorded its bound; the single-run case is booked as `[273-SEEDHOLD-TRIPLE-FAULT]` because research measured that the job's failure record cannot close it.
**Requirements**: TODO-02, VROB-04
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. When a sync run's re-read bound RPC is down and its seed-hold mark is then lost, through a failed mark write or a run that wrote its mark and ended `failed_final`, the next run does not seed past the unread span on a set column with no stored fill. (TODO-02)
2. The two strict arms marked `RESIDUAL_DOUBLE_FAULT` in `analytics-service/tests/test_seedhold_bound.py` (`[okx-set-C]`, `[bybit-set-C]`) turn GREEN with the marker removed, and a new `failed_final`-with-mark arm is added. Each is shown RED first. (TODO-02)
3. After another process moves the MT5 terminal, a process no longer treats a key as settled and skips the history wait (`mt5_history_wait_due`). The kept lease row (`holder`, `site`) invalidates `_MT5_TERMINAL_HOLDERS`, `_MT5_TERMINAL_HISTORY_SETTLED`, relaunch debt and scrub owed after the handover, and a two-process test shows the wait is taken. (VROB-04) ⛔ CORRECTED 2026-12-10 (founder ruling "Two only (Recommended)"): only the holder record and the settled record are invalidated; relaunch debt and scrub owed are kept, and a test pins that both survive a handover. ⛔ CORRECTED 2026-12-10 (planning): the foreign-hold proof is the kept row's `acquired_at`, since the same `holder` and `site` can recur.
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 3/3 plans complete

Plans:
**Wave 1**
- [x] 273-01-PLAN.md — The fenced `clear_compute_job_seed_hold` RPC (one migration, re-picked timestamp at ship), its SQL gate with mutation twins, rollback, generated snapshot and censuses (TODO-02)
- [x] 273-03-PLAN.md — The kept lease row's `acquired_at` invalidates the holder and settled records after another process held the MT5 terminal; relaunch debt and scrub owed survive; a two-process test (VROB-04)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 273-02-PLAN.md — The every-status seed-hold reader and the clear call after the provisional bound lands; set-C arms unmarked, `failed_final` and `failed_retry` arms, `[273-SEEDHOLD-TRIPLE-FAULT]` strict arms, clear arms (TODO-02)

### Phase 274: BINANCEINCOME — Binance futures realized P&L, funding and marks reach the derive through methods ccxt really has

**Goal:** Binance futures realized P&L and funding reach the derive, and Binance marks read real mark prices, because every implicit ccxt call uses a method the pinned ccxt actually has. Today `fapiPrivate_get_income` (in `services/exchange.py` and `services/funding_fetch.py`) and `fapiPublic_get_premiumindex` do not exist. The work follows the Phase 187 spec that the `TODOS.md` entry names. It changes published Binance numbers, so it is data integrity. LATENT-01's wallet-collateral and income-fallback-flag halves stay in Future Requirements.
**Requirements**: VDATA-01
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. A contract test fails on any implicit ccxt method the pinned ccxt lacks, and passes because every implicit call uses a method it has; the mocks carry the real method names. (VDATA-01)
2. A Binance futures key's realized P&L and funding reach the derive, and its marks read real mark prices. (VDATA-01)
3. The six success criteria and the census of mixed-case implicit calls in the Phase 187 spec are each met, and the result is recorded. (VDATA-01)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 8 plans

Plans:
- [x] 274-01-PLAN.md — Binance income window walker, 85-day reach, shared start, fake (VDATA-01)
- [x] 274-02-PLAN.md — fetch_mark_prices real names (premiumIndex, Bybit public tickers) (VDATA-01)
- [x] 274-03-PLAN.md — realized P&L on the walker, rate-limit re-raise, probe view, mocks (VDATA-01)
- [x] 274-04-PLAN.md — funding on the walker from the shared start, mocks (VDATA-01)
- [x] 274-05-PLAN.md — Binance flows bounded by the income reach (VDATA-01); the bound was reversed by plan 08 (flows from history with a series clip)
- [x] 274-06-PLAN.md — ceiling/deadline prefix flags, daily_pnl_truncated_binance and daily_pnl_non_usd_binance tokens, cron reader (VDATA-01)
- [x] 274-07-PLAN.md — repo-wide ccxt implicit-name contract test (VDATA-01)
- [x] 274-08-PLAN.md — gap closure: Binance flows from history with a series clip (R3-H1, R3-H2), composite dead-key degrade (F1), R3-M1 named limit (VDATA-01)

### Phase 275: OPTIONREPLAY — a Deribit options book that cannot be replayed gets replayed values or a named refusal

**Goal:** A Deribit key whose option-book replay raises `LedgerValuationError` (key C) gets replayed option values, or refuses by name, instead of the smoothed values and cash-basis days above +50% on the book's curve. The work follows the Phase 189 spec that the `TODOS.md` entry names, including its three row shapes. A read-only worker count comes first, and each worker run needs the founder's approval, so the phase stands alone.
**Requirements**: VDATA-02
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. A read-only worker count is taken and recorded before any worker run. (VDATA-02) ⛔ **CORRECTED 2026-12-14 (founder ruling D-01, `275-CONTEXT.md`):** the worker count is dropped and no worker run was taken. Re-measured at HEAD on PROD, key C's replay no longer refuses: its derive builds the smoothed basis (`options_basis=smoothed_mtm`, no cash flag), most likely since Phase 252 plan 08 (v0.133.107.0, #1400) admitted the measured `exercise` shape. A count would only record history. The criterion above is kept as lineage.
2. Key C's book curve carries replayed option values, or a refusal by name, and no smoothed value or cash-basis day above +50% from the failed replay. (VDATA-02) ⭐ **2026-12-14 (founder ruling D-02):** the book curve's only days above +50% are key A's 2025-07-13 and 2025-08-05 (185 D-14). Key C's three per-key days above +50%, now on the smoothed basis (2026-02-28 +181%, 2026-03-02 +55%, 2026-03-03 +51%), are accepted as named, the way D-14 recorded key A's.
3. Each of the Phase 189 spec's three row shapes is handled as the spec states, with a test per shape, and every worker run carries the founder's recorded approval. (VDATA-02) ⛔ **CORRECTED 2026-12-14 (founder ruling D-01):** the three shapes were already handled and tested at HEAD (D-09 of 2026-09-26, then Phase 252 plans 07 and 08): the measured `exercise` shape closes the position and every other exercise shape refuses by name; an `expiry` with a non-zero or non-numeric field refuses by name. This phase proved those gates can fail (PROOF-01, `275-01-SUMMARY.md`) and changed no code. There were no worker runs, so no approval was owed. The criterion above is kept as lineage.
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 1/1 plans complete

Plans:
- [x] 275-01-PLAN.md — close as met by Phase 252 plan 08: PROD readings, PROOF-01 on the three shape gates, dated corrections (D-01, D-02) (VDATA-02)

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

### Phase 277: PAGINATE — no read of a growing table silently stops at PostgREST's 1000-row cap

**Goal:** No unbounded `.select()` on an unbounded-growth table can silently truncate at PostgREST's 1000-row cap. The "7 remaining sites" figure was never itemised, so the census is re-measured at HEAD before any site changes.
**Requirements**: DEBT-04
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. The census of unbounded `.select()` sites on unbounded-growth tables is re-measured at HEAD and itemised site by site. It covers at least the named candidates: the `sync-funding` and `reconcile-strategies` cron sweeps, the `allocator/scenario/commit` holdings recompute, the `queries.ts` discovery aggregates, the marketing headline AUM sum, and `cron/cleanup-ack-tokens`'s reported deletion count. (DEBT-04)
2. Each itemised site uses a COUNT, `.range()` pagination, or an explicit `.limit()` that says so. (DEBT-04)
3. A test or static gate fails on a new unbounded site. (DEBT-04)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 16/16 plans complete

Plans:
**Wave 1**
- [x] 277-01-PLAN.md — TS census scanner and judge with red and green fixtures, every arm proven able to fail (DEBT-04)
- [x] 277-02-PLAN.md — Python census gate, its ledger and transitional pending rows (DEBT-04)
- [x] 277-03-PLAN.md — One shared TS pagination helper (`readAllPages`, `readAllRanges`) and a cap-honouring PostgREST test double (DEBT-04)
- [x] 277-16-PLAN.md — The Python PostgREST fake extended with the filters, negation and exact count the fix plans test against at the 1000-row cap (DEBT-04)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 277-04-PLAN.md — The live TS census gate: every `src/` site itemised in the ledger or a fix plan's pending file (DEBT-04)
- [x] 277-05-PLAN.md — Analytics fixes: match candidate universe, hit-rate decisions window, batch-size clamp (DEBT-04)
- [x] 277-06-PLAN.md — Analytics fixes: reconcile DB fills, portfolio fan-out and alert reads, alert count, cached prices (DEBT-04)
- [x] 277-07-PLAN.md — Analytics fixes: cron sync key sweep and fan-out, position reconstruction reads, rebalance drift, OKX archive cooldown (DEBT-04)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 277-08-PLAN.md — The sync-funding and reconcile-strategies sweeps, the marketing AUM sum, and the cleanup-ack-tokens deletion count (DEBT-04)
- [x] 277-09-PLAN.md — The `queries.ts` percentile pair: public and owner percentile ranks over every published strategy (DEBT-04)
- [x] 277-10-PLAN.md — The GDPR Art. 15 export reads and the audit-log CSV export page past the cap and flag truncation (DEBT-04)
- [x] 277-11-PLAN.md — The admin match roster, the admin pending queues and partner import (DEBT-04)
- [x] 277-12-PLAN.md — The strategies page intros read and the shared-account partner links (DEBT-04)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 277-15-PLAN.md — The rest of `queries.ts`: browse categories, the populated-category set and the allocation-events read (DEBT-04)

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 277-13-PLAN.md — The TS gate made strict (pending reader removed) and every TS arm re-proven on the real tree (DEBT-04)

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 277-14-PLAN.md — The Python gate made strict, every Python arm re-proven, and the closing evidence with every CI suite (DEBT-04)

### Phase 278: MIGRATIONLINT — migration linters refuse role switches and stop leaning on TODOS.md

**Goal:** A migration that switches role before a possibly refused call, or grants a role to the current user, is refused at author time. The data-dependence ledger's test pins its own invariant instead of reading `TODOS.md`, per V-4. Whether `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` is then deleted, or stays as open repair work for the 83 guards, is a founder ruling at plan time; repairing the guards is out of scope. ⭐ **Founder ruling 2026-12-07: "Delete it".** The ship PR deletes the entry, adds a dated CORRECTED note to CLAUDE.md, moves the entry's trigger signature into the ledger header, keeps the 83 tags as a class label only, and names the deletion in the CHANGELOG (recorded in `278-CONTEXT.md`).
**Requirements**: DEBT-11, LEFT-01
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. A migration with an executable `SET [LOCAL] ROLE` or `set_config('role', …)` followed by a possibly refused function call, or a `GRANT <role> TO CURRENT_USER`, is refused at author time by a rule in the `sql-gate-lint` family over `supabase/migrations/*.sql`, with a red and a green fixture and no opt-out marker. (DEBT-11)
2. The "every entry names … a booked destination" arm in `src/__tests__/lint-migration-data-dependence.test.ts` no longer reads `TODOS.md`. It is replaced by a pin on the invariant itself: the ledger shrinks only, and every entry names an existing migration and a declared rule. (LEFT-01)
3. Neither the ledger header nor `scripts/lint-migration-data-dependence-baseline.txt` needs the `TODOS.md` entry any more, and the entry is deleted or kept as the founder rules. (LEFT-01)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 4/4 plans complete

Plans:
- [x] 278-01-PLAN.md — The role-switch migration linter `scripts/lint-migration-role-switch.mjs`, rules R1-R4 with red and green fixtures and a self-test (DEBT-11)
- [x] 278-02-PLAN.md — `ENTRY_CEILING` holds the data-dependence ledger; its test pins the invariant instead of reading TODOS.md; ledger header rewritten; the census entry deleted (LEFT-01)
- [x] 278-03-PLAN.md — The role-switch steps in `sql-gate-lint` ahead of the drift steps, the executed assert-step describe and the contract test (DEBT-11)
- [x] 278-04-PLAN.md — `[249-MIGRATION-ROLE-SWITCH-GUARD]` deleted, both CLAUDE.md CORRECTED notes, the phase gate (DEBT-11, LEFT-01)

### Phase 279: REDUMP — main stays green between a migration's merge and its baseline re-dump

**Goal:** The window between a migration's merge and its baseline re-dump stops turning `main` red, a merge whose only migration is DML leaves `Supabase Migrate` green, and a re-dump push that landed is reported as pushed. LEFT-03 carries a verify-at-plan-time mark: no `TODOS.md` entry exists for it, and its reading was taken with `gh run list` and `gh run view` on 2026-12-07.
**Requirements**: LEFT-03, OPSA-03, OPSA-04
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. Each of the 6 failed runs among `main`'s last 60 CI runs (2026-11-28 to 2026-12-06), all failing the `sql-gate-lint` step "Baseline content-drift gate - committed baseline.sql agrees with the migration chain", is first attributed to a cause. The window is then closed at its root, by ordering or by a named, scoped verdict that still goes red on real drift. Widening `CONTENT_DRIFT_ALLOWLIST`, or turning a real drift green, is not a close. (LEFT-03)
2. When `baseline.sql` is byte-equal and only the carried-migrations marker moves, `composeAndPush` in `scripts/baseline-redump.mjs` composes a marker-only commit, or ends green with a named no-op verdict that says which. A `composeAndPush` arm with an unchanged `baseline.sql` proves it. (OPSA-03)
3. Before its moved/unmoved check, `composeAndPush` treats a fetched tip equal to the run's own HEAD as pushed. A self-test arm whose push seam runs the real push and then returns status 1 is shown RED on today's code, and `EXPECTED_ASSERTIONS` grows by one. (OPSA-04)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Decision override (2026-12-09, review round 1 WR-04):** Phase 164.9.6.1's `tolerateBaselineDrift` opt-in is dropped at its call site in `scripts/sql-gate-subset.mjs`. After this phase, a stale-baseline window no longer produces a DRIFT/SNAPSHOT_MISSING error row, so the tolerance would accept only real drift. Recorded in 279-CONTEXT.md.
**Plans:** 3/3 plans complete

Plans:
**Wave 1**
- [x] 279-01-PLAN.md — The content-drift gate prints a migration the dump does not carry yet as `awaiting-redump` and exits 0, through the shared, sha-bound marker reader; carried drift and allowlisted functions stay red; the six red merge trees read green with the attributed function awaiting (wave 1) (LEFT-03)
- [x] 279-02-PLAN.md — A landed push with a non-zero exit is reported as pushed (201 -> 202), then a DML-only merge composes a five-path marker-only commit that the real gates accept (-> 211) (wave 1) (OPSA-04, OPSA-03)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 279-03-PLAN.md — `judgeDriftLine` requires the awaiting-redump line, awaiting never offsets findings, and A's re-dump lands while B awaits; the gate-to-judge literal is pinned by the gate's real `report()` (-> 216) (wave 2) (LEFT-03)

### Phase 280: PROBER — the prod-prober runs as often as it says, flags partial match runs, and copies no remote text into public issues

**Goal:** The prod-prober's delivered cadence matches what it declares, or the declaration changes to match. Its `cron-obs` arm stops counting a `partial` match-engine run with failures as healthy, and stops copying remote text into public issues. Moving the schedule off GitHub's best-effort cron or re-declaring the cadence, and the match-engine failure threshold, are founder rulings at plan time. OPSA-05 reverses the accepted limit recorded under decision MATCH-ARM in 246. OPSA-01 carries a verify-at-plan-time mark: it has no open `TODOS.md` entry, and its delivered count comes from `gh run list` on 2026-12-07.
**Founder rulings (2026-12-07):** OPSA-01: PROD's hourly `pg_cron` starts `prod-prober.yml` through GitHub's `workflow_dispatch` API; the 10 h 25 m `c_contact_ceiling` is kept; the founder creates a fine-grained token (this repository, Actions write) and stores it in PROD Vault; `api.github.com` joins the allowed-destinations check; the cron row and manifest re-capture go through the migration/runbook path. OPSA-05: any `partial` or `ok` match-engine run with `failed > 0` raises a named prober defect. Third ruling (2026-12-07, "Revoke before go-live"): a migration revokes SELECT on `net.http_request_queue` and `net._http_response` from anon, authenticated (and service_role if unused), landed and verified on PROD before the token goes into Vault; measured infeasible as a `postgres`-run migration (the tables are `supabase_admin`-owned and granted to PUBLIC), so returned to the founder. ⛔ CORRECTED 2026-12-08: ruling 3 replaced by "Accept as named residual" — no revoke migration; residual `[280-PGNET-QUEUE-PUBLIC-READ]` (fine-grained single-repo Actions-only expiring token, queue row lives seconds, the analytics key already shares the exposure); the go-live runbook gains a founder pre-flight that `net` is not a Data API exposed schema. Recorded in `280-CONTEXT.md`.
**Founder ruling (2026-12-19), SC-1:** "Accept as exception (Recommended)". The 2 h 00 m 06.7 s gap on 2026-12-15 from 13:05:35Z to 15:05:42Z is a named provider-maintenance exception. Supabase scheduled maintenance failed the 14:05Z run at "Link Supabase", and the dispatch itself fired. SC-1 closes on 98.9 % delivery. The bar is not changed: any later gap over 2 h is a miss. Recorded in `280-CONTEXT.md` and `280-VERIFICATION.md`.
**Requirements**: OPSA-01, OPSA-02, OPSA-05
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. The delivered cadence is measured over a stated window and compared with the `cron: "0 * * * *"` (hourly) that `prod-prober.yml` declares; GitHub delivered between 1 and 3 scheduled runs a day from 2026-11-30 to 2026-12-07. Either the delivered cadence then matches the declared one, or the declared cadence and its alert threshold are changed to match, and a gap above the chosen threshold is detected and alerted. (OPSA-01)
2. No `scripts/prod-prober/arms/cron-obs.mjs` defect line copies remote text into a public issue: `cron-non-2xx`'s body excerpt and `cron-transport-error`'s `error_msg` are replaced by tags, days and counts, and a test fails if a remote body or error string reaches an issue line. (OPSA-02)
3. A match-engine run that answers `partial` with `failed > 0` raises a named defect, or a named warning signal outside the cron, at the founder-ruled threshold, and neither the arm header nor `MATCH_BODY_HEALTHY` counts it healthy. A fixture with `partial` and `failed > 0` is shown RED on today's arm. (OPSA-05)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 7/7 plans complete (06 go-live done 2026-12-14, PR #1532; 07 measured 2026-12-18: 98.9 % coverage and a 6.7 s overage on the 2 h gap bar, accepted 2026-12-19 as a provider-maintenance exception; shipped v0.133.143.0, PR #1489)

Plans:
**Wave 1**
- [x] 280-01-PLAN.md — `cron-obs` defect lines copy no remote text into the public issue: the non-2xx body becomes a length, `error_msg` a closed-set tag, an unrecognised status a length; marker-leak scenarios through the printed table (OPSA-02)
- [x] 280-03-PLAN.md — `public.prod_prober_dispatch()`: an owner-only SECURITY DEFINER function that posts the Vault token to GitHub's `workflow_dispatch` endpoint for `prod-prober.yml`, with a lane-only gate whose eight arms each red under their own twin (OPSA-01)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 280-02-PLAN.md — an `ok` or `partial` match-engine run with `failed > 0` pages `cron-body-allocator-failed`, an unreadable `failed` is never green, MATCH-ARM retired, and the key order pinned on the wire (OPSA-05)
- [x] 280-04-PLAN.md — the mutation floors, corpus censuses, LANE-ONLY register and function snapshot count the new gate and function, each measured (OPSA-01)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 280-05-PLAN.md — `prod-prober.yml` declares the `trigger` input and gives a pg_cron dispatch the unattended exit-0 posture; the function-to-workflow binding; the founder go-live runbook (OPSA-01)

**Wave 4** *(after the phase ships; founder-gated)*
- [x] 280-06-PLAN.md — go-live: the merge's apply verified, the founder stores the token in Vault, the `prod_prober_dispatch` cron job scheduled with a same-session manifest re-capture, and the first tick delivered (OPSA-01)

**Wave 5** *(at least 48 h after go-live)*
- [x] 280-07-PLAN.md — SC-1 measurement: delivered cadence over at least 48 h against the acceptance stated in CONTEXT (OPSA-01)

### Phase 281: SEAMS — the key-processing seam logs no credential, and the retry registry claims only the writes it makes

**Goal:** A credential carried in a `/process-key` request body cannot reach a seam-level console line through the transport catch in `src/lib/process-key-client.ts`. `DEF-141.1-02-B` stops being carried as stale, because the `RETRY_AUDIT_NO_FLOW_TYPES.teaser` prose in `src/lib/seam-retry-registry.ts` names only the writes its path makes. LEFT-02 carries a verify-at-plan-time mark: on 2026-12-07 the overstating sentence was still present, so the defect is not fixed.
**Requirements**: OPSA-06, LEFT-02
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. A credential in a `/process-key` request body cannot survive the transport-catch scrub into a seam-level console line: either the derived secret set includes body values of known credential-shaped keys, or the seam asserts that no credential-shaped key appears in the body. A test with an upstream error echoing a body credential fails first. (OPSA-06)
2. The `RETRY_AUDIT_NO_FLOW_TYPES.teaser` prose names only the NEW `strategy_verifications` row and the `public_token` UPDATE onto that row, and no lead row (the lead is a PostHog event), or is deleted with a teaser path that is gone at plan time. Its `deferred_items` row in `.planning/STATE.md` is removed in the same change. (LEFT-02) ⛔ CORRECTED 2026-12-07 (Phase 281 review WR-06/WR-08): "(the lead is a PostHog event)" is false at HEAD — no lead event of any kind is emitted on the teaser path, so the shipped prose says the path writes no lead row and emits no lead event; the parenthetical is kept as lineage.
3. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 2/2 plans complete

Plans:
**Wave 1**
- [x] 281-01-PLAN.md — `credentialBodyValues` derives the body credentials from the outgoing body, and both transport log sites (the `postProcessKey` catch and the core network-failure line) scrub header values then body values; failing-first seam case, unit arms, PROOF-01 N1 to N9, the closed TODOS entry deleted (OPSA-06)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 281-02-PLAN.md — The `RETRY_AUDIT_NO_FLOW_TYPES.teaser` prose names the strategy_verifications INSERT, the public_token UPDATE onto that row and no lead row or lead event, pinned failing-first; the 141.1 deferred item is resolved at its source and its STATE row removed in a records-only commit (LEFT-02)

### Phase 282: ALLOCSURFACES — the allocator workspace says what is true, lays out cleanly at narrow widths, and its Add a Strategy entry does what the founder rules

**Goal:** The allocator's Scenario and Holdings surfaces show honest empty states, the Scenario commit bars sit cleanly at the measured narrow widths, and the CSV envelope summary pluralises correctly. The sidebar and mobile-nav "Add a Strategy" entry stops opening the manager `WizardClient` for an allocator by default; what it does instead is a founder ruling at plan time. COPY-04 and COPY-05 close one `TODOS.md` entry together.
**Requirements**: COPY-01, COPY-02, COPY-03, COPY-04, COPY-05, UPKP-01
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. A blank-slate Scenario (no strategy, 0 overlapping days) says to add strategies in every blend tile, not "Warming up — need 30 more days of synced data", and its embedded factsheet shows an honest empty state, not "0 observations" with the generic thesis. The Holdings tab's Strategies table empty state branches on the shared `hasConnectedKeys` predicate: with a connected key it says no strategy is linked to the connected accounts yet, and without one it keeps the connect prompt. (COPY-01, COPY-02)
2. On the /allocations Scenario tab at 500 px and 735 px, the sticky "No changes yet / Commit scenario" bar sits flush on the bottom nav, with no gap the chart scrolls through. The scroll container's own bottom padding is measured before the fix. (COPY-03)
3. At 390 px the scenario composer's sticky commit bar change summary does not run underneath the Reset button, and the CSV envelope summary reads "1 row", not "(1 rows)". (COPY-04, COPY-05)
4. On the allocator workspace, the sidebar and mobile-nav "Add a Strategy" entry opens the allocator's add-allocation flow, becomes a manager-only entry, or is hidden, as the founder rules. It no longer opens the manager `WizardClient` for an allocator by default, and `e2e/wizard-resume.spec.ts` still reaches the wizard. (UPKP-01)
5. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 7/7 plans complete
**UI hint**: yes

Plans:
**Wave 1**
- [x] 282-01-PLAN.md — UPKP-01 unit layer: "Add allocation" is a link to `/allocations?add=` in both nav builders (allocator-only), a drawer link closes the drawer, the dead client-action path and the chrome overlay host are removed
- [x] 282-02-PLAN.md — COPY-01 tiles: zero engine units reach `KpiStrip` as `blankSlate`, and every blend tile says to add strategies instead of the warm-up line
- [x] 282-04-PLAN.md — COPY-02 and COPY-05: the Holdings Strategies table branches on the shared `hasConnectedKeys`; the CSV envelope summary reads "(1 row)"

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 282-03-PLAN.md — COPY-01 factsheet: a blank slate shows the empty factsheet card and no BTC toggle; composer fixtures on the unreachable zero-unit state get real constituents
- [x] 282-05-PLAN.md — COPY-03 and COPY-04 on the local-stack lane: before readings at 500/735/390 px, the fix the reading selects, flush and clear after

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 282-06-PLAN.md — UPKP-01 in a browser: the nav link opens the flow from another route, reopens it on /allocations (OQ-1, a failure returns a checkpoint), the drawer closes with focus in the flow

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 282-07-PLAN.md — UPKP-01: `e2e/wizard-resume.spec.ts` reaches the wizard through the Browse drawer, the Scenario draft survives the tab change, and the phase's browser gates run green on one build

### Phase 283: FACTSHEETPANELS — the factsheet's Advanced disclosure carries the trades and greeks panels, and a missing BTC day is never one day's return

**Goal:** The Trades & positions panel and the Exposure & benchmark greeks panel, dropped with `/strategy/[id]/v2`, live again inside the factsheet's Advanced disclosure under the document layout. A BTC benchmark gap across a missing stored day is never stamped as one day's return. VROB-03 carries a verify-at-plan-time mark: its entry's destination was 169.4 ALLOCTRUTH and `btc-closes` test helpers now exist, so the overlay half may already be done, while `pricesToDailyReturns` still bridges at HEAD. Among the 196 entries only `196-V2-PANELS-REVIVAL-01` is in scope; `196-ORPHANS-01` is touched only where the panels use or remove its tokens.
**Requirements**: UPKP-02, VROB-03
**Depends on:** Nothing
**Founder rulings (2026-12-09):** (1) UPKP-02 scope "Ship panels + book writers (Recommended)": both panels ship as specified, with honest reason lines where no data exists (PROD that day: 0 of 42 analytics rows carry `trade_metrics`; 3 stale exposure/turnover series), and the writer restoration is booked as Phase 286 WRITERS and named in the CHANGELOG. (2) Dollar figures "Allocators + own manager (Recommended)": gross volume, mean trade size, dollar turnover, expectancy and the USD exposure chart are an AUM proxy under 194 D-22, stripped by `withViewerAum` for any viewer who may not see AUM; how the LP-report PDF renders them is confirmed and recorded at plan time. **Recorded deviation (deviation policy):** the 196 UI-SPEC rule "an empty section is not rendered" governs whether a panel mounts (Trades & positions mounts for a record with observations that is API-sourced or has a position; Exposure & benchmark greeks mounts for any record with observations); inside a mounted panel every absent series carries a reason line (UPKP-02, the more recent rule).
**Success Criteria** (what must be TRUE):
1. The two panels sit inside the factsheet's Advanced disclosure, each with a say-why line for an absent series and behind the same figure gates as the rest of the page. Tests include the record-gate and unit arms. (UPKP-02)
2. The 13 chart-token exports and three minimum-history constants left behind for the panels (`196-ORPHANS-01`) are each used or removed. (UPKP-02)
3. Across a missing stored day, consumers build the cumulative BTC overlay from closes or levels and the inner-joined metrics from exactly-one-day returns, with a test for each. `pricesToDailyReturns` in `src/lib/factsheet/benchmark-source.ts` (used by `src/lib/factsheet/align.ts`) is the named bridge. (VROB-03)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 10/10 plans complete
**UI hint**: yes

Plans:
**Wave 1**
- [x] 283-01-PLAN.md — VROB-03: `pricesToDailyReturns` stamps `prevDate` and `alignCoveredReturns` refuses a bridged move at day one; overlay pinned across a missing day on both surfaces
- [x] 283-02-PLAN.md — Phase tracer and interfaces: `trade_metrics` through an allowlist parser to the Trades & positions panel inside Advanced (founder deviation mount rule, Trade statistics, gated dollar state)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 283-03-PLAN.md — Exposure and turnover series read server-side for single-key API builds; a failed read degrades and renders uncached; payload cache key bumped
- [x] 283-04-PLAN.md — `withViewerAum` strips the dollar figures and exposure points per viewer (anonymous, share, LP-report PDF) and keeps the absence verdict
- [x] 283-05-PLAN.md — TypeScript rolling correlation with BTC on the BTC block, BTC-pinned chart config; 196-ORPHANS-01 R3/R4 tokens and constants used or deleted
- [x] 283-06-PLAN.md — One selector for the benchmark greeks shared by the Detailed metrics rail and the KPI strip
- [x] 283-07-PLAN.md — The Trade mix sub-figure of the Trades & positions panel (two or four fill buckets, approximation note, say-why line)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 283-08-PLAN.md — VROB-03, the benchmark's own per-day statistics for seven-day comparators: an additive one-day flag on the alignment, summary, rolling and `dailyReturns` from exactly-one-day returns, SPX unchanged, EoY figures kept on the close level
- [x] 283-09-PLAN.md — The Exposure & benchmark greeks panel inside Advanced (static exposure and turnover charts, greeks pinned to rail and strip) and its census pins

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 283-10-PLAN.md — Rolling correlation (90d) with BTC figure in the Exposure & benchmark greeks panel, and the phase-wide gates

**Cross-cutting constraints:** <!-- gsd:generated -->
- PROOF-01: every gate this plan adds went RED first (pre-fix code or a neutered byte copy) with its named arm, was restored with cp and cmp, and went GREEN; the records are verbatim in the SUMMARY

### Phase 284: SIGNOFF — the founder confirms or changes each accepted risk and default decision booked at the 200 verification

**Goal:** The founder confirms or changes each of the Phase 200 accepted risks (T-200-06, T-200-09, T-200-10, T-200-13) and orchestrator-default decisions (D-01..D-15, D-R1), starting with D-06 (the API keys tab for every role). The phase is founder-only and stands alone, so that its wait holds no agent work. `[200-FOUNDER-SIGNOFF-ACCEPTED-RISKS-AND-DEFAULTS]` sits under the FOUNDER OPS heading of `TODOS.md` but is in scope (V-1).
**Requirements**: TODO-01
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. Each of T-200-06, T-200-09, T-200-10, T-200-13, D-01..D-15 and D-R1 has the founder's answer recorded with its date, D-06 first. (TODO-01)
2. Every answer that changes a risk or a decision is booked or made, and the booking or the change is named beside the answer. (TODO-01)
3. PROOF-01 (V-2): a change made in this phase, rather than booked, carries a gate that goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. A founder answer is recorded verbatim with its date, and is not itself a gate.
**Plans:** 1/1 plans complete

Plans:
- [x] 284-01-PLAN.md — The founder's 2026-12-14 answers recorded beside D-01..D-15, D-R1 and AR-200-01..04 in the 200 records (D-06 first), the closed TODOS.md entry deleted in a TODOS-only commit, TODO-01 ticked; SC-3 not applicable (no change made)

### Phase 285: UPKEEP — the held lint and rate-limit upgrades ship or stay held with a measured reason, and security.txt is renewed

**Goal:** `eslint-config-next` moves to 16.4.2 or later with every flagged `src/` site fixed rather than any rule downgraded. `@upstash/ratelimit` is unpinned from 2.0.8, or keeps its pin with a reason measured against the real service. `security.txt` gets a fresh `Expires`; because its entry is re-booked for the next renewal, UPKP-04 closes the current instance only.
**Requirements**: LINT-01, UPKP-03, UPKP-04
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. `eslint-config-next` is at 16.4.2 or later, with its `eslint-plugin-react-hooks` 7.1.x, and `npm run lint` exits 0 because the flagged sites in `src/` were fixed (64 errors at the 2026-10-30 reading). Every rule severity in `eslint.config.mjs` is unchanged; downgrading a rule to `warn` is not a close. (LINT-01)
2. Whether PROD's Upstash accepts the `allow-key-locking` script flag is read against the real service. Then either the `frontend-seam-redis` lane moves to a Redis that accepts it and the new version ships with the `.github/dependabot.yml` ignore removed in the same PR, or the 2.0.8 pin stays with the measured reason. Shipping 2.2.0 because the lane was skipped or relaxed is not a close. (UPKP-03) ⭐ **2026-12-07 (Phase 285 plan time, orchestrator reading; recorded in 285-CONTEXT.md):** read on 2026-12-07: a real Upstash instance accepted the flag (`{"result":1}` for the flagged and the control EVAL). It is the local env's instance; that it is PROD's exact instance is not independently confirmed. `@upstash/ratelimit` 2.2.4 sends the shebang only to `.upstash.io` / `.kv.vercel-storage.com` hosts, so the unchanged `frontend-seam-redis` lane never sends the flag, and real Redis refuses it, so no lane Redis can "accept" it. The close taken: ship 2.2.4 (with `@upstash/redis` ^1.41.1), remove the dependabot ignore in the same PR, pin the host-gated wire form in a new fetch-stubbed test, and record the lane's green as not exercising the flag. The lane is neither skipped nor relaxed.
3. `public/.well-known/security.txt` carries an `Expires` less than a year ahead of the edit, and the same edit re-measures `Contact:`, `Canonical`, `Policy` and `Acknowledgments` against the live file. (UPKP-04)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 8/8 plans complete

Plans:
**Wave 1**
- [x] 285-01-PLAN.md — security.txt `Expires` renewed to 2027-11-01 after a live re-measure of every field; the SECURITY-TXT-EXPIRES-01 entry re-booked for renewal by 2027-10-01; PROOF-01 neuters (UPKP-04)
- [x] 285-02-PLAN.md — `@upstash/ratelimit` 2.2.4 and `@upstash/redis` ^1.41.1, a new fetch-stubbed wire-form pin of the host-gated `allow-key-locking` shebang, the redis lane run unchanged (UPKP-03)
- [x] 285-04-PLAN.md — ScenarioComposer's 19 react-hooks 7.1 errors fixed at their root (LINT-01)
- [x] 285-05-PLAN.md — eight async-loader components' 16 react-hooks 7.1 errors fixed at their root (LINT-01)
- [x] 285-06-PLAN.md — nine wizard and drawer files' 10 react-hooks 7.1 errors fixed at their root (LINT-01)
- [x] 285-07-PLAN.md — charts, the storage hook and three server pages' 24 react-hooks 7.1 errors fixed at their root, plus a discovery layout gate test (LINT-01)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 285-03-PLAN.md — the claims measured on 2.0.8 are re-read on 2.2.4, the npm dependabot ignore is removed, and UPSTASH-RATELIMIT-KEY-LOCKING-01 is deleted (UPKP-03)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 285-08-PLAN.md — `eslint-config-next` 16.5.0 exact pin, `npm run lint` exits 0, the suppression and severity gates pass, and DEPS-REACT-HOOKS-7.1-LINT is deleted (LINT-01)

**Cross-cutting constraints:** <!-- gsd:generated -->
- No lint-suppression directive is added, no existing one changes its rule, no rule severity changes, and no zero-delay timer is introduced (`suppress-gate.sh` green)

### Phase 285.1: ANONGRANTS — anonymous viewers can no longer read dollar-valued analytics columns or the exposure arm of the lazy-metrics function (INSERTED)

**Goal:** An anonymous viewer can no longer read dollar-valued or exposure analytics, which closes the same class as 194 D-22 at the database layer. The anon column SELECT grants on `strategy_analytics.trade_metrics`, `volume_metrics` and `exposure_metrics`, and on `strategies.aum`, are revoked. The `exposure` arm of `fetch_strategy_lazy_metrics` is restricted or dropped for anon. Booked by the founder ruling of 2026-12-10 ("New phase before 286"), from Phase 283's known limit KL-283-01, which records the gap at class level only. It sits before 286 WRITERS so the restored writers never fill columns anon can still read.
**Requirements**: TBD
**Depends on:** Phase 283
**Plans:** 10/10 plans complete

**Success Criteria** (what must be TRUE):
1. Every reader of these columns and of the `exposure` arm is checked FIRST (for example `src/lib/health-score.ts`, and every anon or public page path), so a revoke breaks no public surface without a deliberate replacement.
2. A migration revokes the anon column SELECT on the four columns, and restricts or drops the anon `exposure` arm, and a SQL gate proves anon is refused while the authorised roles still read.
3. migration-reviewer and rls-policy-auditor are both clean before merge, because PROD migrations auto-apply once `apply-test` succeeds.
4. Tracked text names the request shapes at class level only, never as a working exploit.

Plans:
- [x] 285.1-01-PLAN.md — anonymous strategies reads stop naming `aum`; signed-in Discovery keeps it through a lane (D-04)
- [x] 285.1-02-PLAN.md — the public `/browse` list renders no AUM column, sort, filter or grid figure (D-05)
- [x] 285.1-03-PLAN.md — the landing AUM headline is a server-only service-role sum (D-06)
- [x] 285.1-04-PLAN.md — PR-A is sufficient for the revoke, at compile time and under a simulated revoke (SC-1)
- [x] 285.1-05-PLAN.md — PR-A is what production serves before PR-B starts (D-01)
- [x] 285.1-06-PLAN.md — the anon revoke migration and the exposure arm drop, proven on the local stack (SC-2)
- [x] 285.1-07-PLAN.md — the regression gate and the rollback for the revoke (SC-2)
- [x] 285.1-08-PLAN.md — the two existing anon-grant gates record the revoke as a decision
- [x] 285.1-09-PLAN.md — every census agrees with a measured run of the tree PR-B ships (SC-3)
- [x] 285.1-10-PLAN.md — the revoke is live on PROD and no public page broke (SC-1, SC-2)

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

### Progress (TIGHTEN)

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 155.2. LIVEPARITY | 13/17 | In progress; verification human_needed since 2026-12-14 (founder ruling "Yes, human_needed (Recommended)"): G5-1..G5-3 closed on main, and the verdict waits on the founder items, plans 11, 12, 13 and 14. Plan 13 may be driven by an agent in the founder's already-signed-in Chrome, never typing credentials (founder ruling 2026-12-14, "Agents may drive it") | - |
| 157. FOUNDER-CONFIRM | 1/3 | In progress | - |
| 228. KEYANSWERS | 4/4 | Shipped v0.133.98.0 (#1377); verification human_needed (a live MT5 reconnect with a changed investor password, `228-VERIFICATION.md`); moved from v1.22 2026-11-27 | - |
| 267. PROVENANCE | 4/4 | Complete    | 2026-12-10 |
| 268. ALLOCBOOK | 6/6 | Complete    | 2026-12-09 |
| 269. RECOMPUTE | 6/6 | Complete    | 2026-12-10 |
| 270. SWITCHEDKEYS | 3/3 | Complete    | 2026-12-09 |
| 271. BALCHG | 0/? | Not started | - |
| 272. OKXARCHIVE | 6/6 | Complete    | 2026-12-10 |
| 273. SYNCFAULTS | 3/3 | Complete    | 2026-12-14 |
| 274. BINANCEINCOME | 8/8 | Complete    | 2026-12-10 |
| 275. OPTIONREPLAY | 1/1 | Complete    | 2026-12-14 |
| 276. MT5SERVERLEARN | 0/1 | Planned; the criterion-1 gate waits on the founder | - |
| 277. PAGINATE | 16/16 | Complete    | 2026-12-09 |
| 278. MIGRATIONLINT | 4/4 | Complete    | 2026-12-09 |
| 279. REDUMP | 3/3 | Complete    | 2026-12-10 |
| 280. PROBER | 7/7 | Complete — Shipped v0.133.143.0 (#1489); live since 2026-12-14 (#1532); SC-1 measured 2026-12-18: 98.9 % coverage, max gap 2 h 00 m 06.7 s (6.7 s over the 2 h bar during Supabase maintenance, accepted as an exception, founder 2026-12-19) | 2026-12-19 | | 2026-12-19 |
| 281. SEAMS | 2/2 | Complete    | 2026-12-07 |
| 282. ALLOCSURFACES | 7/7 | Complete    | 2026-12-14 |
| 283. FACTSHEETPANELS | 10/10 | Complete — shipped v0.133.153.0 (#1507); writers booked as Phase 286 | 2026-12-10 |
| 284. SIGNOFF | 1/1 | Complete    | 2026-12-14 |
| 285. UPKEEP | 8/8 | Complete — shipped v0.133.146.0, v0.133.147.0, v0.133.149.0 (#1492, #1496, #1499) | 2026-12-09 |
| 285.1. ANONGRANTS | 10/10 | Complete    | 2026-12-14 |
| 286. WRITERS | 4/4 | Shipped v0.133.161.0 (#1536); Railway deploy, PROD backfill and re-measure pending (verification human_needed) | - |

---

_Shipped milestone details: `.planning/MILESTONES.md` + `.planning/milestones/`._
