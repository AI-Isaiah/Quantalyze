# Roadmap: Quantalyze

## Milestones

- ✅ **v1.21 UX — trustworthy, navigable, lean** — Phases 192–206 (shipped 2026-11-13)
- ✅ **v1.20 Backlog Burndown** — Phases 158–191 (shipped 2026-11-06)
- ✅ **v1.19 JOB/RATE** — Phases 143–146, 146.1, 146.2 (shipped 2026-08-20)
- ✅ **v1.18 MT5-VERIFY & founder confirmations** — Phases 155, 155.1, 207–220 (shipped 2026-11-23; 155.2's remaining work, 157 and 221–225 moved to v1.22 2026-11-23, then 221 and 224 to v1.23 by F-10, and 155.2 and 157 to v1.23 2026-11-25)
- ✅ **v1.22 TRUTH — data you can trust** — Phases 222, 223, 225, 226, 227, 229, 231–241, 250–253 (shipped 2026-12-01; 228 and 230 moved to v1.23 2026-11-27)
- ✅ **v1.23 HARDEN — security, alerting, tooling** — Phases 221, 224, 230, 242–249, 254–266 (shipped 2026-12-07; 155.2, 157 and 228 moved to v1.24 by founder ruling 2026-12-06)
- ✅ **v1.24 TIGHTEN — carried debt, venue robustness, ops and upkeep** — Phases 267–270, 272–275, 277–285, 285.1 (shipped 2026-12-19; 155.2, 157, 228, 271, 276 and 286 carried into v1.25 by founder ruling 2026-12-19)
- 🚧 **v1.25 PORTFOLIO — a book with several keys you can trust** — Phases 155.2, 157, 228, 271, 276, 286 (carried from v1.24) and 287–299 (current since 2026-12-19; roadmapped 2026-12-20)
- ✅ **v1.17 MT5 — ingested, wizardable, surfaced** — Phases 147–154, 156 (shipped 2026-08-14)
- ✅ **v1.16 Production Resilience & Reliability** — Phases 140–142 (shipped 2026-08-14)
- Earlier milestones: see "Shipped Milestones" below.

## Phases

<details>
<summary>✅ v1.24 TIGHTEN — carried debt, venue robustness, ops and upkeep (Phases 267–270, 272–275, 277–285, 285.1) — SHIPPED 2026-12-19</summary>

18 phases delivered and verified. Audit `tech_debt`: 44/44 requirements (43 phase-mapped plus PROOF-01), 6/8 integration seams traced and wired, 3/4 flows. The founder ruled the close on 2026-12-19 (relayed by the coordinator): v1.24 closes now, and the six open phases 155.2 LIVEPARITY, 157 FOUNDER-CONFIRM, 228 KEYANSWERS, 271 BALCHG, 276 MT5SERVERLEARN and 286 WRITERS are carried, unchanged, into v1.25 with their 14 requirements. They are carried, not done and not failed; see the v1.25 section below. Full detail: [`milestones/v1.24-ROADMAP.md`](milestones/v1.24-ROADMAP.md), [`milestones/v1.24-MILESTONE-AUDIT.md`](milestones/v1.24-MILESTONE-AUDIT.md), phase directories: `milestones/v1.24-phases/`.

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

16 phases delivered and verified (155, 155.1, 207–220). Audit `passed`: 5/5 requirements (PARITY-01..04, MT5-06), 11/11 integration links, 4/4 flows. Started 2026-08-14, parked 2026-08-20, resumed 2026-11-13. Phase 155.2 LIVEPARITY's remaining work (with MT5-07..10, MT5-15, MT5-GOAL-01), Phase 157 FOUNDER-CONFIRM (with FCONF-01..04) and Phases 221–225 moved to the next milestone by founder rulings on 2026-11-23; 155.2 and 157 are now listed in the v1.25 section below, and their requirement text, with founder decisions D-A..D-E, is carried in [`milestones/v1.18-REQUIREMENTS.md`](milestones/v1.18-REQUIREMENTS.md) under "Carried to the next milestone". The pre-close `audit-open` check still refuses on archived history and was done by hand. Full detail: [`milestones/v1.18-ROADMAP.md`](milestones/v1.18-ROADMAP.md), audit: [`milestones/v1.18-MILESTONE-AUDIT.md`](milestones/v1.18-MILESTONE-AUDIT.md), phase directories: `milestones/v1.18-phases/`.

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
- ✅ **v1.15 — MetaTrader 5: live api_verified account sync** (tag `v1.15`, v0.49.0.0→v0.49.4.0, Phases 134–139, shipped DARK 2026-07-24 + flipped LIVE 2026-07-25; PRs #636 + #637/#640/#641/#642). Self-hosted Wine gateway + `mt5linux` net client → deal-ledger equity reconstruction → the ONE backbone with `api_verified`; √252 traditional; 3-field creds. Prod gateway private+live, Vantage acct <login> soaked green, flags flipped LIVE. Archive: `milestones/v1.15-ROADMAP.md` + `v1.15-REQUIREMENTS.md`. Audit: `v1.15-MILESTONE-AUDIT.md`.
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

🚧 **v1.25 PORTFOLIO — a book with several keys you can trust — CURRENT since 2026-12-19.** v1.24 TIGHTEN closed on 2026-12-19 (audit `tech_debt`, 44/44 requirements, 18/18 phases; archive `milestones/v1.24-*`). v1.25 carries 155.2, 157, 228, 271, 276 and 286 unchanged and adds Phases 287–299, roadmapped 2026-12-20, plus 300 OUTOFWINDOW and 301 UTAMARK, booked 2026-12-20 from Phase 287's findings. See the v1.25 section and its Progress table below.

⛔ **Do not advertise MT5 until Phase 155.2 passes.** Carried from v1.17 and v1.18 and unchanged by the close. No surface, copy or badge advertises MT5 or calls it verified before 155.2 passes (`milestones/v1.18-REQUIREMENTS.md` Out of Scope).

⚠️ **Public repo:** account labels only (MM2, MM3, FX-AI_V). No login, server name, amount, account number or PROD id in tracked text. Raw captures stay in the untracked capture directory.

⭐ **v1.18 MT5-VERIFY & founder confirmations — CLOSED 2026-11-23** (audit `passed`, 5/5 requirements, 16/16 phases), **v1.21 UX — CLOSED 2026-11-13** and **v1.20 Backlog Burndown — CLOSED 2026-11-06.** Their position notes are in [`milestones/v1.18-ROADMAP.md`](milestones/v1.18-ROADMAP.md) as lineage.

## 🚧 Current Milestone: v1.25 PORTFOLIO — a book with several keys you can trust

Started 2026-12-19 at the v1.24 close. Goal: a portfolio (the allocator book on My allocation) with several keys across venues shows correct AUM, performance, holdings and exposure (combined and per key) and risk, and stays correct when a key is removed. Scope: the founder rulings of 2026-12-19 and 2026-12-20, recorded in `REQUIREMENTS.md` as P-1..P-16. Each check is a phase, and what it finds wrong is fixed inside v1.25 (P-1). Venues in scope are OKX, Bybit and MT5. Deribit- and Binance-specific work moves to a later milestone, and a Deribit or Binance key already in a book is still counted under P-3 and is not made worse (P-13).

⭐ **155.2 LIVEPARITY, 157 FOUNDER-CONFIRM, 228 KEYANSWERS, 271 BALCHG, 276 MT5SERVERLEARN and 286 WRITERS moved here from v1.24, 2026-12-19 (founder ruling, relayed by the coordinator: "Close now, carry 6 over (Recommended)").** Their sections, overview bullets and Progress rows below are unchanged; they are carried, not done and not failed. Their 14 requirements (MT5-07..10, MT5-15, MT5-GOAL-01, FCONF-01..04, CONN-02, CONN-04, VROB-05, VDATA-03) are mapped to v1.25 in `REQUIREMENTS.md`, with V-1..V-4 and D-A..D-E; 286 was booked without requirement ids. The pending founder work stays scheduled: the founder session of Monday 2026-12-21, the OKX BTC transfer for 271, and for 286 the next daily recompute, its PROD re-measure and a signed-in factsheet look (Railway was paid on 2026-12-19 and the analytics service serves v0.133.161.3). 157's FCONF-04 rotation still waits for 155.2's last live read. ⭐ **2026-12-20: 286 WRITERS is complete.** The 2026-12-20 daily recompute was its backfill; the PROD re-measure and the signed-in factsheet look were done that day and its verification is `passed` (`286-VERIFICATION.md`, closing readings). The other five carried phases are unchanged.

⭐ **Phases 287–299, roadmapped 2026-12-20.** The 33 new requirements map to 13 phases, split by topic. The founder approved the roadmap on 2026-12-20 and added one requirement (P-17, CSV-01): a strategy in the portfolio is one connected key or one CSV-dailies strategy, so 299 CSVBOOK was added and DESIGN-02 now covers both kinds. 287 BOOKBASELINE measures the founder's real book before anything changes, and 288 BOOKDESIGN's approved UI-SPEC comes before any portfolio screen is built. Both start at once, beside 290 FXRATES and 297 DOLLARREAD, which depend on nothing. 289 BOOKAUM, 292 KEYHOLDINGS and 294 KEYREMOVAL follow the baseline and the design. 291 FXCONVERT and 293 BOOKPERF follow 289. 295 COUNTONCE follows 289, 292 and 294. 299 CSVBOOK follows 288, 289 and 293. 296 BOOKVIEW follows every screen phase, 299 included, because the USD/EUR toggle, the one-strategy and several-strategy reading and the basis-change markers can only be checked across all of them. 298 BOOKUAT, a founder wait, comes last. Rules for every v1.25 phase, from `REQUIREMENTS.md`:
- PROOF-01 is one of its success criteria (re-opened for v1.25 on 2026-12-19, closed again at the v1.25 audit).
- A migration follows the TEST-first lane (V-3). Its PR ships on its own, every review (a clean `migration-reviewer` and `rls-policy-auditor` pass included) happens before the merge, because PROD auto-applies once `apply-test` succeeds, an applied migration is only corrected forward, and a refused `apply-test` is answered by reverting the merge. 294 and 297 carry one; 290 does only if it stores the rates in a table of its own, and 299 only if the book needs a new membership row or table.
- Its ship deletes the `TODOS.md` entries it closed, in the same PR, and names them in its CHANGELOG entry (V-4). Research §8 (`research/v1.25-CODEBASE-RESEARCH.md`) lists the entries each topic may close; read it at plan time, within P-13.
- Checks use the founder's PROD keys, added at Profile → Exchanges in the founder's signed-in admin browser by an agent that never types a credential. Keys are disconnected, not deleted, after a check unless the founder says otherwise (P-2). PROD reads take the marker query first.
- ⛔ **The 155.2 freeze binds any change that moves an MT5 figure (P-12).** Such a change for MM2, MM3 or FX-AI_V merges before 155.2 plan 12's recapture or after plan 14, never in between (`155.2-CONTEXT.md`). P-12 names FX-02 and PERF-03. The research also names the MT5 key-list balance (BAUM-04), the USDT/USDC MT5 holdings poll (FX-05), the annualisation (PERF-02) and the BTC incomplete-day marker (FX-06). Each phase that carries one of these re-reads `155.2-CONTEXT.md` at plan time. The freeze is a merge-window rule, not a dependency.
- 271 BALCHG's unmeasured `ARCHIVE_BALCHG_IS_CCY_AMOUNT` sits under the OKX flows inside the book. If 271 corrects the transfer amounts, the book's OKX flows move, and any book figure read before that deploy is read again after it. 271 is not a dependency of any new phase.
- ⛔ MT5 stays unadvertised until 155.2 passes.

### Phases (PORTFOLIO)

- [ ] **Phase 155.2: LIVEPARITY — on a trading day, our MT5 numbers match the terminal's and the broker's within 1%** - The founder's scripted session on MM2, MM3 and FX-AI_V, Gate A and Gate B per account, every surface the same, every gap fixed at its root or ruled on; after 155, session after the 155.1 deploy
- [ ] **Phase 157: FOUNDER-CONFIRM — the observations only the founder can make are made** - Wizard resume, the amber recomputing block and the four 153.7 copy members seen in a real wizard; the spike password rotated after the live reads and gate 1 re-checked; same sitting as the 155.2 session
- [ ] **Phase 228: KEYANSWERS — a reconnect with a changed password and an orphaned key each get an answer that names the key** - Sibling of 225 on seam S4, right after it: the rotated MT5 password reconnect and the KEY_ORPHANED copy for allocators
- [ ] **Phase 271: BALCHG — the OKX archive transfer amount unit is measured against a real transfer bill** - `ARCHIVE_BALCHG_IS_CCY_AMOUNT` checked on a live bill; kept apart because it waits for a transfer inside the 93-day reach
- [ ] **Phase 276: MT5SERVERLEARN — an MT5 broker server is learned on its first successful validation** - Builds on the 164.6.6.3.6 branch; the founder-run headless-resolution gate passes first
- [x] **Phase 286: WRITERS — the analytics service writes trade metrics and exposure series again** - The writer restoration booked by the 283 founder ruling of 2026-12-09, so the revived factsheet panels carry live figures (completed 2026-12-20)
- [x] **Phase 287: BOOKBASELINE — the founder's real book is measured on every surface before anything changes** - Records only: OKX, Bybit and MT5 keys added through Profile → Exchanges by an agent in the founder's browser, a dated reconciliation table per key and for the book, MT5 credit, funded wallets and identity stamping (completed 2026-12-20)
- [x] **Phase 288: BOOKDESIGN — the portfolio screens have an approved design before any of them is built** - One UI-SPEC under DESIGN.md for every portfolio screen, the USD/EUR toggle and key removal, for a book with one strategy and a book with several; the founder approves it (completed 2026-12-20)
- [x] **Phase 289: BOOKAUM — the book shows one AUM figure made of each key's capital, and its breakdown adds up to it** - The compose's per-key terminals, the per-venue equity rule with the leveraged-perp and no-double-count oracles, the "Not in AUM" list, the key-list balance and the named wallet-only basis; after 287 and 288 (completed 2026-12-30)
- [x] **Phase 290: FXRATES — the ECB euro fixing is stored every day by its own job** - The ECB reference rate refreshed apart from the BTC closes, backfilled from a script, carried over weekends and TARGET holidays with its fixing date; Railway's reach to the ECB host measured first (completed 2026-12-21)
- [ ] **Phase 291: FXCONVERT — every non-USD account counts in USD, and a day without a price or rate is named incomplete** - EUR and BTC accounts converted at derive, EUR fiat and euro stablecoins at the EUR rate, the per-key incomplete day and the AUM headline note; after 289 and 290
- [ ] **Phase 292: KEYHOLDINGS — Holdings shows every live key's positions in USD, per key under the combined exposure** - OKX inverse and BTC-native rows in USD with their unit, USDT and USDC MT5 accounts in the poll, departed keys out of current holdings and the over-time charts; after 287 and 288
- [ ] **Phase 293: BOOKPERF — the book has one performance series, and its risk weighs each key by its capital** - The glance on the composed series, annualisation from the legs, the true factsheet freshness stamp, risk weights from the per-key terminals; after 289
- [ ] **Phase 294: KEYREMOVAL — disconnecting, deleting or reconnecting a key recomputes the book and keeps its history** - The lifecycle RPC migration shipped alone and first, the tombstone delete, the refused delete of a strategy-linked key, then the dialog and the pending-recompute note; after 287 and 288
- [ ] **Phase 295: COUNTONCE — one account is counted once however many keys reach it, and the whole key lifecycle is tested** - Unknown-identity and departed duplicates, a tombstone re-added, and an end-to-end add, disconnect, reconnect and delete test that checks the book after each step; after 289, 292 and 294
- [ ] **Phase 296: BOOKVIEW — every portfolio figure follows a USD/EUR toggle, reads right for one strategy or several, and dates its rule changes** - The toggle across every portfolio screen with a census, each strategy's contribution in a several-strategy book, and the dated basis-change markers; after every screen phase
- [x] **Phase 297: DOLLARREAD — a signed-in user who is neither owner nor allocator cannot read a strategy's dollar figures** - The `authenticated` access scope on `aum` and the three dollar blobs, readers first, a migration shipped on its own; independent of the book work (completed 2026-12-20)
- [ ] **Phase 298: BOOKUAT — the founder confirms the real book against the venues, before and after one key's disconnect** - Founder wait only: the baseline table repeated on the deployed build, one key disconnected and reconnected; last
- [ ] **Phase 299: CSVBOOK — a strategy added from uploaded daily returns is part of the portfolio beside the key-based ones** - P-17: a CSV-dailies strategy in the book's performance, risk and per-strategy breakdown, in AUM where it carries capital, named "no capital figure" where it does not; after 288, 289 and 293, before the founder UAT
- [x] **Phase 300: OUTOFWINDOW — a book's out_of_window_flow untrustworthy verdict is traced to its cause and fixed** - Booked 2026-12-20 from 287 FINDINGS by founder ruling: the blocking reason behind the screen book's "rebuilding" state, traced in code and on PROD and fixed at its cause (completed 2026-12-21)
- [x] **Phase 301: UTAMARK — the Bybit uta_wallet_mismatch mark refusal is traced to its cause and fixed** - Booked 2026-12-20 from 287 FINDINGS by founder ruling: the live Bybit key's nightly mark refused since 2026-11-30, traced against the Bybit v5 wallet docs and fixed at its cause (completed 2026-12-30)
- [ ] **Phase 302: NOCAPDAY — the no-capital omission names its day** - Booked 2026-12-21 from 289's founder ruling q2-backend: the compose writes the exit day on a `nonpositive` key omission, so My allocation's Not in AUM list prints 288's no-capital line for that key instead of nothing; after 289
- [x] **Phase 303: ERASEBOOK — erasing a user also erases their derived book curve** - Booked 2026-12-21 from 294's D-02-2 by founder ruling ("Keep, book a follow-up"): `sanitize_user` also removes the subject's derived allocator book curve, which today survives the erasure; migration-bearing, after 294 (completed 2026-12-30)
- [ ] **Phase 304: SENTRYALERTS — every founder alert reaches the founder through Sentry** - Booked 2026-12-22 from the founder rulings of 2026-12-14 ("I will not use resend", "Sentry is the channel (Recommended)") and 2026-12-22 ("sentry"): the founder-alert email path is removed, each founder alert is one deliberate Sentry event, and an alert Sentry did not take is retried, never counted as delivered
- [ ] **Phase 305: ACCESSLOCK — nobody can read or change another user's data through the database API** - Booked 2026-12-23 from the access review of the same day: what the client database roles can read, write and call directly is limited to what a page or route needs; three PRs, the urgent database-only one first
- [ ] **Phase 309: FLOWCARRY — a book's history outlives the venue's read window** - Booked 2026-12-23 from the 2026-12-22 backlog re-measurement: a Bybit write floor and stored flows carried past the read window (live before 2027-01-22, damage starts 2027-01-23), the OKX marks carve-out dropped, the Binance read gaps closed before the first Binance key, and the `bridge_outcomes` migration on its own
- [ ] **Phase 311: ROLEWALK — what each role sees is true, and every link leads somewhere** - Booked 2026-12-23 from the end-to-end role walk of 2026-12-22 (16 problems): a shared scenario shows its author the same figures as its readers, year-to-date means year-to-date, admin pages are gated on the server, recommendations and links tell the truth, and the app stops promising mail it cannot send
- [x] **Phase 313: FACTSHEETLOOK — the published factsheet is readable and beautiful on phone, tablet, laptop and paper** - Booked 2026-12-23 from the founder's production-readiness review ("Not just working, but beautiful frontend"): charts are drawn at the width they are shown at, a downloaded chart is a complete dated picture, caveats are readable, and the page says what it means in plain words; no figure changes; beside 312 UIKIT, 314 PUBLICFACE and 315 APPPAGES (completed 2026-12-23)
- [ ] **Phase 315: APPPAGES — the signed-in pages work in every state, on a phone too** - Booked 2026-12-23 from the frontend production-readiness review (founder: "Not just working, but beautiful frontend"): the allocator, manager and admin pages; shared components come from 312

### Phase 155.2: LIVEPARITY — on a trading day, our MT5 numbers match the terminal's and the broker's within 1%

**Goal:** On one trading day, with the founder at the terminal, the numbers Quantalyze renders for MM2, MM3 and FX-AI_V are compared with the terminal's and the broker's own figures, and every difference is fixed at its root or ruled on by the founder, until the parity verdict passes on every surface. This is the only phase gate 2 blocks, and the phase whose pass lifts the advertising ban. Research Phase C.
**Requirements**: MT5-07, MT5-08, MT5-09, MT5-10, MT5-15, MT5-GOAL-01
**Depends on:** Phase 155 (dress rehearsal green). The founder session inside this phase also waits on 155.1's reading deployed with a weekday PROD reading row per key; that is a deploy condition, not a completion dependency (see 155.1)
**Plans:** 17/17 plans complete
**UI hint**: no

D-E amended 2026-11-22 (founder): the weekend edge is the Fri 2026-11-20 frozen close, read 2026-11-22 for all three accounts; for that edge only, the Gate B window runs past the 11-19 run day (see `milestones/v1.18-REQUIREMENTS.md` D-E; `REQUIREMENTS.md` was removed at the v1.18 close). ⛔ CORRECTED 2026-11-23: `REQUIREMENTS.md` exists again for v1.22 TRUTH; it carries D-A..D-E again, D-E's 2026-11-22 amendment included, beside the archived copy in `milestones/v1.18-REQUIREMENTS.md`.

**Freeze window (v1.22, roadmap 2026-11-23):** a change that moves MT5 numbers for MM2, MM3 or FX-AI_V merges before plan 12's recapture or after plan 14, never in between, because a merge in between voids plan 13's `computed_at` binding. It binds 225, 229, 234 and 236, and binds 230 and 233 if their fix moves these numbers. The research schedules plan 12's recapture after 225 and 229 deploy, so that their fixes (MM3 no longer publishing MM2's numbers, the `nav_twr.py` gaps) are inside the verdict. Plan 11 waits on the founder's broker statements.

⭐ **Run day 2026-12-01, monthly statements only (founder ruling 2026-11-23; also in `155.2-CONTEXT.md` and `155.2-RULINGS.md`).** Founder (2026-11-23): "I would suggest, we do 155.2 on 1st of december with the new monthly statments only". Gate B's statement oracle is the November 2026 monthly statement per account; plan 12's recapture runs on or after 2026-12-01; plans 11 to 14 are re-planned from the actual statements. The freeze window opens only at plan 12's recapture, so until then number-moving phases (225, 229 and the others it binds) merge freely.

⭐ **Moved to v1.23 HARDEN, 2026-11-25 (founder ruling in chat; recorded here, in both milestone sections, in `155.2-CONTEXT.md` and in `REQUIREMENTS.md`, per the deviation policy).** Founder (2026-11-25): "We will Move 157 and 155.2 into the next milestone". This section moved from v1.22's section with its content unchanged. The freeze window above still binds the v1.22 phases it names until plan 12's recapture actually runs; its "(v1.22, roadmap 2026-11-23)" label records where it was set.

⭐ **Freeze exception for one change, 2026-12-22 (founder ruling in chat; the reason and the effect on plan 12's recapture are in `155.2-CONTEXT.md`, per the deviation policy).** Asked "Whether I can add OKX as a Bitcoin price source before 155.2. I recommend yes", the founder answered "Yes". It covers only the OKX daily-close source in `services/benchmark.py`, which moves BTC closes stored from here on by up to 0.30%. Every other P-12 hold stands.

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
- [x] 155.2-11-PLAN.md — Gate B readings: the worksheet completed from the November broker statements, and a preliminary Gate B dry run
- [x] 155.2-12-PLAN.md — Re-run after the fixes are live and produce the full parity verdict (2026-12-23: all three accounts pass Gate A, Gate B and instant-T; FX-AI_V under a named exception)
- [x] 155.2-13-PLAN.md — Criterion 3: the surfaces in a signed-in browser (read by an agent 2026-12-23, a named deviation the founder accepted on 2026-12-24; the overview page, three rows, was not read)
- [x] 155.2-14-PLAN.md — Founder-only exits: written rulings and the live MT5-GOAL-01 confirmation (2026-12-24: ingest and factsheet confirmed, the scenario step asked again; the phase verification found gaps)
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

### Phase 287: BOOKBASELINE — the founder's real book is measured on every surface before anything changes

**Goal:** Before any v1.25 fix merges, the founder's real book is measured on every surface against each venue's own reading, so that every later fix is judged against real numbers. This phase holds the founder's browser session, so that no fix phase carries a founder wait of its own. It is records only and fixes nothing. The keys are added at Profile → Exchanges in the founder's signed-in admin browser by an agent that never types a credential, and they are disconnected, not deleted, after the checks unless the founder says otherwise (P-2). Venues in scope are OKX, Bybit and MT5 (P-13). A Deribit or Binance key already in the book is read and recorded, never added for this check. The login whose book is checked is named in CONTEXT. A second key on an account that login already holds through a working key gets 409 `KEY_VENUE_ALREADY_CONNECTED` by design; that answer is a recorded check, not a defect. A new key reaches the book at the next nightly derive and holdings poll, so the reading is taken the morning after. PROD reads take the marker query first, one query per call.
**Requirements**: BASE-01, BASE-02, BASE-03
**Depends on:** Nothing

⛔ **DEVIATION 2026-12-20 (founder, "Run it fully yourself"; recorded here and in `287-CONTEXT.md` per the deviation policy).** `REQUIREMENTS.md` P-2's 2026-12-20 note: the baseline "is run by an agent alone, against what each venue last reported to the service; the founder adds no keys and makes no venue check for it, since the PROD books already hold OKX, Bybit and MT5 (USD and BTC) keys." So no key is added in this phase, and criterion 1 is judged on the keys the PROD books already hold. The goal's and criterion 1's "added through Profile → Exchanges by an agent" wording is superseded and kept as lineage. Left unexercised and not claimed: the 409 `KEY_VENUE_ALREADY_CONNECTED` answer and a new key's overnight arrival in the book.

⛔ **DEVIATION 2026-12-20 (planning, privacy; recorded here and in `287-CONTEXT.md`).** Criterion 3's MT5 broker credit is published per key from stored readings only. The broker reports cover only the three parity accounts, so broker-report credit evidence appears in tracked text only as aggregate counts of reports (read, read zero, read nonzero), never per key; the per-key broker verdicts stay in the sealed untracked capture, kept in a durable gitignored directory until the founder has read it. A nonzero broker credit still raises F-9.

**Success Criteria** (what must be TRUE):
1. The founder's book holds keys on OKX, Bybit and MT5, with an MT5 USD account plus a EUR or BTC account where one exists, so that it holds several strategies. Each key was added through Profile → Exchanges by an agent driving the founder's signed-in browser without typing a credential. (BASE-01)
2. A dated reconciliation table, taken before any v1.25 fix merges, records the figure each surface shows (the key-list balance, the AUM or "Allocation equity" figure, Holdings, Overview performance, Overview's risk section at `#risk`, and the factsheet) for each key and for the book, beside the venue's own reading. Each figure is bound to its source column and its `computed_at`. (BASE-02)
3. The same records give each MT5 key's broker credit, the wallets that hold funds on each venue, and whether account identity was stamped before a second key on the same venue was added. A nonzero MT5 credit raises the conditional founder ruling F-9 (`REQUIREMENTS.md` Future Requirements); a zero credit is recorded and asks nothing. (BASE-03)
4. PROOF-01 (V-2): a change made in this phase, rather than recorded, carries a gate that goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. A founder reading or a venue reading is recorded verbatim with its date, and is not itself a gate.
**Plans:** 7/7 plans complete
**UI hint**: no (it observes shipped screens; a wrong figure is a finding for a fix phase, not a new design)

Plans:
**Wave 1**
- [x] 287-01-PLAN.md — Capture protocol: the contract half (labels, citation grammar, non-values, table contract, Rows rule) and the operational half (read-only id-free SQL per stem, screen checklist, docs and broker lists), behind a static SQL gate

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 287-02-PLAN.md — The checks script for checks 1 to 7, each arm proven RED and GREEN by its self-test, including the whole-token names scan and the SHA-strip arms

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 287-03-PLAN.md — Phase agent takes the capture on PROD, the founder's screen and the venue docs (checkpoint); tracer: seal the manifest and carry the screen book's MT5 BTC key to cited table rows

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 287-04-PLAN.md — 287-BASELINE.md per key: capture night, roster and BASE-01 verdict on keys already held, key list and holdings, venue reading, mark and anchor (Parts 0, A, B1, B2)
- [x] 287-06-PLAN.md — 287-BASE03.md: MT5 credit per key from stored readings with an all-MT5 aggregate, aggregate-only broker and venue-doc readings, funded wallets per OKX and Bybit key, identity stamping per book and venue

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 287-05-PLAN.md — 287-BASELINE.md per book and screen: per-book reconciliation (curve, anchors, trust, Allocation equity) and the screen book's surfaces (Parts C, D)

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 287-07-PLAN.md — 287-FINDINGS.md: findings routed to 289 to 295 and 298, F-9 and uncovered-credit founder questions, hypothesis verdicts; all checks, negative control and diff scope recorded verbatim

### Phase 288: BOOKDESIGN — the portfolio screens have an approved design before any of them is built

**Goal:** The portfolio screens get one designed layout, written as a UI-SPEC under `DESIGN.md`, and the founder approves it before any of them is built (P-16). The spec covers the AUM headline with its as-of date and incomplete-day note, the per-key breakdown and its "Not in AUM" list, the book's performance, Holdings with exposure per key under the combined exposure, the risk section on Overview (`#risk`; there is no Risk tab), the USD/EUR toggle, the basis-change markers, and key removal: the delete dialog, the include switch and the note saying when the recomputed figures will appear. Every screen is specified for a book with one strategy and for a book with several, and with several, each strategy's contribution to AUM, performance and exposure has a place. What a "strategy" is on the book was ruled by the founder at roadmap approval (P-17, 2026-12-20): one connected key or one CSV-dailies strategy, a strategy whose daily returns were uploaded as CSV because its venue has no API or FIX bridge. The spec covers both kinds. The EUR view is settled (founder 2026-12-20, "Everything in EUR", P-15): it restates the money amounts at the P-4 rate AND recomputes returns and risk on the EUR-valued series, so EUR/USD moves show in performance. The screen phases 289, 291, 292, 293, 294, 296 and 299 build to this spec, and their own UI design step starts from it instead of designing again. DESIGN-02, the built behaviour, is owned by 296.
**Requirements**: DESIGN-01
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. A UI-SPEC that uses `DESIGN.md`'s tokens, type and spacing covers every portfolio screen the goal lists, and names for each figure the stored field it reads. (DESIGN-01)
2. Every screen in the spec has a one-strategy state and a several-strategy state, where a strategy is a connected key or a CSV-dailies strategy (P-17). In the several-strategy state, each strategy's contribution to AUM, performance and exposure has a named place, and the spec shows how a CSV-dailies strategy reads where it has no capital figure ("no capital figure") or no holdings. (DESIGN-01)
3. The spec states how each figure reads in USD and in EUR, how an incomplete day and a basis-change date read, and the empty or refused state each screen shows instead of a made-up zero. (DESIGN-01)
4. The founder approves the spec, and the approval is recorded verbatim with its date before any screen phase executes a plan that builds UI. (DESIGN-01)
5. PROOF-01 (V-2): a gate this phase adds goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. The founder's approval is recorded verbatim with its date, and is not itself a gate.
**Plans:** 0/0 plans complete
**UI hint**: yes

Plans:
- [ ] TBD — plans not listed yet

### Phase 289: BOOKAUM — the book shows one AUM figure made of each key's capital, and its breakdown adds up to it

**Goal:** The allocator sees one AUM figure on My allocation, and it is the book equity curve's last point: the sum of each key's account equity in USD, that is balance plus unrealised PnL counted once, never the notional of a derivative position (P-3). The per-key breakdown comes from the same compose run that writes the curve, with the sum asserted before the row is written, so it adds up exactly. Holdings become exposure only, and the holdings sum ("Allocation equity", `bookEquityUsd`) stops standing as AUM; this reopens WINDOWS #66 under the founder's AUM ruling. The per-venue rule names each venue's equity field and whether it already includes unrealised PnL (MT5 equity, OKX `totalEq`, Bybit `totalEquity`), and both AUM and the breakdown read it. A Deribit or Binance key already in a book is still counted under P-3 and is not made worse (P-13). The compose change ships before the TypeScript reader, because the payload fields are additive. Built to the 288 UI-SPEC.
**Requirements**: BAUM-01, BAUM-02, BAUM-03, BAUM-04, BAUM-05, EXPO-02
**Depends on:** Phase 287, Phase 288
**155.2 freeze:** BAUM-04 moves the MT5 key-list balance, an MT5 figure. Re-read `155.2-CONTEXT.md` at plan time and merge that change outside the window.
**Founder ruling 2026-12-20 (287 FINDINGS Q1):** "Yes, store it (Recommended)". This phase adds the MT5 `account_info` credit field to the stored MT5 reading (the holdings poll's raw payload) for every MT5 key, so MT5 credit is measured directly rather than inferred from days where equity equals balance (287 FIND-13). Storing the field moves no displayed MT5 figure by itself; any use of it in AUM is an MT5-moving change under the 155.2 freeze above.
**Success Criteria** (what must be TRUE):
1. My allocation shows one AUM figure equal to the book equity curve's last point, stamped with the compose's `computed_at` and each key's priced-through date, never `last_sync_at` or the page's load time. No holdings or exposure sum feeds it. (BAUM-01, EXPO-02)
2. Each key's contribution on OKX, Bybit and MT5 is its balance plus unrealised PnL in USD, counted once, taken from the venue's equity field where that field already includes unrealised PnL. An oracle test with a leveraged perp whose notional is far above the account's equity leaves AUM equal to equity, and a second oracle test proves unrealised PnL is never counted twice. (BAUM-02, EXPO-02)
3. A per-key AUM breakdown sums exactly to AUM and has a row for a key with no holdings rows. Departed and excluded keys appear in a separate "Not in AUM" list, each with its reason. The breakdown reads as the UI-SPEC lays out for a one-strategy and a several-strategy book. (BAUM-03)
4. On Profile → Exchanges, each key's balance agrees with its contribution to the book and carries its date; the research reading of MT5 keys whose key-list balance disagrees with the book is re-measured first. A key whose unrealised-PnL read failed shows its AUM basis by name, never a silent wallet-only figure. (BAUM-04, BAUM-05)
5. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 13/13 plans complete
**UI hint**: yes

Plans:
- [x] 289-01-PLAN.md — backend: per-key terminals in the equity_curve payload, the sum asserted before the write, and key_omissions (BAUM-01, BAUM-03, EXPO-02)
- [x] 289-02-PLAN.md — backend: each key's AUM basis and reading day from the final anchor arm, carried into its terminal (BAUM-05, BAUM-02)
- [x] 289-03-PLAN.md — backend: the BAUM-02 oracles through the real OKX, Bybit and MT5 reads (leveraged perp, PnL counted once) (BAUM-02, EXPO-02)
- [x] 289-04-PLAN.md — backend: the MT5 credit field stored in the holdings raw payload, read by nothing (BAUM-02)
- [x] 289-05-PLAN.md — UI: the S1 AUM row from the curve's last point and the G1 Strategies cell (BAUM-01, EXPO-02)
- [x] 289-06-PLAN.md — UI: S2 AUM by strategy with Priced through and the wallet-only caption (BAUM-03, BAUM-05)
- [x] 289-07-PLAN.md — UI: S2 line 2 (venue, unit, feeds) and the seeded reflow and axe fixtures (BAUM-03)
- [x] 289-08-PLAN.md — UI: S3 Not in AUM, and the G7 move of the shipped unpriced and failing-key lines (BAUM-03)
- [x] 289-09-PLAN.md — UI: G5, the Add allocation flow sizes against AUM (EXPO-02)
- [x] 289-10-PLAN.md — UI: G2 Positions header and G4 dust rule on AUM (EXPO-02)
- [x] 289-11-PLAN.md — UI: S9, the key-list balance from the per-key terminal and the basis line (BAUM-04, BAUM-05)
- [x] 289-12-PLAN.md — UI: founder rulings on the S1 glossary copy, OI-8 and OI-1, then bookEquityUsd removed (founder checkpoint)
- [x] 289-13-PLAN.md — UI: founder rulings on S2, S3 and S9 open items (founder checkpoint)

### Phase 290: FXRATES — the ECB euro fixing is stored every day by its own job

**Goal:** The ECB EUR/USD reference fixing (`EXR.D.USD.EUR.SP00.A`) is stored every day by its own refresh job, with its history backfilled, following P-4. The job is kept apart from the BTC close refresh, so an FX failure pages as FX. The history comes from a script, never seeded in a migration. A day's rate is the latest fixing at or before it, carried over weekends and TARGET holidays and stamped with its own fixing date. A day is incomplete only when no fixing is younger than about 4 days or the fetch failed, and there is never a $1 fallback. Frankfurter pinned to `providers=ecb` is the fallback reader. Railway's reach to the ECB host is unmeasured, so it is measured first. It is a phase of its own because it moves no figure, depends on nothing, and both 291 and 296 need it. A paid or keyed FX API is out of scope. If the plan stores the rates in a new table instead of as `benchmark_prices` rows, that is a migration under V-3.
**Requirements**: FX-01
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. A daily refresh job of its own stores each new ECB fixing with its fixing date, and a failed refresh raises an alert that names FX, separate from the BTC refresh. Railway's reach to the ECB host is measured and recorded before the job is relied on. (FX-01)
2. The backfilled history matches the ECB series value for value on sampled days, and an ECB row with no observation is stored as absent, never as 0. (FX-01)
3. The rate read for a day returns the latest fixing at or before it, with that fixing's date. Tests cover a weekend, a TARGET holiday, a gap longer than the limit (named incomplete, never carried) and the quote orientation (USD per 1 EUR). (FX-01)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 4/4 plans complete
**UI hint**: no

Plans:
**Wave 1**
- [x] 290-01-PLAN.md — Tracer and refresh chain (wave 1): `services/fx_rates.py` and `POST /api/fx-refresh` fetch the ECB fixing (Frankfurter `providers=ecb` as fallback), store it insert-only as `benchmark_prices` EUR rows, and answer 200 only from a read-back that gives yesterday a rate; `FX_REFRESH_FAILED` on every other arm

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 290-02-PLAN.md — The read rule from the table (wave 2): newest fixing at or before the day, at most 4 days, with its fixing date, else named missing; oracle on real weekend, Easter and Christmas calendars
- [x] 290-03-PLAN.md — The FX cron and its alarm (wave 2): `/api/cron/refresh-fx` at 00:20Z through the seam key `fx-refresh`, Sentry tag `cron.refresh-fx`, every roster pin, and the service-deadline margin pin
- [x] 290-04-PLAN.md — The history backfill script (wave 2): per-year ECB windows from 1999 with Frankfurter fallback, all-rows Decimal read-back, empty observations proven absent; the PROD run is handed to the main session after deploy

**Cross-cutting constraints:** <!-- gsd:generated -->
- PROOF-01: every gate this plan adds went RED on a neutered byte copy with its named arm first, was restored with cp and cmp, and went GREEN; the records are verbatim in the SUMMARY

### Phase 291: FXCONVERT — every non-USD account counts in USD, and a day without a price or rate is named incomplete

**Goal:** A non-USD account counts in the book in USD. A EUR-denominated MT5 or exchange account converts at the ECB fixing (P-4), a BTC-denominated one at the stored daily BTC close (P-14), and EUR fiat and euro stablecoins (EURC, EURI) on exchanges at the EUR rate, never $1. Conversion happens at derive time, in the existing native-to-USD path generalised from BTC to any priced unit, and any carry lives only in the rate read, never in the converter. A day on which one key lacks a price or a rate is marked incomplete for that key and that day only, naming the key. The AUM headline says so when the latest day is affected, and the book is never put into "rebuilding" (P-9). Stored past NAV marks are not rewritten (P-7); 296 marks the dates the new rules apply from. EURR and the other Deribit- and Binance-specific holdings are out (P-13). Built to the 288 UI-SPEC.
**Requirements**: FX-02, FX-03, FX-06
**Depends on:** Phase 287, Phase 288, Phase 289, Phase 290
**155.2 freeze:** FX-02 (named by P-12) and the BTC incomplete-day marker move MT5 figures. Re-read `155.2-CONTEXT.md` at plan time and merge those changes outside the window.
**Success Criteria** (what must be TRUE):
1. A EUR- or BTC-denominated MT5 or exchange account counts in USD at the day's rate in AUM, in the book's performance and in its risk, and leaves the "Not in AUM" list. An oracle test pins the conversion and proves that OKX `totalEq`, already in USD, is not converted twice. (FX-02)
2. EUR fiat, EURC and EURI balances on exchanges are valued at the day's EUR rate, in the book and in holdings, never as $1, with a test that fails first on today's code. (FX-03)
3. A day with a missing price or rate for one key is marked incomplete for that key and that day only, naming the key. When the latest day is affected the AUM headline says so; no other day or key changes, and the book never enters "rebuilding". Tests cover a missing EUR rate and a missing BTC close. (FX-06)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 12/14 plans executed
**UI hint**: yes

Plans:
- [x] 291-01-PLAN.md — PR-A: the converter generalised to any priced unit, a per-unit price registry (BTC, EUR), the stamped pricing twin, EUR oracle cases
- [x] 291-02-PLAN.md — PR-A: EUR fiat, EURC and EURI valued at the ECB rate in the exchange holdings poll, never $1
- [x] 291-03-PLAN.md — PR-A: euro formatters and the Holdings value basis for a euro row
- [x] 291-04-PLAN.md — PR-A: euro balances in the reconstruct anchor and flow index; OKX totalEq not converted twice
- [x] 291-05-PLAN.md — PR-A: the per-key missing input reaches the page by name; EUR history line; carry constant pinned to Python
- [x] 291-06-PLAN.md — PR-A: Bybit euro balances in the derive anchor at the ECB rate, BTC derive unchanged
- [x] 291-07-PLAN.md — PR-B (held, P-12): the MT5 key-mode derive prices each native unit from the registry
- [x] 291-08-PLAN.md — PR-B (held, P-12): a EUR MT5 account in the holdings poll at the ECB rate
- [x] 291-09-PLAN.md — PR-B (held, P-12): Profile and departed-history copy for a EUR key; the R-8 pin
- [x] 291-10-PLAN.md — PR-B (held, P-12): EUR nav marks with the fixing date; the compose `input` writer
- [x] 291-11-PLAN.md — PR-B (held, P-12): native terminal fields; hand-summed mixed-book oracle
- [x] 291-12-PLAN.md — PR-B (held, P-12): EUR becomes an MT5 account unit, with the strategy-mode refusal kept
- [ ] 291-13-PLAN.md — PR-UI (after 289's UI merges): the S1 incomplete-day line grouped by input and day; G8
- [ ] 291-14-PLAN.md — PR-UI (after 289's UI merges): the S2 native amount and rate caption; incomplete key row

**Cross-cutting constraints:** <!-- gsd:generated -->
- PROOF-01 (V-2): every gate added here went RED on a neutered byte copy with its named arm, restored with cp and cmp, then GREEN; records verbatim in the SUMMARY

### Phase 292: KEYHOLDINGS — Holdings shows every live key's positions in USD, per key under the combined exposure

**Goal:** Holdings shows only the live keys' current positions, every value in USD, with exposure per key under the combined exposure (P-11). OKX coin-margined (inverse) positions and BTC-native keys' rows are valued in USD and carry their quantity unit, never a coin amount in a USD column. MT5 accounts denominated in USDT or USDC are included in the holdings poll. A departed key's rows leave current holdings and exposure, and the over-time charts follow the same rule through one shared supersession helper; revoked-key rows stay reachable behind the existing "Show revoked-key holdings" toggle. Capital and exposure stay in separate columns, and no exposure figure feeds AUM (289). OKX and MT5 work reads the venue API docs, the OKX positions doc included, per the standing founder rule. Built to the 288 UI-SPEC.
**Requirements**: FX-04, FX-05, EXPO-01, EXPO-04
**Depends on:** Phase 287, Phase 288
**155.2 freeze:** the USDT/USDC MT5 holdings poll (FX-05) moves MT5 holdings figures. Re-read `155.2-CONTEXT.md` at plan time and merge that change outside the window.
**Success Criteria** (what must be TRUE):
1. The Holdings tab shows each live key's exposure, per key, under the combined exposure, and reads as the UI-SPEC lays out for a one-strategy and a several-strategy book. (EXPO-01)
2. An OKX coin-margined position and a BTC-native key's rows carry USD values and their quantity unit, and a fixture for an inverse swap fails first on today's code. (FX-04)
3. An MT5 account denominated in USDT or USDC appears in the holdings poll with its USD value. (FX-05)
4. A departed key's holdings count in neither current holdings nor exposure, and the over-time charts apply the same rule; a test with a revoked key's old rows fails first on today's code. (EXPO-04)
5. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 0 plans
**UI hint**: yes

Plans:
- [ ] TBD — plans not listed yet

### Phase 293: BOOKPERF — the book has one performance series, and its risk weighs each key by its capital

**Goal:** The allocator sees one performance series for the book: the Overview glance reads the same composed series as the factsheet, instead of a TypeScript blend weighted by current holdings. Annualisation follows the legs under the house convention: risk on 365 if any leg is crypto, 252 for a pure MT5 book. The factsheet's freshness stamp is the time the book was actually computed, never the page's load time. The risk decomposition and correlation in Overview's risk section weigh each key by its USD level in the book (289's per-key terminals), so a key with no holdings rows is weighted by its capital, not 0. The money-weighted and Modified Dietz scalars stay unpublished (Future Requirements). Built to the 288 UI-SPEC, including each strategy's contribution to the book's return in a several-strategy book.
**Requirements**: PERF-01, PERF-02, PERF-03, EXPO-03
**Depends on:** Phase 287, Phase 288, Phase 289
**155.2 freeze:** PERF-03 is named by P-12, and the annualisation change (PERF-02) is checked against it too. Re-read `155.2-CONTEXT.md` at plan time and merge those changes outside the window.
**Success Criteria** (what must be TRUE):
1. The Overview glance and the factsheet show the same book return from one stored series, and a test fails if either reads another engine. In a several-strategy book each strategy's contribution to that return is shown as the UI-SPEC lays out. (PERF-01)
2. A book with any crypto leg annualises its risk figures on 365 and a pure MT5 book on 252, derived from the legs and never from a literal, with a test for each. (PERF-02)
3. The factsheet's freshness stamp shows the book's compute time; when no compute time exists it says so instead of showing the load time. (PERF-03)
4. Risk decomposition and correlation weigh each key by its USD level in the book, so a key with capital and no holdings rows gets its capital weight, with a test that fails first on today's code. (EXPO-03)
5. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 9/9 plans executed
**UI hint**: yes

Plans:
**Wave 1** *(executable now; PR-A, not held)*
- [x] 293-01-PLAN.md — Python compose stores Carino-linked `key_contributions` and the `return_legs` roster on every payload; `returns`/`curve` byte-identical
- [x] 293-02-PLAN.md — pure TS helpers: `bookGlanceFigures` (glance figures from one FactsheetPayload) and `bookAssetClass` (leg-derived risk clock)

**Wave 2** *(blocked on Wave 1 completion; PR-A, not held)*
- [x] 293-03-PLAN.md — defensive readers `readKeyContributions` / `readReturnLegs` and the Python-to-TS literal pin

**Wave 3** *(shipped 2026-12-24 in #1618, v0.133.162.150)*
- [x] 293-04-PLAN.md — PR-B: payload `bookAssetClass` + `keyContributions`; builder and AlphaBeta on the leg clock; factsheet stamp from `derivedCurveComputedAt`

**Wave 4** *(shipped 2026-12-24 in #1618, v0.133.162.150)*
- [x] 293-05-PLAN.md — PR-B: glance YTD TWR, Sharpe, Max DD 12m from the one FactsheetPayload; S2 Total Return YTD = glance
- [x] 293-07-PLAN.md — PR-C: risk decomposition weighted by capital share from key terminals, weight table, pending state

**Wave 5** *(shipped 2026-12-24 in #1618, v0.133.162.150)*
- [x] 293-06-PLAN.md — PR-B: S4 caption with the compute time, `· USD` eyebrows and the Risk stamp
- [x] 293-08-PLAN.md — PR-C: decomposition and correlation key sets by S2 membership, exclusion lines, one-strategy correlation caption

**Wave 6** *(shipped 2026-12-24 in #1618, v0.133.162.150)*
- [x] 293-09-PLAN.md — PR-D: S2 Contribution YTD column, Total = glance YTD TWR, departed-keys caption

### Phase 294: KEYREMOVAL — disconnecting, deleting or reconnecting a key recomputes the book and keeps its history

**Goal:** Disconnecting, deleting or reconnecting a key recomputes the book, and the page says when the new figures will appear. A delete removes the credentials and keeps the key's history as a tombstone (P-10). The 2026-09-25 default stays: an unknown-identity key's history is excluded, and the delete dialog says so and offers the existing include switch. Deleting a key still linked to a strategy is refused with a message naming the strategy, and disconnect stays available. The recompute is enqueued inside the lifecycle RPCs, never by a trigger, because the worker also writes `api_keys`, so this phase carries a migration. The migration ships as its own PR, first, with clean `migration-reviewer` and `rls-policy-auditor` passes before the merge (V-3), and every `CREATE OR REPLACE` is re-based on the newest definition across all migrations. The app PR (the dialog copy, the tombstone in the key list, the compose re-reading the lifecycle columns) follows the PROD apply. The reconnect path builds on what 228 KEYANSWERS shipped. Built to the 288 UI-SPEC.
**Requirements**: KEY-01, KEY-02, KEY-03
**Depends on:** Phase 287, Phase 288
**Success Criteria** (what must be TRUE):
1. After a disconnect, a delete or a reconnect on Profile → Exchanges, the book is recomputed without waiting for the nightly run, and the page says when the new figures will appear. A SQL gate proves each lifecycle RPC enqueues the recompute in its own transaction. (KEY-01)
2. A delete removes the key's credentials and keeps its history in the book. The dialog says so, says that an unknown-identity key's history is excluded by default, and offers the existing include switch. (KEY-02)
3. Deleting a key still linked to a strategy is refused with a message naming the strategy, and disconnect stays available on that key. (KEY-03)
4. The migration ships as its own PR, first, with `migration-reviewer` and `rls-policy-auditor` both clean before the merge, because PROD auto-applies once `apply-test` succeeds. The app PR merges only after the PROD apply, and the baseline is re-dumped after it.
5. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
**Plans:** 15 plans
**UI hint**: yes

Plans:
- [x] 294-01-PLAN.md — PR-1 (migration): a disconnect enqueues the book recompute in its own transaction
- [x] 294-02-PLAN.md — PR-1: a delete becomes a tombstone; the credentials are wiped and the history stays
- [x] 294-03-PLAN.md — PR-1: the delete of a strategy-linked key is refused; nothing links a strategy to a tombstone
- [x] 294-04-PLAN.md — PR-1: a reconnect recomputes the book; the owner-scoped recompute status read
- [x] 294-05-PLAN.md — PR-1: the two draft sweeps keep a key's book history
- [x] 294-06-PLAN.md — PR-1: the existing delete gates agree with the tombstone
- [x] 294-07-PLAN.md — PR-1: function snapshots, drift-gate ratchets, body acknowledgements, the manual rollback
- [x] 294-08-PLAN.md — PR-1: the censuses the gates move, and the pre-open checks
- [x] 294-09-PLAN.md — PR-2: the app's key readers and types see the tombstone and the reconnect stamp
- [x] 294-10-PLAN.md — PR-2: the compose re-reads the lifecycle columns before every save and records the watermark
- [x] 294-11-PLAN.md — PR-2: the recompute-state reader, the pending-note rule and the pinned schedule constant
- [x] 294-12-PLAN.md — PR-2: rotate-secret refuses a deleted key, the manager key list hides it, feeds parity with SQL
- [x] 294-13-PLAN.md — PR-3 (built, not opened): the pending-recompute note on Overview and Holdings
- [x] 294-14-PLAN.md — PR-3 (built, not opened): the removal dialog, the include switch and the named refusal
- [x] 294-15-PLAN.md — PR-3 (built, not opened): the note and the tombstone row on Profile → Exchanges, axe and reflow

### Phase 295: COUNTONCE — one account is counted once however many keys reach it, and the whole key lifecycle is tested

**Goal:** One account behind several keys is counted once in AUM, holdings and exposure, including departed keys with unknown identity and a key deleted and then re-added. The same account in different users' books is intended and is never deduplicated across users. The whole key lifecycle gets an end-to-end test that checks the book after each step, on fixture keys in a test lane, never the founder's PROD keys. It follows 294, because the tombstone and the recompute must exist, and 289 and 292, because it checks their figures.
**Requirements**: KEY-04, KEY-05
**Depends on:** Phase 289, Phase 292, Phase 294
**Success Criteria** (what must be TRUE):
1. In one user's book, two keys on one account (two live keys, a live and a departed key, or departed unknown-identity keys) count once in AUM, holdings and exposure. A suspected unknown-identity duplicate is counted once and appears, with its reason, in the "Not in AUM" list (289) instead of being summed. A fixture of the measured double count fails first on today's code. Keys on one account in different users' books each still count in their own book. (KEY-04)
2. A deleted key re-added on the same account counts once, and the account identity check sees the departed key. (KEY-04)
3. An end-to-end test adds a key, disconnects it, reconnects it and deletes it, and checks the book's AUM, breakdown and holdings after each step. (KEY-05)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
**Plans:** 0 plans
**UI hint**: no

Plans:
- [ ] TBD — plans not listed yet

### Phase 296: BOOKVIEW — every portfolio figure follows a USD/EUR toggle, reads right for one strategy or several, and dates its rule changes

**Goal:** Every figure on the portfolio screens (AUM and its breakdown, performance, holdings, exposure and risk) follows a USD/EUR toggle, converted at the P-4 rate (P-15). The book reads correctly with one strategy and with several, and with several, each strategy's contribution to AUM, performance and exposure is visible. Each rule change this milestone made (the AUM basis in 289, the EUR and BTC conversion in 291, and the Bybit rule from 301 that counts a held BTC balance in the key's wallet at the stored daily BTC close and states its open profit without Bybit's collateral haircut) is shown on the book as a dated basis-change marker, because stored past days are not rewritten (P-7). Each of these three requirements can only be checked across every screen, so this phase comes after every screen phase. Each screen phase builds its own screen's one-strategy and several-strategy states to the 288 UI-SPEC; this phase checks them together and builds whatever the spec places across screens.
**Requirements**: FX-07, FX-08, DESIGN-02
**Depends on:** Phase 288, Phase 289, Phase 290, Phase 291, Phase 292, Phase 293, Phase 294, Phase 299, Phase 301
**Success Criteria** (what must be TRUE):
1. The allocator toggles the portfolio between USD and EUR, and every figure on the portfolio screens follows the toggle at the P-4 rate, on the basis the founder ruled at 288's discuss step. A census test fails on any portfolio figure that bypasses the toggle. (FX-08)
2. The book shows a dated basis-change marker for the AUM basis, for the EUR and BTC conversion rules, and for the Bybit BTC-in-anchor rule, each naming the date its rule applies from, while past days keep their stored values. The Bybit date is read from the allocator's allocator_equity_derived row of kind basis_change:bybit_btc_in_anchor (from_mark_day, written by 301); the rule applies only to an allocation that holds a Bybit key. (FX-07)
3. A book with one strategy and a book with several each render every portfolio screen as the approved UI-SPEC lays out, with key-based and CSV-dailies strategies both covered (P-17). With several, each strategy's contribution to AUM, performance and exposure is visible and adds up to the book's figure, and a strategy with no capital figure or no holdings is named as such, never dropped. (DESIGN-02)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 0 plans
**UI hint**: yes

Plans:
- [ ] TBD — plans not listed yet

### Phase 297: DOLLARREAD — a signed-in user who is neither owner nor allocator cannot read a strategy's dollar figures

**Goal:** A signed-in user who is neither the owner nor an allocator cannot read a published strategy's `aum` or its three dollar-valued analytics blobs (`trade_metrics`, `volume_metrics`, `exposure_metrics`), while the owner and an allocator still can, as 194 D-22 says. Phase 285.1 revoked only `anon`'s reads; `authenticated` keeps them, and signing up is public. This phase closes `[285.1-AUTHENTICATED-DOLLAR-READ]`, and `[285.1-CENSUS-ALIAS-BLOB]` too if it touches `src/lib/anon-strategies-projection.test.ts` (that entry's owner rule). It is independent of the book work, so it runs in parallel. It carries a migration, so it follows V-3 and the 285.1 readers-first order.
**Requirements**: DOLLAR-01
**Depends on:** Nothing
**Founder ruling 2026-12-20:** "Admins may see AUM", scoped to "Match queue only (Recommended)": the admin match queue keeps reading AUM through the service role, an override of Phase 194 D-12 for that queue only; D-12 stands everywhere else. Recorded verbatim in `297-CONTEXT.md`.
**Success Criteria** (what must be TRUE):
1. Every signed-in reader of `strategies.aum` and of the three dollar blobs is checked and changed first, so the access change breaks no surface the owner or an allocator uses. (DOLLAR-01)
2. A signed-in user who is neither the owner nor an allocator is refused `aum` and each of the three blobs, while the owner and an allocator still read them, and a SQL gate proves both sides. (DOLLAR-01)
3. The migration ships as its own PR with `migration-reviewer` and `rls-policy-auditor` both clean before the merge. Tracked text names the request shapes at class level only, never as a working exploit.
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
**Plans:** 17/17 plans complete
**UI hint**: no

Plans:
**Wave 1**
- [x] 297-01-PLAN.md — PR-1: the gated read `read_strategy_dollar_figures` migration, its functions snapshot and types entry, proven on the local stack

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 297-02-PLAN.md — PR-1: the SQL gate for both sides of the rule and the rollback

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 297-03-PLAN.md — PR-1: the 54-row persona parity arm

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 297-04-PLAN.md — PR-1: census moves by measurement and pre-open checks

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 297-05-PLAN.md — PR-1 close-out: the function's posture read on PROD after the apply
- [x] 297-06-PLAN.md — PR-2: the reader helper, Discovery reads AUM through the gated read, the live probe

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 297-07-PLAN.md — PR-2: the edit page and My Strategies read AUM through the gated read
- [x] 297-08-PLAN.md — PR-2: the wizard draft and the draft route read AUM through the gated read
- [x] 297-09-PLAN.md — PR-2: Compare's explicit list and the two dead readers narrowed

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 297-10-PLAN.md — PR-2: the census alias, cast and embed fix, the standing signed-in census, the parity test

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 297-11-PLAN.md — PR-2: the owner round trip and the simulated PR-3 revoke on the local stack, pre-open checks

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 297-12-PLAN.md — PR-2 close-out: READY on production and no signed-in dollar-read failure

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 297-13-PLAN.md — PR-3: the `authenticated` grant-change migration, proven on the local stack and the pg-lane

**Wave 11** *(blocked on Wave 10 completion)*
- [x] 297-14-PLAN.md — PR-3: the SQL gate for the refusal, the column sweep and the gated paths, and the rollback

**Wave 12** *(blocked on Wave 11 completion)*
- [x] 297-15-PLAN.md — PR-3: the three anon-grant gate arms rewritten, the corpus green with PR-3 replayed

**Wave 13** *(blocked on Wave 12 completion)*
- [x] 297-16-PLAN.md — PR-3: census moves by measurement, PROD's ACL re-read and pre-open checks

**Wave 14** *(blocked on Wave 13 completion)*
- [x] 297-17-PLAN.md — PR-3 close-out: the grant shape read on PROD after the apply, both 285.1 TODOS entries closed

### Phase 298: BOOKUAT — the founder confirms the real book against the venues, before and after one key's disconnect

**Goal:** On the deployed build (Vercel and Railway), the founder repeats 287's reconciliation table on the real book and confirms that its AUM, performance, holdings, exposure and risk match the venues, then disconnects one key, checks the book's next figures and reconnects it. This phase is a founder wait only, so that it holds no agent work. An agent may drive the founder's signed-in browser and never types a credential (P-2). If 271 has corrected the OKX transfer amounts by then, the readings are taken after that deploy; if 271 is still open, the record says that the book's OKX flows rest on its unmeasured assumption.
**Requirements**: UAT-01
**Depends on:** Phase 287, Phase 288, Phase 289, Phase 290, Phase 291, Phase 292, Phase 293, Phase 294, Phase 295, Phase 296, Phase 299
**Success Criteria** (what must be TRUE):
1. On the deployed build, the founder's reading of the real book's AUM, performance, holdings, exposure and risk matches each venue's own reading. It is recorded beside 287's table with its date and the deployed commit. (UAT-01)
2. After one key is disconnected, the book's figures change when the page said they would, and after the key is reconnected they match the venues again. (UAT-01)
3. Every mismatch the founder finds is fixed in a named phase or ruled on by the founder in writing; none is closed by loosening a check.
4. PROOF-01 (V-2): a change made in this phase, rather than routed, carries a gate that goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. A founder observation is recorded verbatim with its date, and is not itself a gate.
**Plans:** 0 plans
**UI hint**: no (it observes the shipped screens)

Plans:
- [ ] TBD — plans not listed yet

### Phase 299: CSVBOOK — a strategy added from uploaded daily returns is part of the portfolio beside the key-based ones

**Goal:** A strategy in the portfolio is one connected key or one CSV-dailies strategy (P-17, founder 2026-12-20). The CSV route is how a strategy on a venue with no API or FIX bridge, another exchange for instance, reaches the book. A CSV-dailies strategy counts in the book's performance, its risk and the per-strategy breakdown. It counts in AUM where it carries a capital figure; where it carries none, the breakdown names it "no capital figure" instead of dropping it, and no capital figure is ever invented. Whether an allocator book can hold a CSV-dailies strategy today is verified at plan time: `csv_daily_returns` carries `strategy_id` XOR `api_key_id`, and the book today is the allocator's `api_keys` rows (research §0). How a CSV-dailies strategy with no capital figure is weighted in the book's composed return and its risk is a founder ruling at plan time, because the book weighs each leg by its prior-day USD level. The compose's existing per-key arithmetic stays byte-identical, with its parity suites unchanged. If the book needs a new membership row or table, that is a migration under V-3. Booked at the founder's roadmap approval on 2026-12-20. Built to the 288 UI-SPEC.
**Requirements**: CSV-01
**Depends on:** Phase 288, Phase 289, Phase 293
**Success Criteria** (what must be TRUE):
1. A book holding key-based strategies and a CSV-dailies strategy shows the CSV strategy in the book's performance series, in its risk figures and in the per-strategy breakdown, as the UI-SPEC lays out. A test with a CSV-dailies leg goes RED on today's code, unless the plan-time reading records that the book already holds one. (CSV-01)
2. A CSV-dailies strategy that carries a capital figure counts in AUM, and the per-strategy breakdown still sums exactly to AUM. One that carries none appears in the breakdown as "no capital figure", never dropped and never given an invented value. (CSV-01)
3. The book's annualisation counts the CSV leg by its stated asset class under PERF-02, and an unknown class counts as crypto under the house convention, with a test for each. (CSV-01)
4. PROOF-01 (V-2): every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
**Plans:** 0 plans
**UI hint**: yes

Plans:
- [ ] TBD — plans not listed yet

### Phase 300: OUTOFWINDOW — a book's out_of_window_flow untrustworthy verdict is traced to its cause and fixed

**Goal:** The screen book [id-17] has read `is_trustworthy` false since at least the 2026-12-20 baseline. Its Overview shows "rebuilding", which hides the equity chart, the factsheet and the risk section. The one `_BLOCKING_REASONS` member present is `out_of_window_flow` (287-BASELINE.md Part C, 287-FINDINGS.md). This phase finds which flow, on which key, falls outside which window and why. It then fixes the cause, so that the verdict reflects the book's real history rather than a classification gap. A fix that only hides or downgrades the reason is not a fix. Booked by founder ruling 2026-12-20 on the two causes 287 left without an owner: "Book both in v1.25 (Recommended)".
**Requirements**: none yet; booked from 287 FINDINGS (founder ruling 2026-12-20), and PROOF-01 applies
**Depends on:** Phase 287
**155.2 freeze:** applies only if the cause or the fix moves an MT5 figure, such as an MT5 key's flow, mark or curve contribution, for MM2, MM3 or FX-AI_V. Re-read `155.2-CONTEXT.md` at plan time, and if it applies, merge outside the window.
**Success Criteria** (what must be TRUE):
1. The flow, or flows, that raise `out_of_window_flow` for [id-17] are named by key label, day and amount class. The rule that classifies them as out of window is cited by symbol. Both are re-measured on PROD at plan time, not taken from the 287 baseline.
2. The cause is fixed at its source. After the next compose, [id-17]'s `equity_curve` row no longer carries `out_of_window_flow`, unless the plan shows that the flow really is out of window. In that case the reason stays and the Overview copy names what the founder can do.
3. No other book changes trust verdict or curve except through the named cause. This is shown by a before and after reading of all six books' `equity_curve` rows.
4. PROOF-01 (V-2): every gate this phase relies on goes RED on pre-fix code or a neutered copy, with its named arm first. It is then restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 4/4 plans complete
**UI hint**: no

Plans:
**Wave 1**
- [x] 300-01-PLAN.md — The Bybit pre-mark freeze: `_realized_era_frozen_at_first_mark` and its Bybit-gated call before the one ccxt combine, which rolls the realized era from the first stored mark's wallet in key and strategy mode. Gates: the tracer verdict, invariance to the live wallet, placement on S and S+1

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 300-04-PLAN.md — Helper arms, fallbacks to the live call and the count-only log lines; id-17's refused-mark state (last mark older than the label day) composes with no out_of_window_flow and keeps today's key_inputs anchor, read on the fix and on the base sha; the regression net and mypy (numbered 04 so the plan numbers 300-CONTEXT.md cites keep their meaning)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 300-02-PLAN.md — Nothing else moves: OKX and Binance combine args unchanged and still live-anchored, Deribit, sFOX and MT5 never reach the freeze (155.2), the apply gets the full flows, key mode equals strategy mode; full suite and mypy

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 300-03-PLAN.md — Evidence: PROOF-01 neuters N0 to N18 recorded verbatim; a before and after replay of id-17-BYBIT-1 on PROD-read inputs through the shipped helper (scratchpad only); the criterion-3 census record; the criteria map and the human_needed six-book reading

### Phase 301: UTAMARK — the Bybit uta_wallet_mismatch mark refusal is traced to its cause and fixed

**Goal:** The live Bybit key in the screen book [id-17] has had its nightly NAV mark refused with `uta_wallet_mismatch` since 2026-11-30. So the book carries an older mark forward (`stale_mark_carry`), and its anchor sits above its holdings by 11.78% of the anchor (the dollar figures are withheld, because this repository is public) (287-BASELINE.md Part B2, 287-FINDINGS.md FIND-04). This phase finds why the stored UTA wallet reading and the mark disagree, reading the Bybit v5 `wallet-balance` and Get All Coins Balance docs, and fixes the cause. The key then marks every night again, with no carried mark. Booked by founder ruling 2026-12-20: "Book both in v1.25 (Recommended)". ⭐ **Widened 2026-12-20 (founder, "Yes, count BTC (Recommended)"):** BTC on Bybit counts in the key's anchor at the stored daily BTC close from the change day, with a dated basis-change marker and no rewrite of past marks. This supersedes the Phase 231 scope note that kept non-stable collateral out of the anchor. A real mismatch still refuses by name, with no widened tolerance (`301-CONTEXT.md`).
**Requirements**: none yet; booked from 287 FINDINGS (founder ruling 2026-12-20), and PROOF-01 applies
**Depends on:** Phase 287
**Success Criteria** (what must be TRUE):
1. The two readings that `uta_wallet_mismatch` compares are named by field, with the Bybit v5 doc quote for each. The disagreement is measured on PROD for the live key at plan time.
2. The cause is fixed at its source. The live Bybit key's next nightly mark is written and not refused, and [id-17]'s `equity_curve` row no longer carries `stale_mark_carry` from this key. A real mismatch still refuses the mark, named, never silently accepted.
3. The key's anchor and its holdings contribution are re-read after the fix, and their difference is recorded with its cause.
4. PROOF-01 (V-2): every gate this phase relies on goes RED on pre-fix code or a neutered copy, with its named arm first. It is then restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 6/6 plans complete
**UI hint**: no

Plans:
- [x] 301-01-PLAN.md — a read-only probe measures why the two wallet readings differ on the live key: Bybit's 2% BTC collateral haircut (#1552)
- [x] 301-02-PLAN.md — the gate compares our priced wallet with Bybit's unweighted coin-level wallet, and open profit drops the haircut (#1558)
- [x] 301-03-PLAN.md — the Bybit anchor counts BTC at the stored daily BTC close (#1558)
- [x] 301-04-PLAN.md — the derive waits for the stored close and hands it to the mark read, for keys and strategies (#1558)
- [x] 301-05-PLAN.md — a dated marker, written once, records the day the rule applies from (#1558)
- [x] 301-06-PLAN.md — the post-deploy reading of 2026-12-22 and the records that name the rule in Phase 296

### Phase 302: NOCAPDAY — the no-capital omission names its day

**Goal:** When the compose leaves a key out of AUM because its account has no capital (`key_omissions` reason `nonpositive`, equity zero or negative), the entry says which day that started, so My allocation's Not in AUM list prints 288's no-capital line for the key, verbatim, instead of printing nothing. Today a `nonpositive` omission carries only `{api_key_id, reason}`, while a `no_capital_exited_keys` entry already carries `{api_key_id, reason, day}` and S3 already prints 288's line for it. The day is written in `analytics-service/services/allocator_equity_compose.py` and by its caller in `analytics-service/services/job_worker.py`, using the field the `no_capital_exited_keys` entry already uses. The UI half is a mapping, not new copy: `src/lib/aum-breakdown.ts` `KeyOmission` gains the day, `NotInAumList.tsx` maps `OMISSION_LINE.nonpositive` to `allocation.not-in-aum.no-capital` and drops it from `S3_AWAITING_RULING.omission`, and the enumeration arm and the degrade-scan ledger move in the same PR. The spec is 289-13-SUMMARY.md, section "Follow-up for the phase agent to book: q2-backend". Booked by founder ruling q2-backend, 2026-12-21 (289-CONTEXT.md, "Founder rulings 2026-12-21").
**Requirements**: none yet; booked from 289's founder ruling q2-backend (2026-12-21), and PROOF-01 applies
**Depends on:** Phase 289
**155.2 freeze:** the UI half rides on 289's UI PR surfaces, which are held under P-12 until 155.2 passes. Re-read `155.2-CONTEXT.md` at plan time; the backend half moves no displayed MT5 figure and is not held by it.
**Success Criteria** (what must be TRUE):
1. Every `nonpositive` entry the compose writes into `key_omissions` carries the day the key first had no capital, in the same field and format a `no_capital_exited_keys` entry uses. A day that cannot be determined is written as not known, never invented and never the compose's run day. A test through the real compose and its `job_worker.py` caller proves both.
2. On My allocation, a key omitted as `nonpositive` prints 288's no-capital line with that day, verbatim, through the existing `allocation.not-in-aum.no-capital` registry entry. No new copy is written, and `S3_AWAITING_RULING.omission` is empty.
3. Nothing else in the compose moves: AUM, the per-key terminals and their asserted sum, and every other `key_omissions` reason are byte-identical on the existing compose fixtures before and after.
4. PROOF-01 (V-2): every gate this phase relies on goes RED on pre-fix code or a neutered copy, with its named arm first. It is then restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 4/4 plans executed
**UI hint**: yes

Plans:
- [x] 302-01-PLAN.md — the compose and its caller write the day (PR-A, #1585, on main with #1662, v0.133.162.124)
- [x] 302-02-PLAN.md — Not in AUM prints the no-capital line with it (PR-B, #1591, held until the MT5 freeze ends (155.2 plan 14) and #1564 is on main)
- [x] 302-03-PLAN.md — a healthy small account whose last days have no return row by rule stays in AUM when one poll fails (#1607, held until the MT5 freeze ends (155.2 plan 14); merges after #1564)
- [x] 302-04-PLAN.md — the refreshers and the freshness labels count a small-balance day that has no return row (#1614 and #1613, held until the MT5 freeze ends (155.2 plan 14))

### Phase 303: ERASEBOOK — erasing a user also erases their derived book curve

**Goal:** When a user is erased with `sanitize_user`, their derived allocator book curve is erased with them. Today the subject's `allocator_equity_derived` rows survive `sanitize_user` and are removed only when the `auth.users` row is deleted, and since 294 KEYREMOVAL a deleted key's tombstone keeps its history in the book by design (P-10), so the curve now outlives both a key delete and the erasure (294 D-02-2, 294-02-SUMMARY.md and 294-05-SUMMARY.md). The founder kept that behaviour for 294 and booked this follow-up (2026-12-21, AskUserQuestion: "Keep, book a follow-up (Recommended)"). The change is a migration: a `CREATE OR REPLACE FUNCTION public.sanitize_user` re-based byte for byte on the newest definition across all migrations (294's 23503 fix included), with only the curve deletion added, inside the `quantalyze.sanitize_in_progress = 'on'` window, so the deletion-cascade guards keep exempting it. A tombstone outside an erasure keeps its history exactly as 294 shipped it. The plan names, measured at plan time, every stored derivative of the book that carries the subject's data, not only `allocator_equity_derived`.
**Requirements**: none yet; booked from 294 D-02-2 (founder ruling 2026-12-21), and PROOF-01 applies
**Depends on:** Phase 294
**Success Criteria** (what must be TRUE):
1. After `sanitize_user` on a subject who owns a derived book curve, no `allocator_equity_derived` row, and no other stored book derivative the plan names, carries that subject's data. A SQL gate in `supabase/tests` proves it on a seeded subject, and proves that another allocator's rows are untouched.
2. Outside an erasure nothing changes: a key disconnect, delete or reconnect keeps the key's history in the book as 294 shipped it, and the same SQL gate proves a delete outside `sanitize_user` leaves the curve in place.
3. The migration's `sanitize_user` body equals the newest shipped body plus the one deletion, with signature, attributes, `SET search_path`, comments and ACL unchanged, shown by a diff in the plan SUMMARY. ⛔ CORRECTED 2026-12-22 (coordinator, after four verified review findings): "added deletions only", 0 removed lines; the body also deletes the subject's `scenarios`, whose share links outlived an erasure, and repeats both deletes on a second call, and the migration adds an insert trigger that keeps a late write out. The founder approved the scenarios deletion on 2026-12-23 ("Yes, delete and merge (Recommended)").
4. The migration ships with `migration-reviewer` and `rls-policy-auditor` both clean before the merge, because PROD auto-applies once `apply-test` succeeds, and the baseline is re-dumped after the PROD apply.
5. PROOF-01 (V-2): every gate this phase relies on goes RED on pre-fix code or a neutered copy, with its named arm first. It is then restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
**Plans:** 1/1 plans complete
**UI hint**: no

Plans:
- [x] 303-01-PLAN.md — the migration, the trigger, thirteen gate arms and the export-hook corrections

### Phase 304: SENTRYALERTS — every founder alert reaches the founder through Sentry

**Goal:** Sentry is the only channel for alerts to the founder, and it is a channel that cannot lose an alert quietly. The founder will never configure Resend (rulings 2026-12-14 and 2026-12-22), so every founder alert that is still written as an email reaches nobody and fills Sentry with email-failure noise (QUANTALYZE-28, 29, 36, 37 and 2T). This phase removes the founder-alert email path (`notifyFounder*` in `src/lib/email.ts`, the `/api/cron/ops-alert` route and the POST to it in `analytics-service/services/ops_alert.py`, the flag-monitor and LP-report failure emails, and the `notify-admin` edge function source) and turns each founder alert into one deliberate, tagged Sentry event that a Sentry alert rule sends to the founder: ops outages and recoveries, the flag-monitor alerts, an LP-report failure, a new lead or contact message, an account-deletion request, a strategy submitted for review, and an introduction request. Mail to allocators, managers and leads, and the LP report's own content, are not alerts and are unchanged. ⭐ **2026-12-30 (founder):** alerts will appear in a list in the admin overview, and Sentry emails only for serious faults. That replaces "Sentry is the only channel" and is built in Phase 311; the criteria below stand for what this phase shipped. Same day, on criterion 2: a strategy rejected and sent in again within the same hour may bring no second email ("Yes, that's fine (Recommended)"). And several calculations failing within the same hour may bring only one email, and an alert Sentry does not accept is not sent again (also "Yes, that's fine (Recommended)"). The admin alerts list is planned, not live. ⛔ **2027-01-02: this phase is open again on criterion 2.** Two alert sources that came later (`coin_not_counted`, `process_key_audit`) do not send a page again when Sentry refuses it (`304-VERIFICATION.md`).
**Requirements**: none yet; booked from founder rulings 2026-12-14 and 2026-12-22, and PROOF-01 applies
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. No code path sends an alert to the founder by email. Each founder alert listed in 304-CONTEXT.md produces one Sentry event carrying the tag its alert rule filters on, and a test per alert proves the event and the tag.
2. An alert Sentry did not take (no event id, a rejected or dropped send, or a capture inside the rule's action interval) is never recorded or answered as delivered. It stays unspent and is retried, and the failure is logged at error level. Tests prove each case on the TypeScript and the Python side.
3. No founder-alert event carries a raw database error, a person's name, email address or message text, an account number, or a secret. A test feeds such values in and asserts they are absent from the captured event.
4. Mail to other people behaves as before this phase, and 304-CONTEXT.md inventories every mail sender with what became of it.
5. `[164.6.8-OPS-ALERT-EMAIL-UNCONFIGURED]` and `164.6.8-SFH-D16-01-SENTRY-ID-IS-QUEUED-NOT-SENT` are deleted from `TODOS.md` with their pointers, and the exact Sentry rules and the delivery test are listed for the main session.
6. PROOF-01 (V-2): every gate this phase relies on goes RED on pre-fix code or a neutered copy, with its named arm first. It is then restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
**Plans:** 7/7 plans complete
**UI hint**: no

Plans:
- [x] 304-01-PLAN.md — the founder-alert helper, its store and its retry sweep, proven end to end by the deletion request
- [x] 304-02-PLAN.md — leads, contact messages, introduction requests and submitted drafts alert through Sentry
- [x] 304-03-PLAN.md — the wizard's two arms and the CSV submission alert when a strategy lands in review
- [x] 304-04-PLAN.md — flag-monitor runs the sweep and raises its three alerts; an LP-report failure is one alert
- [x] 304-05-PLAN.md — the Python ops alerts lose their email half and count as delivered only when Sentry took the event
- [x] 304-06-PLAN.md — an undelivered scrub-row page is sent again, and the Python comments describe one channel
- [x] 304-07-PLAN.md — the dead email code, its route, guards, runbooks and ledger entries go; the rule is handed over

### Phase 305: ACCESSLOCK — nobody can read or change another user's data through the database API

**Goal:** A person who talks to the database API directly, signed in or not, reads and changes only what the product already shows them or lets them do. The product itself behaves as before.
**Requirements**: ACCESS-01
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):

  1. A strategy's daily positions are readable by its owner only, and the server-only functions are callable by the service role only.
  2. A new database function is not granted to a client role unless its migration grants it, and CI fails on an unlisted one.
  3. An intro request is changed only through the server routes.
  4. A profile is readable by its owner and by the manager who received that person's intro request; a signed-out visitor reads none.
  5. A strategy that is neither published nor the caller's own cannot be added to a portfolio or an outcome record; existing rows stay.
  6. Erasing a user or deleting a key leaves no stored credential copy behind.
  7. The dependency upgrades with published advisories are in.

**Plans:** 4/5 plans executed

Plans:
- [x] 305-01-PLAN.md — PR-1: grants, one policy, default privileges, and their gate
- [x] 305-02-PLAN.md — PR-2: profiles, public strategy columns, insert guards, credential copies
- [x] 305-03-PLAN.md — PR-3: dependency upgrades
- [ ] 305-04-PLAN.md — follow-up (#1602): erasure of the identity and personal text, column grants; waits for three founder approvals
- [x] 305-05-PLAN.md — later steps: reviewed columns, review version, sync guard, intro requests, internal columns, upload label, unused route

---

_Shipped milestone details: `.planning/MILESTONES.md` + `.planning/milestones/`._

### Phase 309: FLOWCARRY — a book's history outlives the venue's read window

**Goal:** History that has aged out of a venue's read window stays correct in the stored book. Each nightly derive reads a fixed window (Bybit 365 days, OKX about three months, Binance 85 days) and today replaces the key's stored flows with only what that window returned, while the older daily returns stay. So a deposit that ages out silently rewrites the book levels before it, and on Bybit the oldest day is recomputed from part of a day and frozen wrong. The first live key is hit on 2027-01-23, so the Bybit part is live before 2027-01-22. The phase also closes the gaps that would hit a first Binance key, and the `bridge_outcomes` constraints that refuse or allow the wrong writes.
**Requirements**: none; booked from the 2026-12-22 re-measurement of the backlog, and PROOF-01 applies
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. No Bybit derive writes or deletes a stored day it did not read whole, in key mode and in strategy mode. A derive with the clock at 2027-01-23T00:45Z leaves the stored 2026-01-23 row unchanged.
2. A flow older than the read window stays in the key's stored inputs exactly once, a flow the venue still serves is always the venue's version, and a second derive changes nothing. A replay over consecutive nights across the window's edge reproduces the same book levels every night.
3. No OKX day older than the bills archive's floor is rewritten, whether or not stored marks own it.
4. A funded key with stored marks and no trades derives to a mark-only series instead of an unnamed crash.
5. A Binance key's anchor counts every stable coin, BTC and euro it books as a flow, and its futures wallet is read; a composite with a Binance or Bybit member keeps its stored rows older than that member's read window.
6. Deleting a `voluntary_remove` decision no longer raises 23514, an allocator can change only the user-editable columns of an outcome, and an outcome older than 365 days can still be edited. Both database reviewers are clean.
7. PROOF-01: every new gate goes RED on pre-fix code or a neutered copy, is restored from a byte backup, and goes GREEN. The edit and both lines are recorded in the plan SUMMARY.
**Plans:** 3/3 plans executed
**UI hint**: no

Plans:
- [x] 309-01-PLAN.md — PR A (#1593, v0.133.162.118): the Bybit write floor, stored flows carried past the read window, the OKX carve-out dropped, the empty combine
- [x] 309-02-PLAN.md — PR B (#1598, v0.133.162.129): the Binance anchor and futures wallet, the composite floor for Binance and Bybit members
- [x] 309-03-PLAN.md — PR D (#1599, v0.133.162.89): the `bridge_outcomes` migration, alone; follow-up #1659 (v0.133.162.126) for the nightly outcome batch

### Progress (PORTFOLIO)

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 155.2. LIVEPARITY | 17/17 | In progress, verification gaps_found 2026-12-24 (3/6): the parity pass holds; open are F-155.2-06 (fix on main, page not read again), F-155.2-07 (the small-account rule, then a new capture and page reading of MM2 and MM3), F-155.2-08 and four founder questions. Before that: plan 12 done 2026-12-23: MM2, MM3 and FX-AI_V pass every gate and instant-T, FX-AI_V under D-155.2-CAPTURE-1. Plan 13 done 2026-12-23: every surface that can be read per account matches, read by an agent. Verification was human_needed from 2026-12-14 (founder ruling "Yes, human_needed (Recommended)"): G5-1..G5-3 closed on main, and the phase waits on plan 14. Plan 13 may be driven by an agent in the founder's already-signed-in Chrome, never typing credentials (founder ruling 2026-12-14, "Agents may drive it") | - |
| 157. FOUNDER-CONFIRM | 1/3 | In progress | - |
| 228. KEYANSWERS | 4/4 | Shipped v0.133.98.0 (#1377); verification human_needed (a live MT5 reconnect with a changed investor password, `228-VERIFICATION.md`); moved from v1.22 2026-11-27 | - |
| 271. BALCHG | 0/? | Not started | - |
| 276. MT5SERVERLEARN | 0/1 | Planned; the criterion-1 gate waits on the founder | - |
| 286. WRITERS | 4/4 | Complete — Shipped v0.133.161.0 (#1536); the analytics service serves it since 2026-12-19; the 2026-12-20 daily recompute wrote trade metrics and both panel series for all 4 strategies with fills, re-measured on PROD and seen on a signed-in factsheet the same day; verification passed | 2026-12-20 |
| 287. BOOKBASELINE | 7/7 | Complete: the 2026-12-20 PROD baseline is sealed and reconciled, 15 findings routed to 289–295 and 298; verification passed | 2026-12-20 |
| 288. BOOKDESIGN | 0/0 | Complete: design only, 288-UI-SPEC.md approved by the founder ("Design approved"); FQ-1..FQ-15 and G3 ruled; verification passed | 2026-12-20 |
| 289. BOOKAUM | 13/13 | Complete: backend shipped v0.133.162.10 (#1555), UI shipped v0.133.162.148 (#1564); stored data re-measured 2026-12-24; founder 2026-12-30: the figures and the list are right; verification passed | 2026-12-30 |
| 290. FXRATES | 4/4 | Complete: shipped v0.133.162.0 (#1542); PROD backfill verified value for value, the FX alert rule is in place (delivery unexercised), and the first scheduled 00:20Z PROD run answered 200 on 2026-12-21; verification passed | 2026-12-21 |
| 291. FXCONVERT | 12/14 | In Progress: PR-A shipped v0.133.162.25 (#1571); PR-B (#1576, plans 07–12) is open and held until 155.2 passes and PR-UI is on main; PR-UI (plans 13–14) waits on 289's UI PR #1564; verification gaps_found (2/4) | - |
| 292. KEYHOLDINGS | 0/? | Not started | - |
| 293. BOOKPERF | 9/9 | In Progress: PR-A shipped v0.133.162.17 (#1565), plans 04–09 shipped v0.133.162.150 (#1618); the scenario by capital (D2) and the new-account fix (D1b) are still open; verification human_needed | - |
| 294. KEYREMOVAL | 15/15 | In Progress: PR-1 shipped v0.133.162.14 (#1563), the draft-sweep follow-up v0.133.162.22 (#1573), PR-2 v0.133.162.27 (#1569); PR-3 (plans 13–15) is built, not opened, and waits for the founder's wording answers; verification gaps_found (4/7), not re-verified since #1573 | - |
| 295. COUNTONCE | 0/? | Not started | - |
| 296. BOOKVIEW | 0/? | Not started | - |
| 297. DOLLARREAD | 17/17 | Complete: PR-1 #1544 (v0.133.161.6), PR-2 #1546 (v0.133.161.10), PR-3 #1551 (v0.133.162.3) shipped and applied on PROD; verification passed, security secured 68/68 | 2026-12-20 |
| 298. BOOKUAT | 0/? | Not started | - |
| 299. CSVBOOK | 0/? | Not started | - |
| 300. OUTOFWINDOW | 4/4 | Complete: shipped v0.133.162.6 (#1550); verification passed on the 2026-12-21 PROD readings after the Railway deploy and the nightly derive and compose (id-17 trustworthy, `out_of_window_flow` gone) | 2026-12-21 |
| 301. UTAMARK | 6/6 | Complete: shipped v0.133.162.8 (#1552) and v0.133.162.11 (#1558); the first new mark is mark day 2026-12-21, read on PROD 2026-12-22; one known limit against P-9, founder not asked yet; verification passed | 2026-12-30 |
| 302. NOCAPDAY | 4/4 | In Progress: the backend half (PR-A, #1585) is on main with #1662 (v0.133.162.124); #1591, #1607, #1613 and #1614 are built and held until the MT5 freeze ends (155.2 plan 14); verification human_needed (two founder questions) | - |
| 303. ERASEBOOK | 1/1 | Complete: shipped v0.133.162.35 (#1580), migration read back on PROD, baseline re-dumped (v0.133.162.36); verification passed | 2026-12-30 |
| 304. SENTRYALERTS | 7/7 | In Progress: shipped v0.133.162.28 (#1574), follow-up v0.133.162.32 (#1578); verification gaps_found (5/6), criterion 2 open: a refused `coin_not_counted` or `process_key_audit` page is not sent again (founder overrides of 2026-12-30 cover two other cases). Also open: the marked test lead of 2026-12-22 was accepted by Sentry, no mail arrived, no re-test recorded | - |
| 305. ACCESSLOCK — nobody can read or change another user's data through the database API | 4/5 | In Progress: plans 01 to 03 and 05 are live; plan 04 (#1602, erasure) is built and waits for three founder approvals | - |
| 309. FLOWCARRY | 3/3 | In Progress: all three PRs shipped (#1599 v0.133.162.89, #1593 v0.133.162.118, #1598 v0.133.162.129), and the outcome batch #1659 v0.133.162.126; verification gaps_found (4/7 on 2026-12-23): criterion 7 closed since, criteria 5 and 6 wait for a founder ruling. Built and not merged: the days between two keys of a composite, exchange products we do not count, the status of a transfer | - |
| 311. ROLEWALK | 4/4 | In Progress: on main are #1610 (v0.133.162.44), #1608 (v0.133.162.52), #1606 inside #1641 (v0.133.162.91), the introduction part of #1616 inside #1647 (v0.133.162.106) and the Admin role question inside #1650 (v0.133.162.108); open are #1604 (held until 155.2 is done), the rest of #1616, and the rest of the reject window fix; verification human_needed, PROD checks partly done (311-VERIFICATION.md); leftovers under `ROLEWALK-LEFTOVERS-01` in `TODOS.md` | - |
| 313. FACTSHEETLOOK | 2/2 | Complete: shipped v0.133.162.110 (#1652, with #1620) and #1637, #1649, #1653, #1655, #1656; verification passed 8/8 on 2026-12-23, two deviations accepted by the orchestrator, not the founder (the place of some notes about data; the tear sheet's first line says "Institutional Factsheet"); four founder choices open in 313-CONTEXT.md | 2026-12-23 |
| 315. APPPAGES | 0/? | In progress (six merges live up to v0.133.162.141; two held branches and founder answers open) | - |

### Phase 311: ROLEWALK — what each role sees is true, and every link leads somewhere

**Goal:** Every role sees figures that mean what their label says, only the pages meant for it, and links that open something. The evidence is the production role walk of 2026-12-22 (every page as visitor, allocator, manager, both, admin and an allocator with a book), re-measured in the code at HEAD. The main defect: a scenario's author saw +22.17% where the people it was shared with saw +6.64%, because the composer froze its default window on whichever strategy's data arrived first.
**Requirements**: none yet; booked from the 2026-12-22 role walk by founder instruction, and PROOF-01 applies
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. For one draft and one set of series, the author's composer, the saved scenario and the shared page compute from the same window and the same member set, whatever order the series arrive in. One fixture run through both paths proves it. A window the user set is never moved, and a selected strategy that is left out is named on both sides.
2. A figure labelled year-to-date or 12-month covers that period. One that cannot be computed reads as unavailable, never as another figure.
3. Every page under /admin refuses a non-admin on the server, and a test fails for a new admin page without the gate. An admin can open the factsheet of a strategy waiting for review, and nobody else but its owner can.
4. A recommendation's fit wording follows its score, an archived strategy leaves the list, the track-record length comes from the record itself, and a CSV strategy in a crypto category defaults to 365.
5. No link in the walk's list leads to a 404, and an unknown category answers not found.
6. No screen promises an email the product cannot send, and an admin whose approval sent no mail is told so.
7. PROOF-01 (V-2): every gate this phase relies on goes RED on pre-fix code or a neutered copy, with its named arm first. It is then restored from a byte backup (`cp` back, `cmp`) and goes GREEN.
**Plans:** 4 plans
**UI hint**: yes

Plans:
- [x] 311-01-PLAN.md — one scenario window and member set for author, saved scenario and shared page; year-to-date and 12-month cells cover their period
- [x] 311-02-PLAN.md — admin gates, recommendations, track-record length, CSV day basis, dead links and small fixes
- [x] 311-03-PLAN.md — no screen promises a mail the product cannot send
- [x] 311-04-PLAN.md — accepted introductions, failed profile reads, links to closed strategies, alert digest and health badge

### Phase 313: FACTSHEETLOOK — the published factsheet is readable and beautiful on phone, tablet, laptop and paper

**Goal:** A visitor who opens a published factsheet can read every chart, caveat and label at 390, 768, 1024 and 1440 px and on Letter paper, and a chart they download is a complete, dated, sourced picture. Booked 2026-12-23 from the founder's words ("run a full depth test review. This is for production readines.. Especially frontend. Not just working, but beautiful frontend"; "include also beauty tests, not only functinoal."). Owns `src/app/factsheet/**`, the factsheet's charts and `ResponsiveChartFrame`. The allocator view, the composer, the shared scenario, print and the PDF use the same components and keep working. No figure changes and no migration.
**Requirements**: none yet; booked from the 2026-12-23 frontend review, and PROOF-01 applies
**Depends on:** Nothing
**Success Criteria** (what must be TRUE):
1. Every factsheet chart is drawn at the width of its own container: axis text is 10 px or larger on screen at 390, 768, 1024 and 1440 px, tick labels do not overlap or clip, the equity chart is at least 220 px high and the drawdown chart at least 120 px, and the page does not jump when the browser takes over. A browser test measures this at the four widths.
2. A chart downloaded as SVG or PNG keeps its curve, colours and font, and carries the strategy name, the chart title, the date range and the source of the track record.
3. No text on the factsheet is smaller than 10 px, no caveat sentence is set in mono or italic, and the notes about data sit in one full-width block under the masthead.
4. Every legend names the colour that is drawn, no label overlaps another for a long strategy name, the box plot states what its whiskers are, and no internal or unfinished wording is left on the page.
5. The factsheet and the tear sheet print on Letter with chart text of at least 7 pt, and the tear sheet carries the full factsheet address, a document id and one name for itself.
6. No figure on the page, in the PDF, in the allocator view or in the composer changes value.
7. The founder choices (document frame and others) are written down with a recommendation each.
8. PROOF-01 (V-2): every gate this phase relies on goes RED on pre-fix code or a neutered copy, with its named arm first, is restored from a byte backup and goes GREEN; the neuter edit, the command and both lines are recorded in the plan SUMMARY.
**Plans:** 2/2 plans complete
**UI hint**: yes

Plans:
- [x] 313-01-PLAN.md — charts at their real width, complete downloads, keyboard timeline
- [x] 313-02-PLAN.md — page type, notes and wording, tear sheet on paper

### Phase 315: APPPAGES — the signed-in pages work in every state, on a phone too

**Goal:** The pages a signed-in allocator, manager or admin uses show the right thing in every state (loaded, empty, loading, failed read, failed action), can be used at 390 px, and look like one product with GlancePanel, StrategyTable and the Security page. No figure changes.
**Requirements**: TBD
**Depends on:** Nothing
**Plans:** 0 plans

Plans:
- [ ] TBD — plans not listed yet

---

_Shipped milestone details: `.planning/MILESTONES.md` + `.planning/milestones/`._
