# Roadmap: Quantalyze

## Milestones

- ✅ **v1.21 UX — trustworthy, navigable, lean** — Phases 192–206 (shipped 2026-11-13)
- ✅ **v1.20 Backlog Burndown** — Phases 158–191 (shipped 2026-11-06)
- ✅ **v1.19 JOB/RATE** — Phases 143–146, 146.1, 146.2 (shipped 2026-08-20)
- ✅ **v1.18 MT5-VERIFY & founder confirmations** — Phases 155, 155.1, 207–220 (shipped 2026-11-23; 155.2's remaining work, 157 and 221–225 moved to v1.22 2026-11-23, then 221 and 224 to v1.23 by F-10, and 155.2 and 157 to v1.23 2026-11-25)
- ✅ **v1.22 TRUTH — data you can trust** — Phases 222, 223, 225, 226, 227, 229, 231–241, 250–253 (shipped 2026-12-01; 228 and 230 moved to v1.23 2026-11-27)
- 🚧 **v1.23 HARDEN — security, alerting, tooling** — Phases 155.2, 157, 221, 224, 228, 230, 242–249, 254, 255, 256, 257, 258, 259, 260, 261, 262, 263, 265, 266 (current since v1.22 closed 2026-12-01; planned by founder 2026-11-23; 155.2 and 157 moved in from v1.22 2026-11-25, 228 and 230 on 2026-11-27)
- ✅ **v1.17 MT5 — ingested, wizardable, surfaced** — Phases 147–154, 156 (shipped 2026-08-14)
- ✅ **v1.16 Production Resilience & Reliability** — Phases 140–142 (shipped 2026-08-14)
- Earlier milestones: see "Shipped Milestones" below.

## Phases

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


## Current position

🚧 **v1.23 HARDEN — security, alerting, tooling — CURRENT since 2026-12-01.** v1.22 TRUTH closed on 2026-12-01 (audit `tech_debt`, 67/67 requirements, 21/21 phases; archive `milestones/v1.22-*`). v1.23 was planned on 2026-11-23 and made current at the close, with no `/gsd-new-milestone` run, by coordinator instruction ("v1.23 HARDEN already exists as the next milestone in ROADMAP. Make it current"). See the v1.23 section and its Progress table below.

⛔ **Do not advertise MT5 until Phase 155.2 passes.** Carried from v1.17 and v1.18 and unchanged by the close. No surface, copy or badge advertises MT5 or calls it verified before 155.2 passes (`milestones/v1.18-REQUIREMENTS.md` Out of Scope).

⚠️ **Public repo:** account labels only (MM2, MM3, FX-AI_V). No login, server name, amount, account number or PROD id in tracked text. Raw captures stay in the untracked capture directory.

⭐ **v1.18 MT5-VERIFY & founder confirmations — CLOSED 2026-11-23** (audit `passed`, 5/5 requirements, 16/16 phases), **v1.21 UX — CLOSED 2026-11-13** and **v1.20 Backlog Burndown — CLOSED 2026-11-06.** Their position notes are in [`milestones/v1.18-ROADMAP.md`](milestones/v1.18-ROADMAP.md) as lineage.

## 🚧 Current Milestone: v1.23 HARDEN — security, alerting, tooling

Planned by founder ruling 2026-11-23, "Yes, split into two milestones" (F-10 in `REQUIREMENTS.md`). This milestone takes the security tier and the rest: alerting, held Sentry captures, SQL gates, test lanes and dead leftovers. The one exception is SECR-01/02, which stay in v1.22 as 241 DEMOCREDS because `158-OPS-03` is the only HIGH item. Its 35 requirements are listed under "Planned for v1.23" in `REQUIREMENTS.md`. The carried 221 SENTRYSCRUB2 and 224 DEADLEFTOVERS moved here with their tiers.

⭐ **155.2 LIVEPARITY and 157 FOUNDER-CONFIRM moved here from v1.22, 2026-11-25 (founder ruling in chat; recorded here, in v1.22's section, in each phase's CONTEXT.md and in `REQUIREMENTS.md`, per the deviation policy).** Founder (2026-11-25): "We will Move 157 and 155.2 into the next milestone". Their sections and Progress rows are below, unchanged apart from a dated note. Their 10 requirements (MT5-07..10, MT5-15, MT5-GOAL-01, FCONF-01..04) are mapped to v1.23 in `REQUIREMENTS.md`'s traceability table, which makes 45 for v1.23. Their text stays under its "Carried" headings in `REQUIREMENTS.md`'s v1.22 part, with a dated pointer. Both phases are in progress. The ruling names only the milestone. Nothing else was ruled on, and the earlier records stand. v1.22's 155.2 freeze window still binds v1.22's number-moving phases until 155.2 plan 12's recapture actually runs. The milestone starts with `/gsd-new-milestone` after v1.22 closes, when its requirements and these sections are re-read. PROOF-01, the migration lane and the TODOS closure rule from v1.22 apply unchanged.

⭐ **228 KEYANSWERS and 230 MT5NIGHTLY moved here from v1.22, 2026-11-27 (founder ruling in chat; recorded here, in v1.22's section, in each phase's CONTEXT.md and in `REQUIREMENTS.md`, per the deviation policy).** Founder (2026-11-27): "let's then move 228 & 230 to the next milestone and after 252 close the current one and start the next one". Their sections and Progress rows are below, unchanged apart from a dated note each. Their 4 requirements (CONN-02, CONN-04, MT5D-02, MT5D-03) are mapped to v1.23 in `REQUIREMENTS.md`'s traceability table, which makes 49 for v1.23. Their text stays under its v1.22 headings in `REQUIREMENTS.md`, with a dated pointer. Both have shipped and wait only on their human items.

**Order** (founder F-1, then the research's waves):
1. **Security:** 242 SECRETSHYGIENE (its S5 narrowing is the first S5 migration), 243 DBBACKSTOP, 244 ACCESSGUARDS and 221 SENTRYSCRUB2.
2. **The rest:** 245 ALERTPAGE; 246 ALERTREADERS, after 242's S5 migration; 247 SENTRYHELD, after 221; 224 DEADLEFTOVERS; 248 SQLGATES2; 249 TESTLANES.
3. **Outside the order (moved from v1.22 on 2026-11-25):** 155.2, which runs statements → plan 11 → plan 12's recapture → plans 13 and 14, under v1.22's freeze window. 157 runs in the same founder sitting, and its password rotation comes after 155.2's last live read.

### Phases (HARDEN)

- [ ] **Phase 155.2: LIVEPARITY — on a trading day, our MT5 numbers match the terminal's and the broker's within 1%** - The founder's scripted session on MM2, MM3 and FX-AI_V, Gate A and Gate B per account, every surface the same, every gap fixed at its root or ruled on; after 155, session after the 155.1 deploy
- [ ] **Phase 157: FOUNDER-CONFIRM — the observations only the founder can make are made** - Wizard resume, the amber recomputing block and the four 153.7 copy members seen in a real wizard; the spike password rotated after the live reads and gate 1 re-checked; same sitting as the 155.2 session
- [x] **Phase 221: SENTRYSCRUB2 — no Sentry event carries PostgREST details or hint from any capture site, and browser captures actually report** - Sentry scrub at the last hop for direct capture sites, then client Sentry init; independent of the MT5 parity phases (completed 2026-12-06)
- [x] **Phase 224: DEADLEFTOVERS — dead SQL, retired job kinds still enqueued and inert plumbing are retired** - Dead SQL, the retired compute_analytics enqueue and kind rows, and inert plumbing, with a migration; the poll_positions enqueue stays live (F-8) (completed 2026-11-29)
- [ ] **Phase 228: KEYANSWERS — a reconnect with a changed password and an orphaned key each get an answer that names the key** - Sibling of 225 on seam S4, right after it: the rotated MT5 password reconnect and the KEY_ORPHANED copy for allocators
- [x] **Phase 230: MT5NIGHTLY — every MT5 nightly derive ends done on its first attempt, for a named reason** - Data-gated on the JOBLEDGER records: the second-attempt cause fixed at its root, seven clean nights, the clock-switch replay (completed 2026-12-06)
- [x] **Phase 242: SECRETSHYGIENE — the full history is scanned on a schedule, and the cron service key goes only to named hosts** - Scheduled full-history scan; the S5 wildcard closed in both cron functions, first of the S5 migrations
- [x] **Phase 243: DBBACKSTOP — anon reads only named metric keys, an api_keys write must belong to its caller, and a client role cannot hold a table lock** - Database-level backstops by migration; the lock timeout measured on TEST first
- [x] **Phase 244: ACCESSGUARDS — an owner read without its key id fails to compile, every route writes its audit row, and the watchlist RLS runs in CI** - Application and CI guards, no migration expected
- [x] **Phase 245: ALERTPAGE — an MT5 outage pages once, recovers once and closes once, and every paging failure is loud** - Python paging path: episode lifecycle on a fake clock, honest Sentry credit, inline close budget, ERROR-level failures
- [x] **Phase 246: ALERTREADERS — every alert reader sees every row, reports its own delivery failure and pages per account** - S5 readers re-based on the narrowed body: pg_net delivery, scrub reader, per-account sync paging, match-engine cron signal
- [x] **Phase 247: SENTRYHELD — a failing anonymous read reports exactly once, and the landing page at most once per window** - Caller-only; ordered after SENTRYSCRUB2
- [x] **Phase 248: SQLGATES2 — SQL gate censuses fail when an axis drifts, and apply-test tells a seeded ledger row from an applied migration** - Derived census axes, enforced exemptions, provenance gate twins, the apply-test fix before the forward comment correction (completed 2026-12-02)
- [x] **Phase 249: TESTLANES — every live-DB lane test executes, a fence timeout fails, lint agrees cold and warm, and the PROD image crash risk is measured** - Ledger to zero with no assertion weakened, no green skips, cache-proof lint, supautils measured locally on the PROD image version (completed 2026-12-01)
- [x] **Phase 254: OPENINGDEPOSIT — a deposit dated the day before a key's first return is its opening deposit on every venue** - Booked 2026-11-26 by founder ruling ("Exempt it, book for v1.23") from an allocator book whose `out_of_window_flow` is a Bybit key's opening deposit dated one day before its first return; a narrow opening-run exemption in `replay_key_equity`, not a wider `FULL_HISTORY_VENUES`
- [x] **Phase 255: NULLANCHOR — an OKX, Bybit or Deribit fills read that fails after the daily store never leaves a span the next run skips** - Booked 2026-11-26 by founder ruling ("Keep it on, fix records") from 253 BINANCECURSOR's routed `[253-NULL-COLUMN-ANCHOR-ALL-VENUES]`, live today because `USE_RAW_TRADE_INGESTION` is on in PROD (completed 2026-11-27)
- [x] **Phase 256: OKXUNITSWITCH — an OKX account that moves from USDT into a coin is reported in USD up to the switch and in that coin after it, on every surface, and its frozen derives recover** - Booked 2026-11-27 by founder ruling (AskUserQuestion, "USD before 11-15, BTC after") from the diagnosed `okx-non-usd-native` debug session: one OKX account, stored as 4 keys, moved from USDT into spot BTC and its 7 nightly derives fail by `daily_pnl_non_usd_okx`; reverses part of 232-03's VREAD-06
- [x] **Phase 257: SEEDHOLD — a down re-read bound cannot move a strategy's seed past an unrecorded span, and a Bybit fills read that hits its deadline records what it read** - Booked 2026-11-27 by founder ruling (AskUserQuestion, "Fix both in a follow-up (Recommended)") from 255 NULLANCHOR's two routed survivors, `[253-CRON-MOVES-SEED-WHILE-BOUND-RPC-DOWN]` and `[255-BYBIT-DEADLINE-NO-PROGRESS]` (completed 2026-11-28)
- [x] **Phase 258: REDUMPDIRECT — after a PROD migration apply, the baseline re-dump commits straight to main with no PR and no approval** - Booked 2026-11-27 by founder ruling ("Push to main directly") as a CI-only phase: `supabase-migrate.yml`'s re-dump stops opening a bot PR that waits on a human approval and pushes its one commit to `main`; overrides 164.9.5 AUTOREDUMP's D-13 and D-23 (completed 2026-11-28)
- [x] **Phase 259: OKXARCHIVEFILLS — OKX fills older than fills-history's 3-month reach are read from the bills archive** - Booked 2026-11-27 by founder decision ("Yea, get archive endpoint") after 255 NULLANCHOR's PROD re-read recovered OKX fills only back to about 2026-08-27, `fills-history`'s reach; the spans the old one-page pager dropped all predate 2026-08-19
- [x] **Phase 260: CIHEADROOM — ci.yml sits well under GitHub's workflow file size limit, and a gate outside ci.yml fails a PR when any workflow file nears it** - Booked 2026-11-27 (CI-only) from 243 DBBACKSTOP's measurement: main's `ci.yml` is 511,509 bytes, and PR #1405 at 512,355 bytes got a CI run that failed at startup with zero jobs on two pushes, while 511,664 bytes started normally (completed 2026-11-28)
- [x] **Phase 261: UNITSWITCHEDGES — the edge shapes OKXUNITSWITCH routed: a re-pointed key, a first mark on a mixed day, a pre-mark deposit, keys with no early mark, and bills ageing out** - Booked 2026-11-27 by founder ruling (AskUserQuestion, "Book a follow-up phase (Recommended)") from 256 OKXUNITSWITCH review round 3 survivors R3-02, R3-04, R3-05, R3-07 and SF3-01 (completed 2026-12-05)
- [x] **Phase 262: OKXREACHGUARD — a nightly OKX derive never overwrites a stored day older than the bills reach, the flattened August days are restored, and a refused derive keeps its balance reading** - URGENT, booked 2026-11-28 by founder ruling (AskUserQuestion, "Urgent phase now (Recommended)") from the diagnosed `okx-headline-drop` debug session: every nightly OKX derive rebuilds the days older than the 93-day bills reach from funding alone and overwrites the stored realized rows (completed 2026-11-29)
- [x] **Phase 263: OKXREACHEDGES — the edges 262 OKXREACHGUARD routed: flattened per-key rows, the stitched OKX member, the sparse first mark, and mark refusals on other venues** - Booked 2026-11-28 from 262 OKXREACHGUARD's routed limits, including the founder answer on the per-key rows ("Route to follow-up (Recommended)") (completed 2026-12-02)
- [x] **Phase 264: KEYBASE — the Feb..Jun 2026 key-mode base on two OKX keys** - Booked 2026-12-01 from 263 OKXREACHEDGES's PROD read; the founder decides when it starts (completed 2026-12-07)
- [x] **Phase 265: CARRIEDMEDIUMS — the six MEDIUMs carried from v1.22 are fixed or ruled** - Booked 2026-12-01 at the v1.22 close by founder decision ("Book one v1.23 phase (Recommended)"); owns the six MEDIUM `TODOS.md` entries carried from v1.22. Shipped v0.133.139.0 (#1469); closed 2026-12-06 (verification passed). (completed 2026-12-06)
- [x] **Phase 266: KEYAHEADCAP — the no-advance weekly cap releases when a strategy's key has newer days** - Booked 2026-12-06 from the debug session `mt5-strategy-series-stale`, by founder ruling "Narrow the cap (Recommended)" (narrows 214 FRESHTRUTH's "weekly cap, never exclude") (completed 2026-12-06)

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

### Phase 221: SENTRYSCRUB2 — no Sentry event carries PostgREST details or hint from any capture site, and browser captures actually report

**Goal:** No Sentry event, from any capture site, server or browser, carries a PostgREST error's `details` or `hint`, and a capture made in browser code actually reaches Sentry. The last-hop scrub in `scrubSentryEvent` (`src/instrumentation.ts`) drops `details` and `hint` from a non-Error capture's `extra.__serialized__`, so the direct `Sentry.captureException` sites that bypass `scrubCaptureInput` are covered too. Only after that scrub ships does browser code get a client `Sentry.init` running the same scrub, so turning client capture on can never send an unscrubbed event. The auth callback's GoTrue `error` / `error_code` branch logs the error code (short, never `error_description`), so failed verifies become visible. Trigger: founder decisions 2026-11-23, "Book phases: SENTRYSCRUB2, ALERTTRUTH, FLOWKINDS (composite half), DEADLEFTOVERS". Owns `TODOS.md` `[209-SENTRY-DIRECT-CAPTURE-DETAILS]`, `[167.2.1-CLIENT-SENTRY-NOOP]` and `[219-CALLBACK-VERIFY-ERROR-LOG]` (fix directions and gates as written there).
**Requirements**: SCRB-01, SCRB-02, SCRB-03
**Depends on:** none (independent of the MT5 parity phases)
**Success Criteria** (what must be TRUE):
1. A real-SDK envelope test (the in-memory transport in `src/instrumentation.test.ts`) captures a plain object carrying `details` and `hint` sentinels through a direct `Sentry.captureException` call, and neither sentinel reaches the envelope; the test is shown RED before the fix.
2. The scrub lands before, or in the same change as, the browser `Sentry.init`; no build ships a client init without the `details`/`hint` scrub in its `beforeSend`.
3. A `captureToSentry` call in a `"use client"` module produces an event (proved by a test against the client init, not by reading config), and the client event passes through the same scrub as a server event.
4. The auth callback's GoTrue error branch logs the `error_code` value, sliced short, and never `error_description`; a callback test sending `error_code=otp_expired` with the email-change marker asserts it, shown RED before the fix.
5. The three TODOS entries above are deleted in the ship PR and named in its CHANGELOG entry.
6. PROOF-01: each gate above goes RED on pre-fix code or a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY.
**Plans:** 5/5 plans complete

Plans:
- [x] 221-01-PLAN.md — SCRB-01: one arm in `scrubSentryEvent` drops `details` and `hint` from a non-Error capture's `extra.__serialized__`, and the scrub moves to `src/lib/sentry-scrub.ts` so the browser init can import the same function
- [x] 221-02-PLAN.md — SCRB-03: the callback test proves the GoTrue `error_code` log fires on the email-change marker path and never reads `error_description`, RED on the route from before 701e4d9ca
- [x] 221-03-PLAN.md — SCRB-02 build half: `next.config.ts` inlines the usable DSN and the build environment, and appends the DSN's ingest origin to the CSP `connect-src`
- [x] 221-04-PLAN.md — SCRB-02 browser half: a client `Sentry.init` in `src/instrumentation-client.ts` whose `beforeSend` and `beforeSendTransaction` are the shared `scrubSentryEvent`
- [x] 221-05-PLAN.md — real-bundler build smoke, pointer corrections, the three TODOS deletions and the phase gate

### Phase 224: DEADLEFTOVERS — dead SQL, retired job kinds still enqueued and inert plumbing are retired

**Goal:** Dead SQL, the retired `compute_analytics` job family's leftover enqueue and kind rows, and inert plumbing are removed, so nothing in the repo looks alive that is not.
- The dead `get_admin_compute_jobs` function is dropped by migration (migration-reviewer and rls-policy-auditor apply before merge).
- The retired `compute_analytics` family's daily enqueue and its `compute_job_kinds` rows are retired, filed as dead code and never as an outage. They go only after a read-only PROD count of jobs created per day for those kinds shows none.
- Phase 176's inert leftovers (`managerSideKeyIds`, `excludedManagerSide`, the `"legacy"` `equityCurveSource` value) and the reconstruct cap and marker machinery are deleted or given a live caller.
- `src/lib/database.types.ts` stops declaring functions that no longer exist.

⛔ **The `poll_positions` enqueue is NOT retired (founder ruling F-8, 2026-11-23).** PROD measured 2026-11-23: `poll_positions` jobs ran on 21 days between 2026-10-24 and 2026-11-23, for one strategy only. So `enqueue_poll_positions_for_all_strategies` and its `daily_enqueue_tick` caller are live. Widening their cohort is HEAL-05 in v1.22's 227 JOBLEDGER (`FANOUT-COHORT-SIBLING-POLL-01`). This overrides two things that named that enqueue for retirement: the goal and SC-2 as booked, and the `poll_positions` half of the `TODOS.md` entry headed "Retired job kinds still carry a live daily enqueue that has fired nothing since 2026-06-14" (`L2925`).

Trigger: founder decisions 2026-11-23, "Book phases: SENTRYSCRUB2, ALERTTRUTH, FLOWKINDS (composite half), DEADLEFTOVERS". The phase moved to v1.23 by the founder's split ruling the same day. Owns `TODOS.md` `[169-DEAD-ADMIN-JOBS-RPC]`, `[176-INERT-LEFTOVERS]`, `[176-RECONSTRUCT-CAP-MARKER-INERT]`, `[164.5-STALE-GENERATED-TYPES]`, and the `compute_analytics` half of the entry headed "Retired job kinds still carry a live daily enqueue that has fired nothing since 2026-06-14".
⭐ **2026-11-28 (founder decision at the v1.22 pre-audit, "Debt, fix early v1.23 (Recommended)" for INT-01; also in `TODOS.md`):** this phase also owns `[222-FIRST-HOP-SWEEP-CONTACT-SUPPORT]`, to be fixed early in v1.23. `first_hop_enqueue_sweep` (migration `20261124120400`) still writes "... Retry the sync, or contact support if this persists." into `strategy_analytics.computation_error`; the fix re-bases the function on its latest definition, names the contact form instead, updates rows still carrying the old literal by exact match, and adds a SQL gate that fails on "contact support", shown RED first. The entry is deleted in the ship PR.
⭐ **Scope addition, founder ruling 2026-11-28 (via the coordinator), verbatim choice "Debt, fix early v1.23 (Recommended)":** this phase also owns INT-01, `[222-FIRST-HOP-SWEEP-CONTACT-SUPPORT]`. The migration redefines `first_hop_enqueue_sweep` from its latest body with Phase 222's contact-form wording, updates by exact match the `strategy_analytics` rows still holding the old "contact support" sentence, and adds a SQL gate that fails on "contact support", shown RED first. The TODOS entry is deleted at ship.
**Requirements**: DEAD-01, DEAD-02, DEAD-03, DEAD-04, DEAD-05, INT-01
**Depends on:** Phase 227 merged (v1.22's JOBLEDGER). 227 owns seam S3 and widens `enqueue_poll_positions_for_all_strategies` (HEAL-05), which this phase must not touch; DEAD-02's migration re-bases on 227's merged bodies. Otherwise the phase is independent of the MT5 parity phases.
**Success Criteria** (what must be TRUE):
1. `get_admin_compute_jobs` no longer exists on TEST or PROD after the migration applies, and no caller, test or census still names it.
2. No daily enqueue creates or tries to create a job of the retired `compute_analytics` family. The kind is removed from `compute_jobs_kind_check` and `compute_jobs_kind_target_coherence`, so no row of it can be inserted; its `compute_job_kinds` registry row stays, because CI's reference-insert audit refuses a DELETE on a replayed table, and goes with the two Phase 176 kind rows in one later change (extractor `delete:` class, around 2027-01-21). The CHECK removal goes only once a read-only PROD count of jobs created per day for the kind shows none and no queued row of it can still exist. `enqueue_poll_positions_for_all_strategies` and its `daily_enqueue_tick` caller are untouched (F-8). ⭐ **Amended by founder ruling 2026-11-28 (AskUserQuestion via the coordinator), verbatim choice "Block it, delete later (Recommended)".** The booked wording, kept as lineage, was: "Its enqueue code and its `compute_job_kinds` rows go only once two conditions hold: a read-only PROD count of jobs created per day for those kinds (the measurement behind F-8) shows none, and no queued row of those kinds can still exist."
3. `managerSideKeyIds`, `excludedManagerSide` and the `"legacy"` `equityCurveSource` value are deleted together with their tests, and every cap, marker and orphaned item listed in `[176-RECONSTRUCT-CAP-MARKER-INERT]` is removed or given a live caller, with `test_the_d04_inert_helpers_stay` retired or rewritten to match.
4. `src/lib/database.types.ts` declares no function that the schema lacks, and the way it is kept current (regeneration step with a freshness gate, or a recorded decision) is written down.
5. The migration passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding, in the one serial migration lane. These four entries are deleted in the ship PR and named in its CHANGELOG entry: `[169-DEAD-ADMIN-JOBS-RPC]`, `[176-INERT-LEFTOVERS]`, `[176-RECONSTRUCT-CAP-MARKER-INERT]` and `[164.5-STALE-GENERATED-TYPES]`. The retired-kinds entry is deleted once its `compute_analytics` half closes, and the CHANGELOG names F-8 as the reason its `poll_positions` half is not acted on.
6. PROOF-01: each gate above goes RED on pre-fix code or a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. The drop is preceded by a census of `cron.job` commands and RPC callers.
**Plans:** 10 plans

Plans:
- [x] 224-01-PLAN.md — DEAD-04 Python: cap and marker helpers, orphan report, trade-read store and the two retired timeouts removed; removal pin and dropped-object pin (PR-1, wave 1)
- [x] 224-02-PLAN.md — DEAD-04 Python: the crawl's no-caller helpers and the opening_agrees group removed; TS twin comments corrected (PR-1, wave 1)
- [x] 224-03-PLAN.md — DEAD-04 TS: owner key projection drops the two marker columns; reconstruct-note plumbing and twin tests removed (PR-1, wave 1)
- [x] 224-04-PLAN.md — DEAD-03: managerSideKeyIds and excludedManagerSide removed (PR-1, wave 1)
- [x] 224-05-PLAN.md — DEAD-05: types-vs-schema gate, the stale declaration removed, the decision written in the header (PR-1, wave 1)
- [x] 224-06-PLAN.md — DEAD-02: every test fixture moves off the retired kind (PR-1, wave 1)
- [x] 224-07-PLAN.md — DEAD-03: equityCurveSource is "derived" or absent and EquityChart drops the false label; PR-1 whole-tree gate (PR-1, wave 2)
- [x] 224-08-PLAN.md — DEAD-01/02/04: the one migration, its gate and rollback, snapshot, types and parity-pinned TS lists (PR-2, wave 3)
- [x] 224-09-PLAN.md — DEAD-02/04: dead gates deleted, ARM G1 retired, the retired-kind gate flipped, every census moved off one full run (PR-2, wave 4)
- [x] 224-10-PLAN.md — records, PR-2 whole-tree gate, and the blocking schema push with the live catalogue reads (PR-2, wave 5)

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

### Phase 230: MT5NIGHTLY — every MT5 nightly derive ends done on its first attempt, for a named reason

**Goal:** Once 227's per-attempt record holds real nightly runs, the named cause of MT5 `derive_broker_dailies` second attempts is fixed at its root. Then, over seven consecutive nights, every MT5 derive ends `done` with `attempts=1`. Raising retries or a watchdog threshold is not a close. The MT5 derive values that moved without explanation are replayed under both server-clock settings, and each moved value is attributed to the clock switch or to another named cause (`202-MT5-CLOCK-LEAD-01`). This phase is data-gated: its fix cannot be planned before the records exist. The suspected cause is a lease heartbeat shared with HEAL-02, a hypothesis and not a finding. It may land in S3 or S1, and wherever it lands it re-bases on that seam owner's merged bodies.
**Requirements**: MT5D-02, MT5D-03
**Depends on:** Phase 227 deployed, with its per-attempt record holding real nightly MT5 runs (the number of nights is set at plan time from the data); 229 must be merged first if the fix lands in S1. 155.2 freeze, conditional: if the fix or the replay's outcome changes stored values for MM2, MM3 or FX-AI_V, it merges before 155.2 plan 12's recapture or after plan 14, never in between. Research first: read the records. ⭐ 2026-11-25: 155.2 moved to v1.23 HARDEN; this freeze rule still holds until 155.2 plan 12's recapture actually runs (see the milestone-wide rule).
- 2026-11-25, research (`230-DISCUSSION-LOG.md`): the named cause is cross-process contention for the one shared MT5 terminal. The backfill worker's nightly derive and the API process's `poll_allocator_positions` log it into different accounts at once, and the MT5CONC-02 login bracket refuses the read. The HEAL-02 hypothesis is refuted.
- 2026-11-25, founder rulings (AskUserQuestion, relayed by the coordinator, verbatim in `230-CONTEXT.md`). D-01: "Database lease (Recommended)", option text: "One lease row per terminal in the database (with an expiry and an owner token), taken by every MT5 terminal user: derive, holdings poll, balance sync, key validation. A caller that finds it busy waits or gets the existing 'terminal busy' answer. The runbook already calls for this. It needs a small migration and changes no stored values." D-02: "I run it (Recommended)": the coordinator runs the read-only ledger capture on the Railway worker outside 00:40 to 01:40 UTC and replays it with `mt5offset_dry_run`, counts only in records. The seven clean nights count from the lease fix's deploy.
- 2026-11-26, review rounds 1-2 (`230-REVIEW.md`, recorded in `230-CONTEXT.md`): the heal and liveness arms now catch lease-unavailable ahead of busy (SF-M1), and a missing renew RPC mid-hold now self-fences at the loss deadline instead of ending the renew loop (SF-M4, superseding plan 04's "renew stops without bumping the epoch").
- 2026-11-26, shipped as v0.133.91.0 (#1358). The migration was re-stamped at ship to `20261126140000_mt5_terminal_lease.sql`, so it sorts after 238's `20261126130000`. `supabase-migrate.yml` run 45807605366 applied it to TEST and PROD, and the baseline re-dump is v0.133.91.1 (#1365). The status stays `human_needed`: plan 09 needs seven clean nights counted from the first 00:40Z derive after both services carry the lease, and plan 10 needs the coordinator's capture and replay. Neither plan has a SUMMARY yet.

⭐ **Moved to v1.23 HARDEN, 2026-11-27 (founder ruling in chat; recorded here, in both milestone sections, in `230-CONTEXT.md` and in `REQUIREMENTS.md`, per the deviation policy).** Founder (2026-11-27): "let's then move 228 & 230 to the next milestone and after 252 close the current one and start the next one". This section moved from v1.22's section with its content unchanged. Verification stays `human_needed`: plan 09's seven clean nights (the soak runs to about 2026-12-03) and plan 10's capture and replay.
- 2026-12-06, ⭐ founder override of D-02 (recorded here and in `230-CONTEXT.md`, per the deviation policy). Founder, answering "How should 230 close?": "Rebuild and run now". An agent rebuilt the capture script, had it reviewed, ran the `railway ssh` capture in the PROD backfill container and restarted both services. Plan 09: nine clean nights, 2026-11-27 to 2026-12-05. Plan 10: 11 of 11 keys captured. A count-level first pass left 25 of 159 moved values without a named cause. Founder ruling, same day, verbatim: "Keep open, full replay". The full replay ran each derive as it originally ran: its own worker code, its exact time cut and anchor, and its clock. At 15 significant digits it reproduced 202's bands exactly in all six measurable scopes. The 159 values split into 130 from the clock switch, 8 from the equity anchor changing between derives (float rounding), and s8's 21 not attributable because its strategy is gone. s2's and s9's 29 vanished rows are #1196 TINYBASE. SC-3 is met (`230-10-SUMMARY.md`).

**Success Criteria** (what must be TRUE):
1. The cause of MT5 second attempts is named from 227's per-attempt records over real nights before any fix is planned, and the fix lands at that cause.
2. After the fix, seven consecutive nights show every MT5 derive `done` with `attempts=1`, read from stored job rows and recorded with their dates. No retry budget or watchdog threshold was raised. (MT5D-02)
3. Each MT5 derive value that moved without explanation is replayed under both server-clock settings and attributed to the clock switch or to another named cause. The repo's record of the setting alone is not a replay. (MT5D-03)
4. PROOF-01: a test that drives the named cause goes RED on pre-fix code or a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. Any migration passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding, in the one serial migration lane.
**Plans:** 10/10 plans complete

Plans:
- [x] 230-01-PLAN.md — the terminal lease table and its three token-fenced RPCs, proven on the pg-lane (MT5D-02)
- [x] 230-02-PLAN.md — mt5_terminal_lease takes the database lease; two processes never share the terminal, PROOF-01 on production code (MT5D-02)
- [x] 230-03-PLAN.md — the dry run's --days-out flag and the clock-replay runbook with the capture contract (MT5D-03)
- [x] 230-04-PLAN.md — a missing lease RPC degrades loudly, every other database error fails closed (MT5D-02)
- [x] 230-05-PLAN.md — the transient classify arm, the holdings sync-error arm and the two validate arms (MT5D-02)
- [x] 230-06-PLAN.md — the SQL, function and gate-file censuses moved to measured values (MT5D-02)
- [x] 230-07-PLAN.md — [BLOCKING] the migration on the local-stack lane, the live PostgREST test, every suite green (MT5D-02)
- [x] 230-08-PLAN.md — re-stamp rehearsal, the lease runbook, the corrected single-replica note, ship records (MT5D-02, MT5D-03)
- [x] 230-09-PLAN.md — the nightly evidence proven on the lane, then seven nights after both deploys (MT5D-02, human-gated)
- [x] 230-10-PLAN.md — the capture hand-off proven offline, then the coordinator's replay and the per-scope attribution (MT5D-03, human-gated)

### Phase 242: SECRETSHYGIENE — the full history is scanned on a schedule, and the cron service key goes only to named hosts

**Goal:** The full history is scanned for secrets on a schedule, and the cron functions post the service key only to exact named hosts:
- **Full-history scan.** A full-history secret scan runs on a schedule, on the gitleaks 8.30.1 binary already pinned. Two questions are decided at plan time, after the `.planning/WINDOWS.md` entry 61 findings are re-measured: how historical findings are suppressed (commit-scoped `.gitleaksignore` fingerprints, or literals made obviously fake; never a committed `--baseline-path` report), and whether a red scheduled scan may block a redeploy.
- **Cron destinations.** `cron_sync_tick` and `ops_staleness_check` post the service key only to exact named hosts, never through a `.up.railway.app` suffix wildcard. One migration narrows both functions. It is the first S5 migration of v1.23, and 246 re-bases on it. The entry's gate-arm and tab-key guard gaps are closed in the same change.
**Requirements**: SECR-03, SECR-04
**Depends on:** v1.22 closed. If v1.22's 233 put FRESH-02 in `ops_staleness_check()`, this migration re-bases on that body. `scripts/prod-prober/cron-manifest.json` moves with it.
**Success Criteria** (what must be TRUE):
1. A scheduled workflow scans the full history and is green on its first run. Historical findings are suppressed by the method chosen at plan time, and no credential-shaped literal is re-published. (SECR-03)
2. `cron_sync_tick` and `ops_staleness_check` post the service key only to exact named hosts; a SQL gate arm goes RED on a wildcard host. The entry's gate-arm and tab-key guard gaps are closed, each with an arm that goes RED. (SECR-04)
3. PROOF-01: each gate above goes RED on a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. The new SQL arms carry `RED-UNDER` twins. The migration passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding, in the one serial migration lane.
**Plans:** 6/6 plans complete

Plans:
- [x] 242-01-PLAN.md — SECR-03: commit-scoped `.gitleaksignore`, the scheduled full-history scan of main with its count-only dedup issue, the workflow and ignore-file pins, PROOF-01 for the scan (wave 1)
- [x] 242-02-PLAN.md — SECR-04 tracer: one migration narrows the CHECK and all four key-posting functions to the exact two origins and widens the key guard; cron_sync gate arms W1, K1 and P2 (wave 1)
- [x] 242-03-PLAN.md — SECR-04: the prober and ops gates repointed at the new bodies, with W1 and K1 in each (wave 2)
- [x] 242-04-PLAN.md — SECR-04: the analytics settings gate repointed, with U3 (the CHECK), W1 and K1, and the migration's tested manual rollback (wave 2)
- [x] 242-05-PLAN.md — SECR-04: ARMS_FLOOR and every arm census moved to measured values (wave 3)
- [x] 242-06-PLAN.md — Records and the phase gate: the two closed TODOS entries deleted, runbooks and WINDOWS entry 61 updated, all gates and a squash-shaped scan green (wave 4)

### Phase 243: DBBACKSTOP — anon reads only named metric keys, an api_keys write must belong to its caller, and a client role cannot hold a table lock

**Goal:** An anonymous request reads only named metric keys, an `api_keys` write must belong to its caller, and a client role cannot hold a table lock past a timeout:
- **Anon factsheet read.** An anonymous request reads only the named metric keys a factsheet needs, never the whole `metrics_json_by_basis` column.
- **`api_keys` ownership.** A database-level backstop refuses an `api_keys` write whose `user_id` is not the caller's, including an insert through the admin client. Its design gets architecture sign-off at plan time, and `FORCE RLS` on `api_keys` is not the mechanism: it breaks every connect. ⭐ **FOUNDER DECISION 2026-11-26 (the architecture sign-off, "Two-part backstop"):** the backstop is (i) a BEFORE UPDATE trigger that makes `api_keys.user_id` immutable for every role, BYPASSRLS included, and (ii) a BEFORE INSERT check that refuses any insert made outside a sanctioned SECDEF writer function, through a transaction-local fence GUC. The founder accepts the narrowing from "the caller's `user_id`" to "only the audited writer path can insert, and `user_id` can never be repointed". The `validate-and-encrypt` insert, the e2e inserts and the seed inserts move to that writer RPC. ⛔ **CORRECTED 2026-11-26:** the fence is a `current_user` check (a client/API role is refused, a postgres-owned SECDEF writer passes), not a GUC. Migration `20260515114310` already rejected the GUC shape as forgeable. The GUC wording is kept as lineage.
- **Lock hold.** A client role holding UPDATE or DELETE cannot keep a table-wide lock past a set timeout. The timeout mechanism is first proven on TEST to be honoured through PostgREST.
**Requirements**: DBACC-01, DBACC-02, DBACC-03
**Depends on:** Phases 237, 225 and 235 merged (all v1.22): DBACC-01 edits 237's payload-builder select, and DBACC-02's trigger is on `api_keys`, the table 225 changes and 235 reads. DBACC-03's timeout is measured on TEST as a client role before any migration.
**Success Criteria** (what must be TRUE):
1. An anonymous request reads only the named metric keys a factsheet needs; a test fails on a key outside the pinned alias set. (DBACC-01)
2. A database-level backstop, without `FORCE RLS` on `api_keys`, refuses an UPDATE that changes `api_keys.user_id` for every role, and refuses any `api_keys` insert made outside the sanctioned SECDEF writer, including a direct insert through the admin client. (DBACC-02; narrowed by founder decision 2026-11-26. The original wording, "refuses an `api_keys` write whose `user_id` is not the caller's", is kept here as lineage.)
3. A client role holding UPDATE or DELETE cannot keep a table-wide lock past a set timeout. A recorded TEST measurement comes first, showing that PostgREST honours the timeout and that no legitimate request needs longer. (DBACC-03)
4. PROOF-01: each gate above goes RED on a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. Each migration passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding, in the one serial migration lane.
**Plans:** 10 plans

Plans:
**Wave 1**
- [x] 243-01-PLAN.md — DBACC-03: TEST REST measurement of the client-role timeouts (PR-A, wave 1)
- [x] 243-03-PLAN.md — DBACC-01(a): 21-alias by-basis projection in the payload builder (PR-A, wave 1)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 243-02-PLAN.md — DBACC-03: migration pins anon 3s / authenticated 8s, plus a pg-lane gate (PR-A, wave 2)
- [x] 243-04-PLAN.md — DBACC-01(a): OG route reads the aliases (PR-A, wave 2)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 243-05-PLAN.md — DBACC-02 step 1: insert_api_key writer RPC and user_id immutability trigger (PR-A, wave 3)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 243-06-PLAN.md — DBACC-02 step 2: validate-and-encrypt writes through the RPC (PR-B, wave 4)
- [x] 243-07-PLAN.md — DBACC-02 step 2: live-DB test seeds move to the RPC (PR-B, wave 4)
- [x] 243-08-PLAN.md — DBACC-02 step 2: e2e, script, integration and Python seeds move to the RPC (PR-B, wave 4)

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 243-09-PLAN.md — DBACC-01(b): anon loses the metrics_json_by_basis column (PR-B, wave 5)

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 243-10-PLAN.md — DBACC-02 step 3: the INSERT fence, a current_user allow-list (PR-C, wave 6)

### Phase 244: ACCESSGUARDS — an owner read without its key id fails to compile, every route writes its audit row, and the watchlist RLS runs in CI

**Goal:** An owner read without its key id fails to compile, every route writes its audit row or carries an exemption, and the watchlist RLS assertions run in CI:
- **Compile guard.** An owner-surface read that lacks `api_key_id` fails to compile (`src/lib/types.ts`). ⭐ Founder decision 2026-11-27 ("Accept as narrowed"): met as narrowed — the compile guard (a public row cannot pass as `Strategy`) plus the blocking CI source-scan pin over cast-typed owner selects and its cast-site census; owner reads typed by casts are not compiler-checked. The shared StrategyTable/StrategyGrid optional-key remainder stays on TODOS `170.6.1.1-API-KEY-ID-OPTIONAL-OWNER-GUARD`.
- **Audit rows.** Each of the six routes outside the audit-log law writes an audit row, or carries a recorded founder exemption. The exact-set allowlist only shrinks. ⭐ Founder decision 2026-11-26 ("Approve as proposed", recorded in `244-CONTEXT.md`): partner-import's `profiles` upsert is covered by its `admin.partner_import` roll-up row; the two flag-monitor `ZERO_DENOM_STREAK_KEY` upserts (internal cron counter) and the three `strategy_analytics` 'failed' stamps in keys/sync and finalize-wizard (derived compute state) are founder exemptions. The allowlist goes 6 to 0.
- **Watchlist in CI.** The `discovery-watchlist` RLS and auth assertions (the MEDIUM half of `158-OPS-03`) run in CI and can fail there.
**Requirements**: DBACC-04, DBACC-05, DBACC-06
**Depends on:** nothing hard.
**Success Criteria** (what must be TRUE):
1. An owner-surface read that lacks `api_key_id` fails to compile, shown by a type-level test. (DBACC-04)
2. Each of the six routes writes an audit row or carries a recorded founder exemption, and the exact-set allowlist only shrinks. (DBACC-05)
3. The `discovery-watchlist` RLS and auth assertions run in a CI job, and a neutered policy turns that job red. (DBACC-06)
4. PROOF-01: each gate above goes RED on a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY.
**Plans:** 4 plans

Plans:
- [x] 244-01-PLAN.md — DBACC-04 compile guard: required Strategy.api_key_id, PublicStrategy and PublicRankedStrategyRow, shared list components relaxed, type test under tsc, PROOF-01
- [x] 244-02-PLAN.md — DBACC-05 audit law: partner-import pragma moved into the window, five founder-exemption pragmas, allowlist 6 to 0, PROOF-01
- [x] 244-03-PLAN.md — DBACC-06 part 1: watchlist spec run as-is on the local-stack lane, spec-local repairs, RLS and proxy neuters (PROOF-01), lane teardown
- [x] 244-04-PLAN.md — DBACC-06 part 2: spec wired into e2e-seeded, census 26 to 27, wiring pin, PROOF-01

### Phase 245: ALERTPAGE — an MT5 outage pages once, recovers once and closes once, and every paging failure is loud

**Goal:** The Python paging path follows an episode lifecycle: open once, recover once, close once. The files are `services/ops_alert.py`, `mt5_outage_alert.py`, `mt5_relogin.py`, `ops_alert_open.py` and `mt5_validation_liveness.py`.
- **Episodes.** An MT5 outage episode produces exactly one open, one recovered and one close. This holds through a relapse within the hour, through a second healthy reading during the held recovery wait, and when relaunch debt is paid outside the heal tick's check.
- **Sentry credit.** An outage is credited to Sentry only when a notification can actually go out.
- **Close budget.** A Sentry-credited recovery closes the open page within the probe tick's time budget.
- **Loud failures.** Every failure on the paging path logs at ERROR or as a Sentry event, never at WARNING.

`sentry-sdk` stays on 2.x, because 3.0 removes a hook the redaction depends on.
**Requirements**: ALRT-01, ALRT-02, ALRT-03, ALRT-04
**Depends on:** nothing hard (first in the alerting order). It shares `ops_alert.py` with 246, which edits `_admit_through_window` while this phase edits the Sentry credit, so plan write scopes are listed by symbol.
**Success Criteria** (what must be TRUE):
1. An MT5 outage episode produces exactly one open, one recovered and one close. Each case runs as a test on a fake clock across several ticks: a relapse within the hour, a second healthy reading during the held wait (no duplicate RECOVERED, no false "restarted"), and relaunch debt paid outside the heal tick's check. (ALRT-01)
2. An outage is credited to Sentry only when a notification can go out. A capture with no event id, or one inside the rule's action interval, is not credited, and the alert path signals that. (ALRT-02)
3. A Sentry-credited recovery closes the open page within the probe tick's time budget. (ALRT-03)
4. Every failure on the paging path, including a failed open-record write and the path's own handlers, logs at ERROR or as a Sentry event, never at WARNING. (ALRT-04)
5. PROOF-01: each gate above goes RED on a neutered copy with its named arm first (for example "paged 2 times, expected 1"). It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. Real delivery is PROD-only and gets a dated drill reading.
**Plans:** 4/4 plans complete

Plans:
- [x] 245-01-PLAN.md — episodes (ALRT-01): an in-flight guard so a second healthy reading during the held recovered wait sends no duplicate or false "restarted" notice; a level-triggered relaunch-debt settle at the top of every heal tick; a relapse pinned as one row opened and closed per episode
- [x] 245-02-PLAN.md — Sentry credit and close budget (ALRT-02, ALRT-03): no credit for a capture with no event id or inside the live rule's 60-minute action interval, said at ERROR; one startup ERROR for an unset DSN in production; `PROBE_TICK_BOUND_S` covers the lease release RPC and both inline open-page calls, pinned by a call count
- [x] 245-03-PLAN.md — loud failures (ALRT-04): every paging-path arm at ERROR under an AST pin with mutants and a by-symbol allowlist (the scrub-reader arms ALERTREADERS owns are excepted); the monitor feeds an overrun probe as a `tick_deadline` reading; the seven TODOS entries this phase owns deleted
- [x] 245-04-PLAN.md — dated PROD drill reading (success criterion 5), human-gated and run after the ship: one `drill` page, credited, confirmed arrived by the founder

### Phase 246: ALERTREADERS — every alert reader sees every row, reports its own delivery failure and pages per account

**Goal:** Every alert reader sees every row and reports its own failures:
- **Delivery.** `ops_staleness_check` reads its own delivery outcome from `net._http_response`; a queued pg_net request is never taken as delivered.
- **Scrub reader.** The scrub reader reads every row since its last tick, and a second same-cause failure within an hour is paged.
- **Paging level.** One key failing two syncs in a row does not page every hour. Paging happens at account or cohort level, followed by one recovered notice.
- **Match-engine cron.** A failed match-engine cron run produces a readable signal outside the cron. Whether a tick that processes nothing counts as a failure is a founder ruling at plan time. ⭐ **2026-12-01 founder ruling, "Only real failures (Recommended)":** a tick fails on non-2xx, timeout, no response, or a 200 whose status is total_failure, degraded, kill_switch_unavailable or empty_universe. disabled and no_allocators are not failures. ok/partial with processed:0 is healthy.

The SQL members re-base on 242's narrowed S5 body. Every new check appears in `scripts/prod-prober/cron-manifest.json`.
⭐ **2026-11-28 (founder decision at the v1.22 pre-audit, "Own it in v1.23 (Recommended)"; also in `TODOS.md`):** this phase also owns `[233-STRATEGY-FRESHNESS-UNWATCHED]`: strategy-mode return series have no freshness check. It closes when a strategy-mode freshness comparison with a founder-ruled rule exists, or the founder rules the gap accepted. The entry is deleted in the ship PR. ⭐ **2026-12-01 founder ruling, "Trails its key >2d (Recommended)":** a non-archived strategy with an api key pages freshness-stale (strategy tag) when its newest strategy-mode day trails its key's newest key-mode day by more than FRESHNESS_BOUND_DAYS (2). It goes in the same prober freshness arm, and nothing pages twice.
**Requirements**: ALRT-05, ALRT-06, ALRT-07, ALRT-08
**Depends on:** Phase 242 merged. This phase re-bases `ops_staleness_check()` on 242's narrowed body, and two open PRs never each carry a full copy of the function.
**Success Criteria** (what must be TRUE):
1. `ops_staleness_check` reads its own delivery outcome from `net._http_response` and reports a failed delivery; a test drives a pg_net 401. (ALRT-05)
2. The scrub reader reads every row since its last tick. A second same-cause scrub failure within an hour is paged, not marked paged and dropped. (ALRT-06)
3. One key failing two syncs in a row does not page every hour. Paging happens at account or cohort level, followed by one recovered notice. (ALRT-07)
4. A failed match-engine cron run produces a readable signal outside the cron, and the check is in the prober cadence manifest, so its absence pages. (ALRT-08)
5. PROOF-01: each gate above goes RED on a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. New SQL arms carry `RED-UNDER` twins. The migration passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding, in the one serial migration lane.
**Plans:** 11/11 plans complete

Plans:
- [x] 246-01-PLAN.md — route and heartbeat (ALRT-07): `ProberCadenceAlert` gains a backward-compatible `event` (outage or recovered) and `subjects`; the cron_sync heartbeat carries `run_failed` and the non-ok keys as md5-8 `non_ok_key_tags`
- [x] 246-02-PLAN.md — scrub reader failures (ALRT-06): three read failures in a row page `reader_failed`, one recovered notice follows, and the handlers ALERTPAGE allowlisted for this phase log at ERROR and leave its pin
- [x] 246-03-PLAN.md — match-engine signal (ALRT-08): the prober's cron-obs arm judges each match-engine tick by its response body status under the founder's 2026-12-01 ruling; an unreadable body is a defect
- [x] 246-04-PLAN.md — delivery read (ALRT-05): the one new migration copy of `ops_staleness_check()` reads its previous tick's pg_net request ids back from `net._http_response` and writes a named delivery failure to its own observer row, with a pg_net 401 arm
- [x] 246-05-PLAN.md — scrub cursor (ALRT-06): the scrub reader reads every row newer than its cursor, oldest first, in a bounded batch with a cold-start lookback; a second same-cause failure pages under a row-identity cause
- [x] 246-06-PLAN.md — delivery in the prober (ALRT-05): an absent `ops_staleness_check` observer row inside the cadence, or a recent failed delivery, is a prober defect
- [x] 246-07-PLAN.md — paging level (ALRT-07): cohort and per-account episodes in `ops_staleness_check` page once, re-post only on a confirmed failed delivery, and close with one recovered notice
- [x] 246-08-PLAN.md — strategy freshness (`[233-STRATEGY-FRESHNESS-UNWATCHED]`): the prober freshness arm pages a strategy whose newest strategy-mode day trails its key's by more than `FRESHNESS_BOUND_DAYS`, never twice
- [x] 246-09-PLAN.md — migration companions (ALRT-05, ALRT-07): function snapshot, lane-proven rollback, parity test and census subjects follow the new migration
- [x] 246-10-PLAN.md — censuses (ALRT-05, ALRT-07): `ARMS_FLOOR` and the census tests move with the new SQL arms
- [x] 246-11-PLAN.md — post-merge reading (ALRT-05, ALRT-07), human-gated and run after the migration PR merges: the TEST and PROD applies confirmed, PROD read back (body, TTL, first observer row's keys), re-dump MATCH

### Phase 247: SENTRYHELD — a failing anonymous read reports exactly once, and the landing page at most once per window

**Goal:** A failing anonymous read produces exactly one tagged Sentry event that arrives, because the capture is held before the throw. A landing page view with failing social-proof stats produces at most one Sentry event per throttle window. The change is caller-only (`failAnonRead` in `src/lib/queries.ts`, `getSocialProofStats` on the landing page). `captureToSentry` keeps its signature, and `after()` lives at the call site, because client components import `sentry-capture.ts`. The phase runs after 221: research left the order open (FEATURES and ARCHITECTURE found no file conflict, PITFALLS said land after 221), and the roadmap takes PITFALLS's order so the capture path changes one phase at a time.
**Requirements**: HELD-01, HELD-02
**Depends on:** Phase 221 merged.
**Success Criteria** (what must be TRUE):
1. A failing anonymous read produces exactly one tagged Sentry event that arrives, because the capture is held before the throw. (HELD-01)
2. A landing page view with failing social-proof stats produces at most one Sentry event per throttle window, and the first one is always sent. (HELD-02)
3. PROOF-01: each gate above goes RED on a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY.
**Plans:** 1 plan

Plans:
- [x] 247-01-PLAN.md — HELD-01 and HELD-02: `failAnonRead` hands its one tagged capture to `after()` before the throw (microtask fallback, thrown error unchanged); the landing page sends one aggregated, held event per view behind one page-level `shouldCaptureNow` key (at most one per 60 s window per instance, first always sent, per-stat log unconditional); both holds await a Sentry flush (review round 1); fourteen PROOF-01 neuters; the two TODOS entries deleted

### Phase 248: SQLGATES2 — SQL gate censuses fail when an axis drifts, and apply-test tells a seeded ledger row from an applied migration

**Goal:** Census and gate pins fail when an axis drifts, and `apply-test` tells a seeded ledger row from an applied migration:
- The anon strategies-projection census derives every axis from its source of truth, the route list from `PUBLIC_ROUTES`.
- Every hidden-column exemption in the anon grants gate is asserted to be denied to anon.
- The trade-fetch provenance gate gets its `RED-UNDER` twins, a CHECK-definition check, a rollback backup, and read and write denial arms.
- `apply-test` tells a seeded ledger row apart from an applied migration without loosening its refusal.
- The contradictory comments in applied migration `20260907130000` are corrected forward, never in place. This comes after the CLI plan reading and after the `apply-test` fix.
**Requirements**: SQLG-01, SQLG-02, SQLG-03, SQLG-04, SQLG-05
**Depends on:** nothing hard. The internal order is SQLG-04 before SQLG-05.
**Decisions (2026-12-01, discuss):** SQLG-05 ships with NO new migration. Applied `20260911130000` already carries both corrections to `20260907130000`, so the phase adds the CLI plan reading, a byte pin plus a check that the corrections survive, and a forward-corrections register. SC-5's migration-reviewer and rls-policy-auditor clause is N/A because no migration ships (main session's call). SQLG-04 takes (a) a TEST-ledger classification of the pushed versions before the empty-set refusal and (b) a PROD apply that refuses any planned version not proven on TEST (founder: "Accept (a)+(b) (Recommended)"). Extension of (a)/(b), approved by the main session as within that intent: a push whose range changes no `supabase/migrations/<version>_*.sql` file (for example a down/-only edit) is tolerated as the exact `noop_verdict=no-version-changed`, on TEST and in PROD's ZERO guard. Any range-read error refuses. Reason: SQLG-03's rollback-file edit would otherwise red this phase's own merge. One PR. Full record in `248-CONTEXT.md`.
**Success Criteria** (what must be TRUE):
1. Adding a public route without the anon strategies-projection census fails CI by name, because every axis is derived from its source of truth. Every hidden-column exemption in the anon grants gate is asserted denied to anon. (SQLG-01, SQLG-02)
2. The trade-fetch provenance gate carries `RED-UNDER` twins, a CHECK-definition check, a rollback backup, and read and write denial arms. (SQLG-03)
3. `apply-test` tells a seeded ledger row apart from an applied migration, proven on both states, without loosening its refusal. Its documented remedy never sends a migration to PROD without crossing TEST. (SQLG-04)
4. The contradictory VAC-04 acknowledgement blocks and the inverted check-6 note in `20260907130000` are corrected forward, and the applied file is unchanged. (SQLG-05)
5. PROOF-01: each gate above goes RED on a neutered copy, or on a fake member added to its source of truth, with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. The mutation floors and gate-family registries move in the same PR. The forward correction passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding, in the one serial migration lane.
**Plans:** 5/5 plans complete

Plans:
- [x] 248-01-PLAN.md — census axes (SQLG-01): route axis derived from `PUBLIC_ROUTES` with the anon gate pinned, `/strategy` the only reasoned exclusion, exemptions pinned by select text and auth literal, all 10 `queries.ts` strategies readers classified by enclosing declaration
- [x] 248-02-PLAN.md — SQL gates (SQLG-02, SQLG-03): GRANT 5a/5b; provenance arms 1b-3b, 4b, 7-8b and the item-5 arms 9/9b on the real stamp trigger; counted, access-revoked rollback backup; `ARMS_FLOOR` and the census pins moved by measurement
- [x] 248-03-PLAN.md — apply-test (SQLG-04 a, TEST half): pushed range via `pushRangeFiles`, per-version ledger classification, exact `no-version-changed` / `already-applied-on-test` verdicts, `proven_versions` and `noop_verdict` job outputs
- [x] 248-04-PLAN.md — PROD apply (SQLG-04 b): refuses any planned version not proven on TEST before its push, zero guard tolerates only `no-version-changed`, no message routes around TEST, runbook remedy
- [x] 248-05-PLAN.md — forward correction and housekeeping (SQLG-05): CLI plan reading and PG17 run of both gates on the local stack, byte pin and register for `20260907130000`, five closed TODOS entries deleted and their citations repointed, SQLG-01..05 marked after the phase gate

### Phase 249: TESTLANES — every live-DB lane test executes, a fence timeout fails, lint agrees cold and warm, and the PROD image crash risk is measured

**Goal:** Every test lane runs what it claims:
- **Live-DB ledger.** The live-DB execution ledger reads `ENTRY_COUNT = 0` with no assertion weakened. The wizard RPC role-gate failure (42501) is resolved by a migration or by an invariant, a founder ruling at plan time.
  - **Founder ruling 2026-12-01:** "Re-seed as service (Recommended)". Each wizard arm's seed is re-pointed to a `service_role` `create_wizard_strategy` call and keeps its assertion; an invariant is added that an `authenticated` call is refused with "permission denied for function". No migration.
  - **Ruling relayed by the main session 2026-12-01 (the 7th line, P916):** "Take option C. This is a root-cause product fix, which is house policy, so it needs no founder escalation." `sanitize_user` wrote `banned_until = 'infinity'`, which GoTrue cannot read; one migration (20261201150000) writes a finite far-future ban instead.
- **Fence timeouts.** A sustained read timeout on a fence RPC fails the test and never skips it green, and `rpc` is not put back on the retried side.
- **Lint cache.** The lint gate reports the same warnings with a cold cache and a warm one.
- **PROD image.** Whether PROD's Postgres image crashes a backend on a function EXECUTE denial after `SET ROLE` is measured locally on that image version, never against PROD. The verdict is recorded, and if the image crashes, the exposure is fixed.
  - **Founder ruling 2026-12-01 (LANE-04 verdict: .104 crashes on SET ROLE + refused EXECUTE; `GRANT <role> TO CURRENT_USER` crashes .104 and .113):** "Rule now, upgrade later (Recommended)". A dated interim CLAUDE.md rule bans both shapes in any PROD or TEST session; the TODOS entry stays as a founder-owned infra item (upgrade PROD Postgres to 17.6.1.113 or later when a restart window suits; V3 stays after the upgrade); the author-time migration guard is booked as a TODOS entry, not built in 249.
**Requirements**: LANE-01, LANE-02, LANE-03, LANE-04
**Depends on:** nothing hard. The lane pin stays at `17.6.1.113` or above.
**Success Criteria** (what must be TRUE):
1. The live-DB execution ledger reads `ENTRY_COUNT = 0` with no assertion weakened, and the wizard RPC role-gate failure is resolved per the founder's ruling. (LANE-01)
2. A sustained read timeout on a fence RPC fails the test, never skips it green, and `rpc` stays off the retried side. (LANE-02)
3. The lint gate reports the same warnings with a cold cache and a warm one. (LANE-03)
4. The function-denial crash is measured on PROD's image version in a local container, never against PROD. The verdict is recorded, and a crash is followed by a fix of the exposure. (LANE-04)
5. PROOF-01: each gate above goes RED on a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. No ledger line is added, and no `skipIf` either. A migration, if the founder picks one, passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding, in the one serial migration lane.
**Plans:** 5/5 plans complete

Plans:
- [x] 249-01-PLAN.md — LANE-02: a sustained fence RPC timeout fails, single-call helper, rpc stays non-idempotent (wave 1)
- [x] 249-02-PLAN.md — LANE-03: the lint gate runs without the ESLint result cache, pinned cold equals warm (wave 1)
- [x] 249-03-PLAN.md — LANE-01: sanitize_user writes a finite far-future ban (Route C migration, founder ruling relayed 2026-12-01: "Take option C") plus a finite-ban pin (wave 1)
- [x] 249-04-PLAN.md — LANE-01: wizard arms re-seeded as service_role with the grant invariant, ledger to ENTRY_COUNT = 0 (wave 2, after 03)
- [x] 249-05-PLAN.md — LANE-04: supautils function-denial crash measured on 17.6.1.104 and 17.6.1.113 locally, verdict to the founder (wave 3)

### Phase 254: OPENINGDEPOSIT — a deposit dated the day before a key's first return is its opening deposit on every venue

**Goal:** A deposit dated exactly the day before a key's first return counts as that key's opening deposit on every venue, not only on Deribit and MT5. Today `replay_key_equity` in `analytics-service/services/allocator_equity_derive.py` treats such a deposit as an opening deposit only for `FULL_HISTORY_VENUES` (Deribit, MT5). On any other venue it lands outside the key's window and is reported as `out_of_window_flow`, which degrades a book whose history is in fact complete. Source: an allocator book on PROD carries `out_of_window_flow` from one Bybit key, and that flow is the key's opening deposit, dated one day before its first return. The founder ruled on 2026-11-26: "Exempt it, book for v1.23".
- **The fix is narrow.** An opening-run exemption in `replay_key_equity`: a flow dated exactly one day before the key's first return is its opening deposit, whatever the venue.
- **Not the fix.** Widening `FULL_HISTORY_VENUES`. That set is shared with the D-13 zero-start checks, which must keep their meaning.
**Requirements**: TBD
**Depends on:** nothing hard.
**Success Criteria** (what must be TRUE):
1. On a non-Deribit, non-MT5 venue, a deposit dated exactly the day before a key's first return is that key's opening deposit, and it is not counted in `out_of_window_flows`. A test drives this on a Bybit-shaped fixture.
2. A deposit two or more days before the first return, and a flow on any later day outside the window, are still reported as `out_of_window_flow`.
3. `FULL_HISTORY_VENUES` and the D-13 zero-start checks are unchanged, and a test pins that.
4. PROOF-01: each gate above goes RED on pre-fix code or a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY.
**Plans:** 1/1 plans complete

Plans:
- [x] 254-01-PLAN.md — the opening-deposit exemption in `replay_key_equity` (deposit only, off full history, count flag `opening_deposit_exempted`), the SC-1/SC-2/SC-3 and writer-basis arms, the old-rule tests reworked, the full suite against a HEAD baseline, and PROOF-01 neuters N1 to N10

### Phase 255: NULLANCHOR — an OKX, Bybit or Deribit fills read that fails after the daily store never leaves a span the next run skips

**Goal:** A fills read on OKX, Bybit or Deribit that raises, is rate limited (429) or is cancelled after Phase 251's daily `sync_trades` store never leaves a span that the next run's seed skips, on a NULL `last_fetched_trade_timestamp` column and on a set column with no stored fill alike. This is `[253-NULL-COLUMN-ANCHOR-ALL-VENUES]`, which is live today: the Railway production `USE_RAW_TRADE_INGESTION` is `true` on both analytics services, and PROD holds OKX, Bybit and Deribit keys.
- **Founder ruling 2026-11-26 (AskUserQuestion), verbatim: "Keep it on, fix records".** The switch stays on. This phase gives the entry its v1.23 owner. Booked with `/gsd-phase` add and placed in v1.23 HARDEN by hand, as Phase 254 was.
- **Fix direction (from the `TODOS.md` entry, a decision for this phase):** an `advance_sync_cursor` anchor covers only the NULL column, because that RPC cannot lower a set column. Two directions cover both cases. One extends the Phase 253 per-strategy re-read bound to these venues: a provisional bound written at the seed before the daily store, and the daily store held when the bound cannot be recorded. The other holds the daily store until the fills read has run, which changes Phase 251's ordering. Holding the worker's own store does not stop `cron_sync` or `/fetch-trades` from storing daily rows.
**Requirements**: TBD
**Depends on:** nothing hard. It re-bases on Phase 253's bound table and RPC if it extends them.
**Success Criteria** (what must be TRUE):
1. For each of OKX, Bybit and Deribit, on a NULL column and on a set column with no stored fill, with a 429, a cancel and a plain raised read from the fills read after run 1 stored a daily row, run 2's walk start is at or before run 1's seed. Each arm is RED on `origin/main` today.
2. Binance's Phase 253 behaviour and `advance_sync_cursor`'s callers do not regress, and a test pins that.
3. The `TODOS.md` entry `[253-NULL-COLUMN-ANCHOR-ALL-VENUES]` is deleted in the ship PR and named in its CHANGELOG entry.
4. PROOF-01: each gate above goes RED on pre-fix code or a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY.
**Plans:** 3 plans

Plans:
- [x] 255-01-PLAN.md — the gate before the fix: the SC-1 two-run matrix for OKX, Bybit and Deribit (30 arms) measured RED at HEAD, and the SC-2 pin on `advance_sync_cursor` and the Binance-only flags
- [x] 255-02-PLAN.md — the fix: the Phase 253 per-strategy re-read bound extended to OKX, Bybit and Deribit inside `run_sync_trades_job`, no migration
- [x] 255-03-PLAN.md — PROOF-01 neuters N1 to N10 (each named arm RED, restored from a byte backup, GREEN) and the SC-3 ship hand-over

⭐ **Shipped 2026-11-27 as v0.133.104.0 (#1395).** `255-VERIFICATION.md` is `passed`: SC-1, SC-2 and SC-4 verified, SC-3 met at ship (the `[253-NULL-COLUMN-ANCHOR-ALL-VENUES]` entry is deleted from `TODOS.md` and named in the v0.133.104.0 CHANGELOG entry). `255-SECURITY.md`: 0 open threats. Recorded deviation from SC-1's wording: four arms (`okx/bybit/deribit-null-plain`, `okx-null-trunc`) were already GREEN on unmodified code through the Phase 232 bootstrap anchor and are kept as regression pins.
⭐ **FOUNDER DECISIONS 2026-11-27 (AskUserQuestion at the Phase 255 close; recorded here and in `255-CONTEXT.md`), verbatim:**
- For `[255-OKX-PAGER-BACKFILL]`: **"Re-read now (Recommended)"**. The affected OKX strategies' full available history is re-read now through the product's own path. The backfill is done outside this phase, and its result is recorded in a later commit on the records branch. ⭐ **Result:** the backfill ran 2026-11-27 about 16:00Z on PROD through the product's own path. No cursor reset was needed: all three strategies' fills cursors and newest stored fills were already older than the OKX begin floor, and no re-read bound row existed, so the queued read's seed was clamped to the floor (`okx_fills_reach_clamped`) and walked the whole reachable span. One `sync_trades` job per strategy was enqueued through `enqueue_compute_job`, as the wizard does, after confirming the analytics service runs `2fda7ab31` or later on Railway. All three `sync_trades` jobs ended `done`, with no `sync_truncated_*` or `phase2_fill_ingestion_failed` flag and no bound row left. Stored OKX ETHUSDTSWAP fills: 100 -> 1182, 106 -> 1188 and 200 -> 1282 (total fills 3316 -> 4409, 106 -> 1199, 200 -> 1293), now running to 2026-11-20, so every read paged far past one 100-row page. The fills stored before Phase 255 all predate the floor (the newest was 2026-08-19), so the spans the one-page pager dropped before then are outside `fills-history`'s reach and were NOT recovered; only the OKX archive endpoint could reach them. No headline figure moved: each chained `derive_broker_dailies` ended `failed_final` with `realized read incomplete (daily_pnl_non_usd_okx)`, the same refusal every daily derive of these strategies has hit since at least 2026-11-25 (owned by Phase 256 OKXUNITSWITCH), so `strategy_analytics.computed_at` and its metrics are unchanged. The same Phase-1 refusal holds `last_fetched_trade_timestamp`, so later reads re-walk from the floor and the unique index absorbs the overlap. The entry is deleted from `TODOS.md`.
- For `[253-CRON-MOVES-SEED-WHILE-BOUND-RPC-DOWN]` and `[255-BYBIT-DEADLINE-NO-PROGRESS]`: **"Fix both in a follow-up (Recommended)"**. Both are owned by Phase 257 SEEDHOLD.
- `[255-OKX-BEGIN-REACH-PROBE]` has no ruling yet and stays booked in `TODOS.md`.


### Phase 256: OKXUNITSWITCH — an OKX account that moves from USDT into a coin is reported in USD up to the switch and in that coin after it, on every surface, and its frozen derives recover

**Goal:** An OKX account whose P&L was in USDT and which then moves into a coin is reported in USD up to the switch and in that coin after it, on every surface, and the derives that fail today end `done` and unfreeze the strategies they hold. No reader supports a series that changes unit today: the native-unit machinery (`services/account_unit.py`, `api_key_nav_marks.native_unit`, the BTCUSDVIEW USD view in `services/native_to_usd.py`, `benchmark.read_btc_closes`) gives one unit per key for its whole history.
- **Founder ruling 2026-11-27 (AskUserQuestion), verbatim: "USD before 11-15, BTC after".** It picked option C of four (A: stay in USD and convert each BTC bill at the day's close; B: BTC for the whole history; C: USD before the switch and the coin after; D: keep the refusal). The date 11-15 is the founder's reading of this one account, and the phase derives it from data.
- **What is failing (measured read-only on PROD 2026-11-27, no ids recorded here).** One OKX account, stored as 4 keys, has ended 7 derive jobs `failed_final` every night since 2026-11-24 (4 key-mode and 3 strategy-mode), `error_kind=permanent`, `realized read incomplete (daily_pnl_non_usd_okx)`. Its 3 strategies are frozen at their last good figures (`read_refusal_kept_figures`). Every night from 11-16 to 11-24 those jobs ended `done`.
- **Cause.** Phase 232-03's VREAD-06 refusal, in the OKX branch of `fetch_daily_pnl` in `analytics-service/services/exchange.py`, trips on 11 bills with `ccy=BTC` and a non-zero `pnl + fee` (the census read `{'BTC': 11}` of about 1300 bills; every other bill is USDT or zero). They are most likely the fees, charged in BTC, on the spot BTC-USDT buys of 11-15 and 11-21. That is inferred from holdings and dates, not proven from a raw bill, because no bill is stored. 232-CONTEXT Q3 recorded this exact case as a known refusal. ⛔ **CORRECTED 2026-11-27 (Phase 256 research):** the buy days by UTC bill timestamp are 2026-11-14 and 2026-11-20; 2026-11-15 and 2026-11-21 are the holdings asof labels, which describe the end of the previous UTC day. The derived switch is: last USD return day 2026-11-14, first BTC return day 2026-11-15, which is the founder's "USD before 11-15, BTC after". The "11-15 and 11-21" wording above is kept as lineage; `232-CONTEXT.md` carries the same correction. ⛔ CORRECTED 2026-11-27 (founder rulings on review findings CR-01 and R2-01, "≥95% coin and stays (Recommended)"): the switch is now the first day the coin is at least 95% of account value and stays so, so the derived switch is last USD return day 2026-11-20, first BTC return day 2026-11-21. The 11-14/11-15 reading in this sentence is kept as lineage.
- **History.** A USDT-margined ETHUSDT swap from May to 11-12, an all-USDT account on 11-13 and 11-14, then spot BTC buys. About 99.7% of its value is BTC today.
- **The part this phase reverses.** 232-03's VREAD-06 refuses any non-stable `ccy` by name with no price source. For a coin the account has switched into, this phase books the bills in that coin's segment instead of refusing. Other coins that appear with no switch still refuse by name.
- **Not the fix.** Re-reporting the key in BTC for its whole history (option B), converting each BTC bill to USD at a daily close while keeping one USD series (option A), or raising or removing the refusal. The founder chose a two-unit series.
- **Founder answers 2026-11-27 (AskUserQuestion, during discuss), verbatim option labels:** headline KPIs "Whole record in USD (Recommended)" (full history in USD, the BTC segment converted at each day's BTCUSDVIEW close, passing the total-record KPI gate, with a note naming the switch); charts "One chart, marked switch (Recommended)"; composites, allocator books and the USD view "USD, BTC part converted (Recommended)" (consistent with 164.6.6.2 D-13/D-15); copy "In USD to 14 Nov, in BTC from 15 Nov" wherever the unit appears, built from the derived switch date. Recorded in `256-CONTEXT.md`.
- **Founder ruling 2026-11-27 on review finding CR-01, verbatim: "Move switch to coin majority".** The switch day is the first day the coin is the clear majority and stays so (2026-11-21 for this account, not 11-15). Mixed days before it are reported in USD, with transition fee bills valued at their day's close; an account with no persistent majority yet refuses by name. The copy dates come from the computed switch day. This supersedes the 11-15 reading for this account. Recorded in `256-CONTEXT.md`.
- **Founder ruling 2026-11-27 on review finding R2-01, verbatim choice: "≥95% coin and stays (Recommended)".** It supersedes the "coin majority" wording above: the switch day is the first day the coin is at least 95% of account value and stays so (11-21 for this account, since a plain majority would give 11-15 on the measured 75% BTC). 11-15 to 11-20 are USD days at true values, and the copy reads "In USD to Nov 20, 2026, in BTC from Nov 21, 2026". Recorded in `256-CONTEXT.md`.
- **Founder rulings 2026-11-27 after review round 3, verbatim choices:** R3-03 "<50% for 7 days (Recommended)" (95% decides only when the switch happens; a switch back needs 7 consecutive days under 50%), and the survivors "Book a follow-up phase (Recommended)" (R3-01, SF3-02, SF3-03, R3-06 fixed before ship; R3-02, R3-04, R3-05, R3-07, SF3-01 booked as one v1.23 follow-up phase). Recorded in `256-CONTEXT.md`.
**Requirements**: TBD
**Depends on:** nothing hard. It re-bases on whichever of 229 and 233 (the S1 derive writer and its key-mode exits), 235 and 236 merged last, and on Phase 232's `daily_pnl_non_usd_okx` seam. Research first: the raw OKX bills for the account (read through the venue API docs as well as the stored rows, per the standing OKX rule), which settles whether the 11 bills are the spot fees.
**Success Criteria** (what must be TRUE):
1. The switch date is derived from data, never hard-coded for this account: the first day on which the account's value or P&L is denominated in a coin other than its stable unit, read from stored bills, holdings or fills. A test feeds two differently shaped accounts with different switch dates and gets each one's own date. For the founder's account the derived date matches his 11-15 reading, recorded in the plan SUMMARY, and a missing or ambiguous date refuses by a named reason rather than guessing.
2. A two-unit series is stored with each segment's unit named (USD up to the switch, the coin from the switch), and a design is chosen and recorded for where that lives (the `api_key_nav_marks` and `account_unit` seam, and the strategy and composite readers). The boundary day is carried once, in one unit, with no day double-counted and no day dropped.
3. Every reader handles the boundary without inventing data: the factsheet, the KPIs, the charts, composites, allocator books and the USD view. Each states its rule for a series that switches unit. A figure that would need a cross-unit return, volatility, drawdown or correlation across the boundary is either computed per segment and labelled, or withheld by name, never computed on a mixed series. Each reader has a test that is RED on `origin/main` today.
4. The BTC fee bills are booked in the BTC segment. The 11 bills no longer trip `daily_pnl_non_usd_okx` for this account, and an account that never switches, and any other coin with no switch, still refuses by name (a test pins both).
5. The 7 nightly failures end `done` after the fix is deployed and the account's 3 strategies unfreeze, read from PROD with the marker query first and no ids written into tracked text. `read_refusal_kept_figures` clears, and the next nightly derive confirms it.
6. The reversal of part of 232-03's VREAD-06 is recorded with its reason, in `232-CONTEXT.md` and here in the ROADMAP, per the deviation policy.
7. PROOF-01: each gate above goes RED on pre-fix code or a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. A migration, if the design needs one, passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding, in the one serial migration lane.
**Plans:** 10/10 plans complete

Plans:
- [x] 256-01-PLAN.md — SWITCH: pure `derive_unit_switch` (date from bills and holdings, named refusals) and the per-day P&L split at the switch
- [x] 256-02-PLAN.md — MIGRATION: nullable jsonb `strategy_analytics.unit_segments` with an object CHECK, SQL test, migration lane review; ships alone first
- [x] 256-03-PLAN.md — FETCH: optional `unit_switch` resolver on the OKX bills read, coin side channel, live ccy share; every other caller keeps refusing
- [x] 256-04-PLAN.md — SERIES: two-segment builder (coin reconstructed in BTC, converted at the daily close) giving one whole-history USD headline
- [x] 256-05-PLAN.md — PRESENT-TEXT: parser and composer, payload fields, masthead switch sentence, KPI note, cache bump
- [x] 256-06-PLAN.md — DERIVE-STRATEGY: strategy-mode derive ends done with the USD headline, `unit_switch` flag and `unit_segments`; runner carry
- [x] 256-07-PLAN.md — PRESENT-CHART: one cumulative chart with two native segments and a real break; leverage held at 1x
- [x] 256-08-PLAN.md — PRESENT-LIST: list chip, OG note, returns API fields, pins for unchanged TS readers
- [x] 256-09-PLAN.md — DERIVE-KEY: key-mode derive ends done, key_inputs in USD with additive `unit_segments`; RED-on-main tests for every Python reader
- [x] 256-10-PLAN.md — CLOSE: SC-6 date correction in 232-CONTEXT and the ROADMAP, PROOF-01 index, two-PR ship order, post-deploy SC-5 PROD read

### Phase 257: SEEDHOLD — a down re-read bound cannot move a strategy's seed past an unrecorded span, and a Bybit fills read that hits its deadline records what it read

**Goal:** Two survivors of Phase 255 NULLANCHOR's review are fixed together, because both leave the next run's seed past (or back at) a span the bound does not record:
- **Hold the seed when the bound write fails.** When the provisional `set_strategy_fills_reread_bound` write fails and the run's epilogue write of the bound fails too (257 research measured that one failed provisional write is repaired by the epilogue write, so the hole needs the RPC down across both: the function or table missing, or a function-specific fault), the run skips its fills read and holds its own daily store, but `cron_sync` (`routers/cron.py`), `/fetch-trades` (`routers/exchange.py`) and any other daily writer can still store daily rows past the unread span, so the next run seeds at `min(column, daily high-water)` past it. After a failed bound write, the next run's walk start must stay at or before the failed run's seed, whatever daily rows were stored in between. This is `[253-CRON-MOVES-SEED-WHILE-BOUND-RPC-DOWN]`, measured by Phase 255 research on a set column with no stored fill and on a first sync for OKX, Bybit and Deribit (PROD holds all three). Phase 255 research rated the worker-only fail-closed fix not small, because refusing Phase 2 in the worker does not stop `cron_sync` moving the daily high-water.
- **A Bybit deadline records what it read.** A Bybit fills read that hits its deadline (`BybitTradeWindowIncomplete("deadline")`) keeps the fills of the 7-day windows it completed and records a read-through mark the way Binance does, at the end of the last complete window, so the next run continues from there instead of re-reading the same span from the same seed. This is `[255-BYBIT-DEADLINE-NO-PROGRESS]`: today the read is all-or-nothing and each refusal also lowers the bound by the 1 h overlap.
- **Founder ruling 2026-11-27 (AskUserQuestion), verbatim: "Fix both in a follow-up (Recommended)".** Booked with `/gsd-phase` add and placed in v1.23 HARDEN by hand, as 254 to 256 were.
- **Founder ruling 2026-11-28 (AskUserQuestion), verbatim choice: "Job's private record (Recommended)".** When the bound RPC is down for a whole run, the span is recorded as a seed-hold mark in the running job's own `compute_jobs.metadata` through one additive, fenced merge RPC (a migration, readable only by the service role), and the next run reads it as a seed term. Research found no existing private record that could be written safely without a migration (`257-RESEARCH.md`).
**Requirements**: none mapped (routed review survivors from Phase 255: `[253-CRON-MOVES-SEED-WHILE-BOUND-RPC-DOWN]`, `[255-BYBIT-DEADLINE-NO-PROGRESS]`)
**Depends on:** Phase 255 NULLANCHOR (shipped as v0.133.104.0; its bound extension, `_bound_read` gating and Bybit remaining-budget deadline are what this phase corrects). Plans list their write scope by symbol, because `run_sync_trades_job` is shared with other phases.
**Success Criteria** (what must be TRUE):
1. A two-run arm in which a daily row stored by another writer lands between a run whose provisional bound write failed and a run after the RPC recovered: run 2's walk start is at or before run 1's seed, for each of Binance, OKX, Bybit and Deribit, on a set column with no stored fill and on a first sync (no column, no daily high-water). Each arm measured RED at HEAD is RED on `origin/main`; an arm already GREEN there (expected: the NULL-column-with-seed states, and possibly Binance's first sync through its Phase 250 reach anchor) stays as a regression pin and is reported, never forced RED.
2. A two-run arm in which a deadline-stopped Bybit read completed at least one window: its fills are persisted (a window it read only in part is not), the bound equals the end of the last completed window (the mark), and run 2's walk start equals the newest completed-window fill minus the 1 h overlap and is later than run 1's walk start (reworded 2026-11-28: the cursor is stamped with the newest persisted fill and never the mark, so run 2's seed is that fill; `257-RESEARCH.md` Pitfall 3). A second arm in which the deadline hits inside the first window: the bound holds at run 1's seed and does not creep down by the overlap. The run stays flagged as incomplete in both. RED on `origin/main` today.
3. Binance's read-through behaviour, Phase 255's SC-1 matrix and `advance_sync_cursor`'s callers do not regress, and a test pins that.
4. The `TODOS.md` entries `[253-CRON-MOVES-SEED-WHILE-BOUND-RPC-DOWN]` and `[255-BYBIT-DEADLINE-NO-PROGRESS]` are deleted in the ship PR and named in its CHANGELOG entry.
5. PROOF-01: each gate above goes RED on pre-fix code or a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY.
**Plans:** 5 plans

Plans:
- [x] 257-01-PLAN.md — the gate before the fix: the SC-1 matrix (4 venues x 3 column states x RPC down for the run or once), research's hand-off arms A/B/C, retry arms and the SC-2 Bybit arms, measured on unmodified code; SC-2 reworded (research Pitfall 3)
- [x] 257-02-PLAN.md — migration `20261128120000_compute_job_seed_hold.sql`: the fenced, service-role-only seed-hold merge RPC (founder ruling 2026-11-28), its SQL gate with mutation twins, rollback file, function snapshot and census
- [x] 257-03-PLAN.md — a deadline-stopped Bybit read keeps its completed windows and advances the bound to the last one; the Bybit sync read gets its own 420 s budget
- [x] 257-04-PLAN.md — a down re-read bound leaves a seed-hold mark on the job's own row and the next run (or the same row's retry) seeds from it
- [x] 257-05-PLAN.md — PROOF-01 neuters B1 to B8 and H1 to H7 (H4 in plan 02), the phase gate and the ship hand-over

### Phase 258: REDUMPDIRECT — after a PROD migration apply, the baseline re-dump commits straight to main with no PR and no approval

**Goal:** After a PROD migration apply, the gated baseline re-dump reaches `main` with no pull request and no human click. Today `.github/workflows/supabase-migrate.yml` job `redump-pr` opens a bot PR on `automation/baseline-redump` with the job token, so GitHub holds that PR's CI in an approval-required state until a human approves the runs and then merges it. After this phase, once the gated `redump-dump` job succeeds, the workflow composes the same commit it composes today (baseline.sql, baseline-carried-migrations.txt, BASELINE.md, the VERSION and package.json patch bump and its CHANGELOG entry) onto the current `main` and pushes it straight to `main`.
- **Founder ruling 2026-11-27, verbatim answer to the choice "Bot token / Claude allow rule / Push to main directly": "Push to main directly".** The founder also said: "So stupid that I have to approve the baseline redump. I want it to be approved or just that no approval is needed."
- **⛔ DEVIATION RECORD (global deviation policy).** This overrides 164.9.5 AUTOREDUMP decision **D-13** (a human reviews and merges every re-dump; nothing in the workflow merges it) and **D-23** (the bot PR's runs wait in an approval-required state and a human approves them). Reason: the founder's ruling above. The same override and its reason are recorded in `258-CONTEXT.md`.
- **CI-only.** No migration, no app code, no analytics code. It counts outside the in-flight phase cap.
**Requirements**: none (CI-only; no REQUIREMENTS.md id)
**Depends on:** nothing. Re-bases on the current `supabase-migrate.yml` and `scripts/baseline-redump.mjs` from 164.9.5 AUTOREDUMP.
**Success Criteria** (what must be TRUE):
1. After a succeeded `redump-dump` whose dump changed, the workflow pushes exactly one bot commit to `refs/heads/main` with a plain (never forced) push, carrying exactly the six paths the bot PR carries today. No PR is opened or edited, and nothing waits on a human.
2. A push refused because `main` moved is retried by re-composing onto the fresh `main`, never by force. After a bounded number of tries the job fails red, naming the cause. Any other push failure fails at once.
3. `VERSION` and `package.json` stay byte-equal 4-digit strings in the pushed commit.
4. The wiring tests that pin today's `redump-pr` job (`src/__tests__/baseline-redump-wiring.test.ts`, `src/__tests__/critical-regressions.test.ts`, `src/__tests__/supabase-migrate-test-first.test.ts`) pin the single push refspec to `main` instead, and each new pin goes RED under a neutered copy and GREEN once restored from a byte backup (PROOF-01).
5. `258-CONTEXT.md` states what a GITHUB_TOKEN push to `main` means: it starts no workflow, so the bot commit carries no CI run, and the Railway API service, which waits for CI, deploys a commit with no checks. The choice made about that is stated and deliberate.
6. No skip-CI token appears in any commit message, PR body or prose. No AI attribution lines. Nothing under `.planning/` is on the ship branch.
**Plans:** 3/3 plans complete

Plans:
- [x] 258-01-PLAN.md — tracer: the `--compose-and-push` mode, `PUSH_ARGV` and the `redump-push` job with the wiring pins retargeted; then the bounded re-compose retry (SC-1 to SC-4)
- [x] 258-02-PLAN.md — delete the bot-branch and PR machinery by symbol, the redump-dump no-op notice, and the text the bot writes names redump-push (D-11, D-12, D-24 retired)
- [x] 258-03-PLAN.md — dated lineage notes in the workflow, BASELINE.md and two comments, then the phase gate on the merged tree (SC-5, SC-6)

### Phase 259: OKXARCHIVEFILLS — OKX fills older than fills-history's 3-month reach are read from the bills archive

**Goal:** An OKX strategy's stored fills are complete back to its start. Fills older than `GET /api/v5/trade/fills-history`'s reach ("This endpoint can retrieve data from the last 3 months") are read from OKX's quarterly bills archive, and the spans Phase 255 NULLANCHOR could not recover are filled on PROD.
- **Why.** After Phase 255 fixed the OKX fills pager, the PROD re-read of 2026-11-27 recovered fills only back to about 2026-08-27. The spans the old one-page pager dropped all predate 2026-08-19, so `fills-history` cannot reach them. At booking the three PROD OKX strategies (one OKX account) held 100 to 200 fills before 2026-08-27, spread over 3 to 10 days, although their first fills or first daily returns date from 2026-02-23 or 2026-04-30. The product has no path to OKX's archive.
- **Endpoint evidence (OKX v5 docs and changelog, read 2026-11-27 from https://www.okx.com/docs-v5/en/ and https://www.okx.com/docs-v5/log_en/).** OKX no longer documents a fills archive. The Trade section lists only "Get transaction details (last 3 days)" (`/trade/fills`) and "Get transaction details (last 3 months)" (`/trade/fills-history`), and the docs page has no `fills-archive` path. The changelog shows why: OKX added "Download the transaction details in the past 2 years" on 2023-10-19, and its 2024-09-18 entry reads "Transaction details (last 2 years) endpoints below was delisted", naming `POST` and `GET` "Transaction details (in the past 2 years)". ccxt still maps `trade/fills-archive` (`privateGetTradeFillsArchive`, `privatePostTradeFillsArchive`), but marks both "not documented". This phase does not build on a delisted endpoint. Two documented long-reach sources remain, and only one carries per-fill fields:
  - `POST /api/v5/account/bills-history-archive` ("Apply bills details (since 2021)": "Apply for bill data since 1 February, 2021 except for the current quarter", body `year` and `quarter`, optional `type`, 12 requests per day per user ID) and `GET /api/v5/account/bills-history-archive` ("Get bills details (since 2021)", returns `fileHref`, `state` and `ts`; the link expires after 5.5 hours, and a quarter applied once need not be applied again for 30 days; "only applicable to the data from the unified account"). The decompressed CSV carries, per bill, `instType`, `billId`, `subType`, `ts`, `sz`, `px` ("Trade filled price" for subTypes 1 to 6 and the block-trade and forced-repayment subtypes), `ccy`, `pnl`, `fee`, `mgnMode`, `instId`, `ordId`, `execType`, `fillTime`, `tradeId`, `clOrdId` and the `fill*Px` fields. The CSV has no `side` and no `posSide`, so both are derived from `subType` (1 buy, 2 sell, 3 open long, 4 open short, 5 close long, 6 close short; liquidation, delivery and block-trade subTypes also record fills). Measured on the 200 PROD fills that keep their full `fills-history` payload: all are `instType` SWAP, `posSide` net, with `subType` 1 always `side` buy (63) and `subType` 2 always `side` sell (137). Stored PROD fills support a 1:1 bill-to-fill mapping for SWAP: the 200 rows that keep their full `fills-history` payload all carry a `billId` and a `subType`, and their `exchange_fill_id` equals `tradeId` on all 200. `tradeId` is the key of the `trades_dedup_fill` unique index.
  - `GET /api/v5/asset/monthly-statement` ("last year") is a funding-account statement with no per-fill fields, so it does not fit.
  - Spot is unmeasured: PROD's only OKX spot fills (BTCUSDT) date from 2026-11-14 on, inside `fills-history`'s reach, and a spot trade may write one bill per currency under one `tradeId`. The phase either proves the spot shape on a real file or refuses spot archive rows by name.
  - Which quarters are needed is measured, not assumed. The earliest stored fills are left over from the old one-page pager, so they do not mark the account's start. OKXHISTORY's PROD runs read real 2026 Q2 and Q3 files (Q2 596 bills, first on 2026-03-31; Q3 1010 bills, through 2026-09-30, both served from a host already in the allow-list). Q1 was never read, and these strategies' first daily returns date from 2026-02-23. The current quarter is outside the archive, and `fills-history` covers it.
- **What exists.** Phase 167.1.2.2.2.1 OKXHISTORY built the apply, wait and download path for this archive: `services/okx_archive_job.py` (job kind `okx_archive_rebuild`, a stateless wait on OKX's request state), `services/okx_archive_download.py` (the single SSRF-safe download, with an exact host allow-list measured from a real file), `services/okx_archive_files.py` (a strict CSV parser pinned to the 28-column header and the UTC+8 quarter cut, measured on a real Q2 file on 2026-10-22) and `services/okx_archive_classify.py`. It rebuilds daily returns and never writes fills. This phase reuses that path and does not write a second downloader. ⚠️ The parser's `ArchiveRow` keeps only `billId`, `subType`, the type, `ts`, `instType`, `ccy`, `pnl`, `fee`, `balChg` and `bal`. It drops `tradeId`, `ordId`, `instId`, `px`, `sz`, `execType` and `fillTime`, so this phase extends a strictly pinned money-path parser. That parser and its pins keep their current behaviour for the daily-returns rebuild.
- **Scope per key and the apply budget.** The three PROD OKX strategies appear to share one OKX account (their newest fills are identical). The archive apply POST is limited to 12 a day per user ID, and ccxt prices it at cost 72000, which stalls the next call on the same client for about 7,920 s (OKXHISTORY RESEARCH Pitfall 1). The read runs once per OKX account and quarter, not once per strategy, and it never re-applies in a loop that could spend the daily budget.
- **Coordination.** Phase 256 OKXUNITSWITCH changes `services/exchange.py` and `services/job_worker.py` (OKX unit handling) at the same time. Plans list their write scope by symbol and keep new code in their own modules where they can.
⭐ **Booked into this file 2026-11-28 by the v1.22 close-prep records PR.** Phase 259 shipped as v0.133.116.0 (#1421) and its fix as v0.133.117.0 (#1423), but its section, overview bullet, Progress row and phase directory existed only on the phase branch. They are copied here from that branch as committed; the milestone is v1.23 HARDEN by its booking date and pattern. Verification is `human_needed`: SC-2's real-data proof and SC-5 wait on plan 09's post-deploy PROD run.
**Requirements**: none mapped (follow-up to Phase 255 NULLANCHOR's recorded limit: "only the OKX archive endpoint could reach them")
**Depends on:** Phase 255 NULLANCHOR (shipped as v0.133.104.0; its pager and `_okx_fills_begin_floor_ms` reach floor mark where the archive takes over) and Phase 167.1.2.2.2.1 OKXHISTORY (its archive apply, download and parse path).
**Success Criteria** (what must be TRUE):
1. For an OKX strategy whose history starts before `fills-history`'s reach, the product reads the archive quarters that cover the older span and stores one fill per trade bill. Each stored fill has the same `symbol`, `side`, `price`, `quantity` (base units, through the same contract-value conversion), `fee`, `timestamp` and `exchange_fill_id` (`tradeId`) as the `fills-history` read stores for that fill. The archive's source is recorded in `raw_data`.
2. The mapping is proven on real data per `instType`, not assumed. Over a span both sources cover, every stored `fills-history` fill of a proven `instType` (SWAP at booking) matches exactly one archive trade bill on `tradeId`, with equal side, price, size and fee, and the counts agree. A mismatch stops the write with a named class and writes nothing. An `instType` whose bill shape is not proven on a real file is refused by name, never written.
3. Re-running is idempotent: the `trades_dedup_fill` index absorbs every overlap with `fills-history` rows, and a second run stores no new row. A quarter that is not ingested, fails to parse or fails the reconciliation leaves its span unwritten and names it. It is never a silent partial write.
4. The archive wait (OKX documents about 2 hours to generate a file) never blocks a `sync_trades` claim and never stalls the worker. No download link, `ts` or amount appears in a log, an error text or tracked text.
5. On PROD after deploy, the affected OKX strategies' stored fills reach back to each strategy's first fill on OKX. Fills before and after are reported per strategy, the spans that stay unrecovered are named, and the run goes through the product's own path, marker query first.
6. PROOF-01: each gate above goes RED on pre-fix code or a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY.
**Plans:** 8/9 plans executed

Plans:
- [x] 259-01-PLAN.md — golden of the live OKX fills normaliser recorded first, then `_normalize_okx_fill` extracted from the `fills-history` pager loop (exchange.py, two hunks)
- [x] 259-02-PLAN.md — `ArchiveRow` keeps the raw trade cells (tradeId, ordId, instId, px, sz, execType, fillTime) with the parser's pins unchanged; Q2/Q3 2026 fills fixtures and the shared literal oracle
- [x] 259-03-PLAN.md — `sync_trades` chains a `fills_apply` read on a clean fills read (account-scoped 14-day cooldown, calibrate never counted, 00:00-01:45 UTC deferral); one seam hunk in `run_sync_trades_job`
- [x] 259-04-PLAN.md — pure mapper: archive trade bill to the live fills row through the shared helper, named refusals, census, reconcile by value and the legacy-subset reading
- [x] 259-05-PLAN.md — `fills_calibrate` read path: fork at the top of `run_okx_archive_rebuild_job`, in-claim targets and quarters (over-cap quarters named, known gap `259-ARCHIVE-QUARTER-CAP`), GET status read with no apply path, bal chain, mapping, reconcile and legacy reading, zero writes; shared fakes
- [x] 259-06-PLAN.md — GET-first wait with a persisted apply count, defers instead of sleeps, the leak scan, and the targets, quarter-plan and input arms
- [x] 259-07-PLAN.md — `fills_apply`: the live upsert, idempotent rerun, all-or-nothing on every gate, the permanent `fills_legacy_mismatch` stop, named resumable write failures, cross-module bindings
- [x] 259-08-PLAN.md — PROOF-01 neuters N1-N33 (named arm RED, `cp` restore with `cmp`, GREEN) and the phase gate
- [x] 259-09-PLAN.md — PROD runbook with a written go/no-go rule and the manual path for quarters beyond the cap, then the orchestrator's PROD calibrate and backfill after ship (non-autonomous)
- [x] 259-10-PLAN.md — legacy OKX fill correction: 300 ETH-USDT-SWAP quantities (and cost) ×ctVal 0.1, 2 float residues, then 200 bill-sourced fees to OKX's own sign, by two shape-scoped migrations (founder decisions 2026-11-29 and 2026-12-01)

### Phase 260: CIHEADROOM — ci.yml sits well under GitHub's workflow file size limit, and a gate outside ci.yml fails a PR when any workflow file nears it

**Goal:** `.github/workflows/ci.yml` sits well under GitHub's workflow file size limit with real headroom, and a gate that runs outside `ci.yml` fails a PR loudly when any workflow file nears that limit.
- **Why.** Measured by the Phase 243 agent on 2026-11-27: main's `ci.yml` is 511,509 bytes. PR #1405 at 512,355 bytes got a CI run that failed at startup with zero jobs ("workflow file issue") on two pushes; at 511,664 bytes CI started normally. The limit is therefore consistent with 512,000 bytes. A PR that grows `ci.yml` by more than about 300 bytes silently gets no CI run, and the board then shows only the non-CI checks (the CLAUDE.md "count the checks" trap).
- **Where the bytes are (measured at `da98acd39`).** 236,643 bytes of YAML comments, 128,570 bytes of shell comments inside `run:` blocks, 102,304 bytes of shell code, 41,660 bytes of other YAML. Two `run:` bodies hold 129 KB: `sql-tests`' "Run SQL self-tests against the local-stack lane" (about 88.7 KB) and `sql-mutation`'s "Assert the run PRINTED its coverage and cleared both floors" (about 40.4 KB, copied byte-equal into `sql-mutation-nightly.yml`). Neither uses a `${{ }}` expression in its body.
- **Coordination.** Phase 243 PR #1405 edits the `sql-tests` step's `SENTINEL_FLOOR`/`ARMS_FLOOR`, and Phase 258 edits `supabase-migrate.yml`. This phase rebases over them.
**Requirements**: none mapped (CI-only; outside the in-flight phase cap)
**Depends on:** nothing.
**Success Criteria** (what must be TRUE):
1. `ci.yml` is well under 512,000 bytes, with headroom measured in tens of kilobytes, reached with the fewest moving parts: its long YAML-level rationale comments move verbatim to `docs/ci-yml-notes.md`, one section per job, with a one-line pointer left where each stood, so no executed YAML changes. ⛔ DEVIATION 2026-11-27 (main-session direction, recorded here and in `260-CONTEXT.md`): this criterion first read "long inline `run:` bodies moved into checked-in scripts the step calls"; moving comments was chosen instead after measuring that removing every YAML-level comment fails no test that reads `ci.yml`, while the script move breaks about 70 tests in 6 files.
2. A gate in its own workflow, not in `ci.yml`, fails a PR loudly when any `.github/workflows/*.yml` file passes a ceiling set a margin below 512,000 bytes, and it still runs when `ci.yml` itself is the oversized file. The gate proves it can fail on a red fixture.
3. Every existing test that reads `ci.yml` text keeps passing, or follows the moved code to its new file, and still fails when the behaviour it pins changes.
4. The `frontend` aggregator's `needs:` list and result loop, and every job name that branch protection or another workflow references, stay identical.
**Plans:** 1 plan

Plans:
- [x] 260-01-PLAN.md — the size gate in its own workflow (`scripts/check-workflow-size.mjs`, `workflow-size.yml`, ceiling 460,800, proven RED on the unshrunk `ci.yml`), then the 24 long YAML-level comment blocks moved verbatim to `docs/ci-yml-notes.md` behind pointer comments (`ci.yml` to about 406.6 KB, move proven lossless), and the two prose readers repointed

### Phase 261: UNITSWITCHEDGES — the edge shapes OKXUNITSWITCH routed: a re-pointed key, a first mark on a mixed day, a pre-mark deposit, keys with no early mark, and bills ageing out

**Goal:** The five unit-switch survivors of Phase 256 OKXUNITSWITCH review round 3 (`256-REVIEW.md` round 3) are fixed. None affects the founder's switched OKX account at Phase 256's ship:
- **R3-02:** a switched strategy re-pointed to a new key on the same OKX account (OKX has no in-place key rotation) keeps its stored switch instead of refusing (`ambiguous_boundary` / `bills_precede_majority_beyond_tolerance`) or, once the coin bills leave the 93-day window, silently losing it. The stored record binds to the exchange account, not the key.
- **R3-04:** a first NAV mark that falls on a mixed (USD-segment) day is not read as 0%.
- **R3-05:** a deposit made before the first mark does not skew every earlier USD return.
- **R3-07:** keys with no mark before the coin either fix or name the rescale of earlier USD returns (flagged, and named in key mode).
- **SF3-01:** the mixed-day withholding survives the coin bills ageing out of the bills window for keys without marks (persist the mixed-from day in the stored record).
- **Founder ruling 2026-11-27 (AskUserQuestion), verbatim: "Book a follow-up phase (Recommended)".** Booked with `/gsd-phase` add and placed in v1.23 HARDEN by hand, as 254 to 257 were.
- **Discuss decisions 2026-12-01 (recorded in `261-CONTEXT.md`):** R3-02, coordinator call, option A: the record gains an HMAC `account_binding` (scope + the key's `venue_account_id`, under an existing server secret) beside `key_binding`, matched when either matches, both rewritten each derive, no migration. R3-07, founder ruling in chat, verbatim: "Estimate from holdings": the held coin's daily move on the mixed days is valued from `allocator_holdings` and folded into the USD run, only for keys with no mark on or before the first coin bill day. The estimated days are named (`estimated_days` plus one factsheet line). A mixed day with no holdings row gets no invented value: the coordinator chose all or nothing per run (house rule: never invent data). Without an estimate, the mixed days are withheld by name and the row carries a `mixed_days_unvalued` warning.
- **Review round 1 rulings 2026-12-01 (coordinator, option A both, recorded in `261-CONTEXT.md`):** WR-02 accepted with no code. A key connected mid-move has no holdings or marks for its pre-connection mixed days, so it gets the withheld-and-flagged fallback; the estimate covers keys whose holdings history predates their marks. WR-01 fails closed: a coin holdings row last written at or after 06:00Z on its asof day counts as missing for the estimate. The threshold comes from the measured poll window: cron at 01:00Z, writes up to about 4.3 h after.
**Requirements**: none mapped (routed review survivors from Phase 256)
**Depends on:** Phase 256 OKXUNITSWITCH (its unit-switch seam, `unit_segments` record and marks-anchored USD run are what this phase corrects)
**Success Criteria** (what must be TRUE):
1. Each of R3-02, R3-04, R3-05, R3-07 and SF3-01 has a test RED on the Phase 256 code and GREEN after the fix.
2. The founder's switched account's figures do not move (a pinned regression arm on the measured shape).
3. PROOF-01: each gate above goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY.
**Plans:** 7/7 plans complete

Plans:
- [x] 261-01-PLAN.md — wave 1, SC-2: the founder's measured shape (marks before the coin, a mixed stretch, S after it) pinned in strategy mode, key mode and at the builder, literals captured before any code changes, RED under a neuter of the R2-02 early run
- [x] 261-02-PLAN.md — wave 1, R3-07 fallback flag: `mixed_days_unvalued` registered as a guard key (NavTWRMeta, DataQualityFlags, two census pins), proven through the real CSV runner
- [x] 261-03-PLAN.md — wave 1, R3-07 viewer line: `estimated_days` parsed into `estimatedDays`, "USD returns on N days of the move into BTC are estimated from daily holdings: ..." on the factsheet masthead, payload cache key one version up
- [x] 261-04-PLAN.md — wave 1, R3-02: the HMAC `account_binding` under INTERNAL_API_TOKEN beside `key_binding`, either binding accepted, constant-time compares, a named warning with no id, additive harness parameters, re-point arms inside and beyond the bills window
- [x] 261-05-PLAN.md — wave 1, the pure builder: R3-07 estimate from holdings (all or nothing per run, independent NAV oracle, snapshot-drift arm), R3-04 first mark on a mixed day in both regimes, R3-05 moved flow in the early run
- [x] 261-06-PLAN.md — wave 2, R3-07 and R3-04 at the derive: the resolver's holdings handed to the builder with the fail-closed skipped-row rule, `estimated_days` written and carried, three no-mark tests kept on the withheld fallback, key mode pinned to the re-ruled fallback against the real compose
- [x] 261-07-PLAN.md — wave 3, R3-05 and SF3-01 at the derive (flow instants and mark read times to the builder, `mixed_from_day` persisted with the min rule), the SC-2 phase neuter against the founder pin, the whole-phase gate and PROOF-01 table

### Phase 262: OKXREACHGUARD — a nightly OKX derive never overwrites a stored day older than the bills reach, the flattened August days are restored, and a refused derive keeps its balance reading

**Goal:** Three defects found by the `okx-headline-drop` debug session (`.planning/debug/okx-headline-drop.md`) are fixed, the first one urgently because it damages PROD data every night:
- **(1) Stop the nightly overwrite.** `combine_realized_and_funding`'s D-02 guard (`analytics-service/services/broker_dailies.py`) drops funding older than the realized fetch's reach only when the caller passes `realized_reach_start`, and no production caller passes it. OKX funding reaches further back than the 93-day bills walk (`OKX_BILLS_REACH_DAYS`), so every nightly derive rebuilds the days before the bills reach from funding alone, and the authoritative reconcile overwrites the realized rows earlier derives stored there. On the founder's OKX account (one account stored as 4 keys, 3 strategies) 2026-08-02 to 2026-08-26 are already flattened, including a real loss of about 3% on 08-03. The guard is wired at the OKX call sites (the non-switched derive in `run_derive_broker_dailies_job`, and both USD-segment runs in `unit_switch_series.build_switched_series`, the R2-02 one included), with a test proving that a stored realized row older than the bills reach survives a derive.
- **(2) Restore 2026-08-02 to 2026-08-26** from the stored daily P&L or the Phase 259 archive, with the 2026-08-19 transfer booked as a transfer (a flow), not as P&L. A PROD write: product paths where possible, marker query first, rows before and after reported; with no product path, the exact write plan is reported before it runs.
- **(3) Save the balance reading before a refusal, and show the gap days to viewers.** The derive reads equity before the realized/funding refusal returns but stores the NAV mark only after them, so a refused derive loses that day's mark for good (2026-11-24 to 2026-11-26 are missing). `data_quality_flags.mark_gap_days` exists, but nothing in `src/` reads it.
- **Founder ruling 2026-11-28 (AskUserQuestion), verbatim choice: "Urgent phase now (Recommended)".** Scope as offered to the founder: (1) the guard at the 3 call sites plus a test proving a stored realized row older than the bills reach survives a derive; (2) restore 2–26 Aug from the stored daily P&L or the Phase 259 archive, with the 19 Aug transfer booked as a transfer; (3) save the balance reading before a refusal, and show the gap days to viewers. (1) ships first as its own small PR. Booked with `/gsd-phase` add and placed in v1.23 HARDEN by hand, as 254 to 261 were.
- **Founder answers 2026-11-28 (AskUserQuestion, relayed by the coordinator), verbatim choices:** restore "Approve as planned (Recommended)" (A1: the 2026-08-19 movement is a transfer, yes; A2: Momentum Sphinx's 08-12 value, yes); scope "Rows and chart line (Recommended)" (csv-and-segments), with `updated_at` stamped (A4: yes); the flattened per-key rows "Route to follow-up (Recommended)".
- **Coordination with Phase 261 UNITSWITCHEDGES.** 261 owns the five unit-switch edge shapes (R3-02, R3-04, R3-05, R3-07, SF3-01). This phase does not take any of them. It edits `build_switched_series` only to apply the bills-reach bound to the USD side's funding; 261's SF3-01 (bills ageing out) re-bases on that edit. The debug session suggested routing (3) to 261 or the marks owner; the founder's ruling puts it here, so 261 does not take it.
**Requirements**: none mapped (urgent data-integrity fix from a diagnosed debug session)
**Depends on:** nothing. Phase 256 OKXUNITSWITCH (shipped) owns the unit-switch seam this edits; Phase 259 OKXARCHIVEFILLS owns the archive read (2) may restore from.
**Success Criteria** (what must be TRUE):
1. A derive whose funding reaches further back than the OKX bills reach leaves a stored `csv_daily_returns` row dated before the reach byte-unchanged, in strategy mode on both the non-switched and the switched path. The arm is RED on `origin/main` today.
2. Binance and Bybit derives are unchanged (both of their streams share one window, so they pass no reach).
3. After the restore, the founder's three OKX strategies carry realized rows for 2026-08-02 to 2026-08-26 again, the 2026-08-19 step is a flow and not a return, and the headline figures before and after are reported.
4. A refused derive whose equity read succeeded still stores that day's NAV mark, and a viewer sees the mark-gap days.
5. PROOF-01: each gate above goes RED on pre-fix code or a neutered copy with its named arm first. It is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY.
**Plans:** 4/4 plans complete

Plans:
- [x] 262-01-PLAN.md — part (1), the urgent guard, ships alone: `_okx_bills_reach_day` passed as `realized_reach_start` at the non-switched OKX derive call and the stitched-member call, the USD-side funding bound in `build_switched_series`, real-combine derive, builder, switched-derive, stitched-member and Bybit/Binance arms, RED at HEAD, PROOF-01 neuters N1 to N4 (parts (2) restore and (3) lost mark follow as later plans, from fresh PROD reads after this deploys)
- [x] 262-02-PLAN.md — part (2), the restore: a blocking founder gate on the exact write plan comes first; then an untracked kit (before capture, values regenerated from the stored daily P&L, funding and holdings with a closure to the cent, guarded restore and rollback statements proven on a throwaway cluster); then, after #1430 deploys, one guarded PROD transaction (54 csv rows, plus the 3 unit_segments USD segments if approved), the product recompute and the headline before and after; the archive rebuild's derive-parity docstrings corrected; key-mode rows, the stitched member and the sparse first-mark case recorded as routings
- [x] 262-03-PLAN.md — part (3a), the lost mark: the mark writer hoisted above the venue chain and called once right after the ccxt (OKX, Bybit, Binance) equity read, with a flag that skips the tail call; refusal, funding-refusal, timeout, rate-limit, key-mode and Bybit/Binance arms, one write and one refusal record per derive, PROOF-01 N1 and N2
- [x] 262-04-PLAN.md — part (3b), the disclosure: `mark_gap_days` parsed at the payload boundary, a muted note under Main metrics on the factsheet, share page and tear sheet (USD view included), an explicit unavailable line for a malformed flag, payload cache key bumped one version, PROOF-01 N1 to N4

### Phase 263: OKXREACHEDGES — the edges 262 OKXREACHGUARD routed: flattened per-key rows, the stitched OKX member, the sparse first mark, and mark refusals on other venues

**Goal:** The four limits Phase 262 OKXREACHGUARD routed are each fixed or measured and ruled:
- **Per-key rows.** The founder's OKX account (4 keys) carries 100 key-mode `csv_daily_returns` rows that hold funding-only values on 2026-08-02..08-19, flattened by the same nightly overwrite. Two keys do not match the strategy values. Founder answer 2026-11-28, verbatim choice: "Route to follow-up (Recommended)".
- **The stitched OKX composite member.** `_reconstruct_ccxt_member` still passes no bills reach; the composite stitch deletes rows before its first day, so the guard needs its own design (262 D-05). Trigger: the first OKX composite member.
- **The sparse first mark.** With no bill or funding record on the reach day and no input before the first mark, the first mark's stored row is still deleted (262-REVIEW-FIX.md). Deadline: about 2027-01-27, the earliest OKX mark (2026-10-26) plus 93 days.
- **Mark refusals on other venues.** Deribit, sFOX and MT5 store the mark only at the derive's tail; measure whether a refusal after their mark read loses a mark (262 D-06), and fix any confirmed loss.
- Booked with `/gsd-phase` add and placed in v1.23 HARDEN by hand, as 254 to 262 were.
**Requirements**: none mapped (routed limits of Phase 262)
**Depends on:** Phase 262 OKXREACHGUARD
**Success Criteria** (what must be TRUE):
1. The per-key rows for 2026-08-02..08-19 carry verified values, or the founder rules otherwise; before and after are reported.
2. An OKX composite member cannot be rebuilt from funding-only days, with a test RED on the 262 code.
3. A first mark's stored row survives the reach reaching it with no reach-day record, with a test RED on the 262 code.
4. Each of Deribit, sFOX and MT5 has a measured verdict on mark loss after a refusal, and any confirmed loss is fixed with a test. (Founder ruling 2026-12-01, verbatim choice "Keep refusing (Recommended)": 155.1 D-01 stands, a MAPPED-server MT5 clock mismatch refuses before any write, and that night's mark is lost as an accepted cost; see 263-CONTEXT.md.)
5. PROOF-01: each gate goes RED on pre-fix code or a neutered copy, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN.
**Plans:** 7/7 plans complete

Plans:
- [x] 263-01-PLAN.md — SC-1 part 1, the per-key rows (no code, no PROD write, wave 1): an untracked kit from fresh read-only PROD reads, every guard proven on a throwaway lane (positive, rollback, the exact PROD render, 16 refusal variants RED and GREEN), the recompute call form rehearsed read-only, then the exact write plan to the coordinator and a stop; the answer and the kit's sha256 recorded
- [x] 263-02-PLAN.md — SC-2, the OKX composite member (wave 1): `realized_reach_start` on the member's combine and a reach floor on the composite persist's three deletes when an OKX member is present (degraded members included); arms over the real stitch persist and combine, RED on the 262 code, PROOF-01 N1 to N5; the two composite residual limits booked in TODOS.md (MEDIUM, trigger the first OKX composite member)
- [x] 263-03-PLAN.md — SC-3, the sparse first mark (wave 2): `okx_zero_lead`, a dense zero lead from the reach to the day before the first mark, gated on three facts (pre-reach funding as evidence keeps GC1-01) at the marks-apply seam; sparse, leading-edge, reach-day-record, R2 and pure helper arms, PROOF-01 N1 to N3; a driven switched-path probe (strategy and key mode, csv and USD segment in agreement) decides whether the rule extends to the switched derive at the same seam
- [x] 263-04-PLAN.md — SC-4 part 1 (wave 3): every refusal on Deribit, sFOX and MT5 measured first, with the PROD gap counts (the sFOX table, with the raising call per site, feeds 263-07); Deribit writes the mark right after its summaries read; one arm per reachable Deribit refusal site, the census pin 2 to 3, PROOF-01 N1 and N2
- [x] 263-05-PLAN.md — SC-4 part 2 (wave 4): MT5 writes the mark below its kept server-clock gate (founder ruling 2026-12-01), the same-day stored-mark check widened to OKX, Deribit and MT5 with retry arms, one arm per reachable MT5 refusal site, the census pin 3 to 4, PROOF-01 N1 to N4 (N4 proves the clock-mismatch arm can fail), the full suite
- [x] 263-06-PLAN.md — SC-1 part 2, the PROD write (wave 2, only on the coordinator's go in 263-01): one guarded transaction (72 key-mode rows and the same 18 points in each of the 4 keys' USD segments) after a sha256 check of the kit and a pre-write snapshot, `derive_allocator_equity` per book through the product RPC, before and after per book, and a durability read after the next nightly derive
- [x] 263-07-PLAN.md — SC-4 part 3 (wave 5): sFOX writes the mark right after its balance-history read and NAV parse, before the transactions crawl (263-CONTEXT.md correction of 2026-12-01: a missed sFOX mark is a confirmed loss); the crawl and parse tries split with every refusal's disposition unchanged; one arm per reachable post-read refusal site, no early mark without an observed NAV, the same-day stored-mark check widened to sFOX, the census pin 4 to 5, PROOF-01 N1 to N5, the full suite

### Phase 264: KEYBASE — the Feb..Jun 2026 key-mode base on two OKX keys

**Goal:** On Feb..Jun 2026, the key-mode `csv_daily_returns` rows of two of the founder's four OKX keys are about 1.95x the matching strategy rows (April: key -4.15% against strategy -2.17%), while Sep..Nov they are equal. Diagnose which base is right, and repair the wrong rows with the founder's ruling.
- Routed from Phase 263 OKXREACHEDGES (PROD read 2026-12-01); confirmed by the coordinator 2026-12-01 as its own follow-up phase. The founder decides when it starts.
- Second item (coordinator 2026-12-01): the equity curve of the founder's multi-venue allocator book whose OKX key is in no strategy does not move with that key's key-mode rows. After 263's SC-1 write of 2026-08-02..08-19 and a product recompute, that book's figures were unchanged (window +8.9775% before and after), while the other three books moved by the written window. Diagnose which inputs build that book's August and whether the key-mode rows should reach it.
- Booked with `/gsd-phase` add and placed in v1.23 HARDEN by hand, as 254 to 263 were.
- Review ran a fourth fixer round (F), past the three-round limit, by founder ruling 2026-12-06, verbatim: "Fix both now (Recommended)". It fixes SFH3-M1 (introduced by this phase: a first switched derive in the reach-to-floor band stores an empty USD segment) and R3-WR-01 (older than the phase: one estimated label lost). Recorded in 264-CONTEXT.md.
**Requirements**: none mapped (routed finding of Phase 263)
**Depends on:** Phase 263 OKXREACHEDGES
**Plans:** 7/7 plans complete

Plans:
- [x] 264-01-PLAN.md — SC-1 part 1 (D-01): the guarded repair kit for keys A and B's 138 key-mode rows and 138 USD segment points, every guard proven on a throwaway lane, the exact write plan to the coordinator and a stop; approved by the founder 2026-12-06 ("Go (Recommended)")
- [x] 264-02-PLAN.md — SC-1 part 2 (D-01): the guarded PROD write (done 2026-12-06, readback bit-equal) and the recompute of both books through the product path (done); the durability read passed 2026-12-07 after the early run and the nightly
- [x] 264-03-PLAN.md — D-02 part 1: an OKX derive books its funding↔trading transfer bills as flows and stops reading deposit and withdrawal history on the key path, with closed refusal tokens
- [x] 264-04-PLAN.md — D-03: item 2 closed as not a defect (level ratio vs flow-adjusted return), pinned GREEN with neuter→RED→restore
- [x] 264-05-PLAN.md — D-02 part 2: switch-coin transfers at the day's stored close, the realized read's stable set, and the OKX flow terminus at the bills reach
- [x] 264-06-PLAN.md — D-02 part 3: arms that pinned deposit history re-pointed to the transfer bills, and every 264-03 guard proven able to fail
- [x] 264-07-PLAN.md — the first PROD nightly after the code PR deploys (shipped as #1472, v0.133.140.0): per-key outcomes, transfer flows, walk time against the 397 s deadline, and the recorded route if it is not clean

### Phase 265: CARRIEDMEDIUMS — the six MEDIUMs carried from v1.22 are fixed or ruled

**Goal:** Each of the six MEDIUM `TODOS.md` entries carried out of v1.22 is fixed with a test that is RED on the pre-fix code, or is closed by a founder ruling that is recorded:
- **`[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]`** (user-facing): a connect whose MT5 session reports another broker server is told "try again", even when retrying can never succeed.
- **`[225-VENUE-SERVER-NORMALISED-CHECK]`**: the rebuilt account index compares `api_keys.venue_server` byte for byte, and nothing in the database enforces that it is normalised.
- **`[225-SWAP-LOCKSET-PIN]`**: the `swap_account_slot` lock-set fix has no arm that fails on revert.
- **`[251-FLAG-WRITE-FAILURE-LOG]`**: a failed `data_quality_flags` upsert in `run_sync_trades_job` is logged at WARNING and names none of the keys it lost.
- **`[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]`** (user-facing, dormant until the first Binance key): Binance sync flags put traded-symbol strings on the anon-readable `strategy_analytics.data_quality_flags`.
- **`[252-SINGLEKEY-OPTIONS-CASH]`**: a single-key key-mode Deribit options strategy still headlines on the cash wallet and carries no options-book reason.
- Booked at the v1.22 close (2026-12-01) by founder decision, verbatim: "Book one v1.23 phase (Recommended)". Book one v1.23 cleanup phase with /gsd-phase add, placed in v1.23 HARDEN. It owns the six carried MEDIUMs: [225-MT5-SERVER-MISMATCH-TRANSIENT-COPY], [225-VENUE-SERVER-NORMALISED-CHECK], [225-SWAP-LOCKSET-PIN], [251-FLAG-WRITE-FAILURE-LOG], [253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS] and [252-SINGLEKEY-OPTIONS-CASH]. Repoint each TODOS entry's owner to it. Don't start it.
- Booked with `/gsd-phase` add and placed in v1.23 HARDEN, as 254 to 263 were. Shipped v0.133.139.0 (#1469) and closed 2026-12-06.
**Requirements**: none mapped (carried `TODOS.md` MEDIUMs from v1.22)
**Depends on:** none (each entry is independent; read each entry's own trigger first)
**Success Criteria** (what must be TRUE):
1. Each of the six entries is fixed with a test RED on the pre-fix code (PROOF-01), or carries a dated founder ruling that closes it.
2. Each closed entry is deleted from `TODOS.md` in the shipping PR and named in its CHANGELOG entry (TODOS rule b).
**Plans:** 7/7 plans complete

Plans:
- [x] 265-01-PLAN.md — wave 1, `[225-VENUE-SERVER-NORMALISED-CHECK]`: migration 20261206120000 adds the normal-form CHECK on `api_keys.venue_server` (disjoint from blank values, `COLLATE "C"`), a down file, arm `6v-check-normal-form`, the whole gate file through the mutation runner
- [x] 265-02-PLAN.md — wave 2, `[225-SWAP-LOCKSET-PIN]`: static arm `SWAP-lockset` over the comment-stripped lock query; the one census move for both SQL arms (`ARMS_FLOOR` and its literal mirrors, measured)
- [x] 265-03-PLAN.md — wave 3, `[251-FLAG-WRITE-FAILURE-LOG]`: a failed flag upsert logs at ERROR with the refusal state and the owned key names, exception class only, outcome unchanged
- [x] 265-04-PLAN.md — wave 4, `[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]` (founder ruling "Counts only on public row"): seven list keys stored as counts, names to the operator log, legacy lists popped, counts carried through the derive and the CSV rebuild
- [x] 265-05-PLAN.md — wave 5, `[252-SINGLEKEY-OPTIONS-CASH]`: the single-key derive stamps `unsmoothed_options_book` on option activity (it overrides a degrade reason), pinned through the CSV carry and the single-key read path
- [x] 265-06-PLAN.md — wave 6, `[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]` part 1 (founder ruling "New retryable message"): the router answers 424 `MT5_SERVER_MISMATCH`, the wizard card, the rotate roster and the rosters it reddens
- [x] 265-07-PLAN.md — wave 7, the same entry part 2: the contract fixture case with the TS parity counts, the adapter twin, the two surface pins, the STATUS_CONTRACT row

### Phase 266: KEYAHEADCAP — the no-advance weekly cap releases when a strategy's key has newer days

**Goal:** A key-backed strategy whose own key has written a key-mode day newer than the strategy's last return date gets its strategy re-derive at the next refresher pass, instead of being held up to 7 days by Phase 214 FRESHTRUTH's no-advance weekly cap. Idle accounts (key series idle too) and composites keep the cap.
- Found by the debug session `mt5-strategy-series-stale` (2026-12-05/06) from the Phase 246 strategy-freshness prober check: three private MT5 strategies stopped at 2026-11-25 while their keys reached 2026-12-04. Trigger was data (a 2026-11-25 withdrawal of about 94% made 11-26..12-03 tiny-base days on both series); root cause is that the weekly cap judges "a refresh cannot move this series" from the strategy's own series only, in both the hourly fan-out `public.enqueue_ledger_refresh_for_strategies` and the key-derive epilogue helper `_enqueue_linked_strategy_recompute`.
- ⭐ **Narrows Phase 214's founder ruling "weekly cap, never exclude" (deviation policy: recorded here and in `266-CONTEXT.md`).** Founder ruling 2026-12-06, verbatim: "Narrow the cap (Recommended)". The question was whether to narrow the cap so that it releases when a strategy's key has newer days. Nothing else about the 214 ruling changed: no strategy is excluded, and the cap still applies to every strategy whose key has no newer day.
- No backfill: the tiny-base days 11-26..12-03 stay absent by design (Phase 188); the next admitted derive writes 12-04 onward.
- Booked with `/gsd-phase` add and placed in v1.23 HARDEN, as 254 to 265 were.
- ✅ Shipped v0.133.138.0 (#1467, merge 7b26ee80). Migration `20261206103400` was applied to TEST and PROD in Supabase Migrate run 47648796749, followed by the re-dump v0.133.138.1. The post-deploy PROD read on 2026-12-06 found two strategies re-derived at the 12:25Z tick and the third at 13:25Z, with each strategy series ending at its key's newest day (2026-12-05); the idle account keeps the cap. Verification passed and SECURITY has 0 open threats. Review: 0 MEDIUM+ findings; migration-reviewer and rls-policy-auditor both clean.
**Requirements**: none mapped (debug-session finding)
**Depends on:** Phase 214 FRESHTRUTH (shipped); Phase 246 ALERTREADERS (its strategy-freshness check is the post-deploy signal)
**Plans:** 2/2 plans complete

Plans:
- [x] 266-01-PLAN.md — forward migration: the key-ahead conjunct in the fan-out's candidate query and skip statement, arms KA1/KA2/SK5, every census, rollback and runbooks
- [x] 266-02-PLAN.md — the key-derive helper drops its no-advance arm; rewritten pytest red on the unmodified helper first

### Progress (HARDEN)

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 155.2. LIVEPARITY | 13/17 | In progress | - |
| 157. FOUNDER-CONFIRM | 1/3 | In progress | - |
| 221. SENTRYSCRUB2 | 5/5 | Complete (shipped v0.133.103.0, #1392; verification passed 2026-12-06 after the post-deploy production browser check, envelope accepted HTTP 200 with neither `details` nor `hint`; SECURITY 0 open; review clean after 3 rounds) | 2026-12-06 |
| 224. DEADLEFTOVERS | 10/10 | Complete (PR-1 v0.133.123.0 #1429, PR-2 v0.133.127.0 #1436 with migration 20261128210000 applied to TEST and PROD, re-dump v0.133.127.1; verification passed 2026-11-29 after the post-apply catalogue reads; SECURITY 0 open; founder rulings 2026-11-28 "Block it, delete later (Recommended)" and "Debt, fix early v1.23 (Recommended)" (INT-01); `[224-RETIRED-KIND-ROWS]` booked) | 2026-11-29 |
| 228. KEYANSWERS | 4/4 | Shipped v0.133.98.0 (#1377); verification human_needed (a live MT5 reconnect with a changed investor password, `228-VERIFICATION.md`); moved from v1.22 2026-11-27 | - |
| 230. MT5NIGHTLY | 10/10 | Complete (shipped v0.133.91.0, #1358; migration applied to TEST and PROD in run 45807605366; verification passed 2026-12-06: nine clean nights 2026-11-27 to 2026-12-05, and the capture plus full replay attributed every 202 moved value) | 2026-12-06 |
| 242. SECRETSHYGIENE | 6/6 | Complete | 2026-11-27 |
| 243. DBBACKSTOP | 10/10 | Complete | 2026-11-28 |
| 244. ACCESSGUARDS | 4/4 | Complete (shipped v0.133.102.0, #1391; verification passed, SC-1 met as narrowed by founder decision 2026-11-27; SECURITY 0 open) | 2026-11-27 |
| 245. ALERTPAGE | 4/4 | Complete (shipped v0.133.122.0, #1427; verification passed 2026-11-28 after the dated PROD drill reading, founder-confirmed arrival 19:56Z; SECURITY 0 open; review clean after 3 rounds) | 2026-11-28 |
| 246. ALERTREADERS | 11/11 | Complete (shipped v0.133.137.0, #1460; PROD apply run 47567289664 green, re-dump v0.133.137.1 MATCH; verification passed; SECURITY 0 open; review clean after 3 rounds; founder rulings 2026-12-01: match-engine "only real failures", strategy freshness "trails its key >2d"; owns and closes `[233-STRATEGY-FRESHNESS-UNWATCHED]`) | 2026-12-05 |
| 247. SENTRYHELD | 1/1 | Complete (v0.133.131.0 #1446); verification passed 2026-12-01; SECURITY secured, 0 open; `247-FLUSH-OUTCOME-SILENT` booked | 2026-12-01 |
| 248. SQLGATES2 | 5/5 | Complete    | 2026-12-02 |
| 249. TESTLANES | 5/5 | Complete (v0.133.132.0 #1451, re-dump v0.133.132.1); verification passed 2026-12-01; SECURITY secured, 0 open; PROD Postgres upgrade routed to the founder (`164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH`) | 2026-12-01 |
| 254. OPENINGDEPOSIT | 1/1 | Complete (shipped v0.133.109.0, #1407; verification passed 4/4, SECURITY 8/8 closed; the one PROD book's `out_of_window_flow` clears on its next daily derive) | 2026-11-27 |
| 255. NULLANCHOR | 3/3 | Complete (shipped v0.133.104.0, #1395; verification passed, SC-3 met at ship; SECURITY 0 open; founder rulings 2026-11-27: "Re-read now (Recommended)" for the OKX backfill, "Fix both in a follow-up (Recommended)" for 257 SEEDHOLD) | 2026-11-27 |
| 256. OKXUNITSWITCH | 10/10 | Complete (shipped PR-1 v0.133.108.0, #1402 at f7c80fb7, migration applied to TEST and PROD, re-dump #1406; PR-2 v0.133.112.0, #1411 at 647c595d); verification passed 2026-11-28 (SC-5 PROD read: 7 of 7 derives done, 3 strategies unfrozen, switch BTC 11-20/11-21 stored); chart-break visual UAT with the founder; SECURED, 0 open | 2026-11-28 |
| 257. SEEDHOLD | 5/5 | Complete (shipped v0.133.118.0, #1419; baseline re-dump v0.133.118.1; verification passed, SC-4 met at ship; SECURITY 0 open; founder rulings 2026-11-27 "Fix both in a follow-up (Recommended)" and 2026-11-28 "Job's private record (Recommended)"; residual `[257-SEEDHOLD-DOUBLE-FAULT]` booked) | 2026-11-28 |
| 258. REDUMPDIRECT | 3/3 | Complete (shipped v0.133.111.0, #1408 at 66a4016e; verification passed 6/6, SECURED; the live direct push is proven by the first migration merge after it) | 2026-11-28 |
| 259. OKXARCHIVEFILLS | 10/10 | Complete (v0.133.116.0 #1421; fixes v0.133.117.0 #1423, v0.133.120.0 #1426, v0.133.125.0 #1431, v0.133.126.0 #1433; plan 10 migrations v0.133.128.0 #1439, v0.133.129.0 #1443); verification passed 2026-12-01 after the PROD backfill (707/801/260 archive fills); SECURITY secured, 0 open | 2026-12-01 |
| 260. CIHEADROOM | 1/1 | Complete (shipped v0.133.113.0, #1414 at d0398d28; verification passed 4/4, SECURED 0 open; ci.yml 511,664 -> 406,613 bytes; deviation: comment move instead of script move) | 2026-11-28 |
| 261. UNITSWITCHEDGES | 7/7 | Complete (shipped v0.133.136.0, #1455; no migration; verification passed, security 0 open; founder ruling "Estimate from holdings" for R3-07) | 2026-12-05 |
| 262. OKXREACHGUARD | 4/4 | Complete (shipped PR-1 v0.133.121.0, #1430, and PR-2 v0.133.124.0, #1432; PROD restore of 2026-08-02..08-19 done 2026-11-28; verification passed 2026-11-29 after the post-derive SC-3 re-read and the plan 04 visual check, delegated by the founder; 263 OKXREACHEDGES owns the routed limits) | 2026-11-29 |
| 263. OKXREACHEDGES | 7/7 | Complete (shipped v0.133.135.0, #1457; SC-1 PROD write of the 72 key-mode rows 2026-12-01, durability read passed 2026-12-02; verification passed; SECURITY 0 open; review clean after 3 rounds; founder rulings 2026-12-01: SC-1 option A, MT5 clock gate "Keep refusing (Recommended)"; 264 KEYBASE booked) | 2026-12-02 |
| 264. KEYBASE | 7/7 | Complete (shipped v0.133.140.0, #1472, records #1473; no migration; SC-1 PROD write of 138 key-mode rows and 138 USD points 2026-12-06, durability read passed 2026-12-07 after the early run and the nightly; 264-07 post-deploy read clean on all five OKX keys; verification passed; SECURITY 27/27 closed; review: four rounds, round F past the three-round limit by founder ruling "Fix both now (Recommended)") | 2026-12-07 |
| 265. CARRIEDMEDIUMS | 7/7 | Complete (shipped v0.133.139.0, #1469; migration 20261206120000 applied to TEST and PROD in run 47660733857, re-dump v0.133.139.1; verification passed 6/6; SECURITY 18/18 closed; review clean after 2 rounds; founder rulings 2026-12-06 "New retryable message (Recommended)" and "Counts only on public row (Recommended)"; owns and closes the six carried MEDIUMs) | 2026-12-06 |
| 266. KEYAHEADCAP | 2/2 | Complete (shipped v0.133.138.0, #1467; migration 20261206103400 applied to TEST and PROD in run 47648796749, re-dump v0.133.138.1; verification passed 2026-12-06 after the post-deploy PROD read: all three strategies re-derived at the 12:25Z/13:25Z ticks; SECURITY 0 open; founder ruling 2026-12-06 "Narrow the cap (Recommended)") | 2026-12-06 |

---

_Shipped milestone details: `.planning/MILESTONES.md` + `.planning/milestones/`._
