# Requirements: Quantalyze, milestone v1.23 HARDEN — security, alerting, tooling

> ⭐ **v1.22 TRUTH closed 2026-12-01.** Its 66 phase-mapped requirements and their traceability rows are archived in `milestones/v1.22-REQUIREMENTS.md`. This file now holds v1.23 only: the requirements that moved from v1.22, PROOF-01 (re-opened), and the "Planned for v1.23" set. The header lines below are kept as written on 2026-11-23, for lineage.

**Defined:** 2026-11-23
**Core Value:** Allocators act on Bridge recommendations and see whether those suggestions actually worked — and can model the impact of composition changes before they make them.
**Milestone goal:** Every number, label and alert we show is correct, or it fails loudly.

**Sources:** `.planning/PROJECT.md` (Current Milestone v1.22), `.planning/research/v1.22/` (SUMMARY, FEATURES, PITFALLS), `.planning/milestones/v1.18-REQUIREMENTS.md` ("Carried to the next milestone"), `.planning/ROADMAP.md` (Phases 221–225), and the 2026-11-23 founder scope input and `TODOS.md` triage. Each requirement names the `TODOS.md` ids it closes in a `(covers: …)` suffix. An `L<n>` id is a `TODOS.md` entry with no id of its own, named by its start line in `TODOS.md` at commit `57bc06f2c` (the #1309 squash, the copy the triage read; `git show 57bc06f2c:TODOS.md`). Find it at HEAD by its text, because line numbers drift.

## Founder decisions binding this milestone (2026-11-23)

- **F-1 Scope and order.** Every open MEDIUM-and-higher `TODOS.md` entry is in scope, ordered data integrity first, then user-facing, then security, then the rest. LOW and INFO entries stay in `TODOS.md`.
- **F-2 No composites** ("Forget about conposites"). No requirement builds, fixes or re-derives a composite. An entry with a composite half keeps only its non-composite half. Phase 223 keeps its flow-source half only.
- **F-3 Demo accounts (`158-OPS-03`).** The two demo accounts are unused: they are deleted, and their credential literals leave the tree, with an absence guard that can still go RED.
- **F-4 GLB-1** (smoothed-MTM expiry day): its trigger has not fired, so it stays out.
- **F-5 Figures: one convention, "365, ddof 1 everywhere".** This applies inside the existing annualization rule: risk is annualized by frequency (crypto 365, traditional 252), returns by calendar, and a blend uses 365 if any leg is crypto. The TypeScript engines move to match Python.
- **F-6 CVaR** is historical CVaR, null below a minimum number of observations.
- **F-7 `189-OPTIONREPLAY-NEXT-MILESTONE` and `164.8.4-REDACT-NO-POSITIVE-SCAN` stay in `TODOS.md`** ("Bleiben in todos"). They are not v1.22 scope.
- **F-8 The `poll_positions` enqueue is live.** Measured on PROD 2026-11-23: `poll_positions` jobs ran on 21 days between 2026-10-24 and 2026-11-23, for one strategy only. Phase 224 must NOT retire it. The direction of `FANOUT-COHORT-SIBLING-POLL-01` (widen the cohort) is right. This overrides the wording of Phase 224's ROADMAP goal and of `TODOS.md` `L2925` for `poll_positions`.
- **F-9 Deribit stale returns** (debug sweep 2026-11-23): one Deribit account's stored returns end 2026-10-26 while its inputs carry a 2026-11-09 flow and its derives report `done`. It gets a stale-returns requirement and a per-venue freshness invariant.
- **F-10 Two milestones** ("Yes, split into two milestones", 2026-11-23). v1.22 TRUTH keeps the data-integrity and user-facing tiers: the carried Phases 155.2, 157, 222, 223 and 225, the groups MT5D, VREAD, DBOOK, FRESH, HOLD, NOCAP, HEAL, FIG, FACT, CACHE, CONN, RLIM and SOAK (SOAK is the independent MT5 oracle, so it stays as wave 0), and PROOF-01. ⭐ Exception: SECR-01 and SECR-02 (delete the two demo accounts, remove the committed demo credentials) stay in v1.22 because `158-OPS-03` is the only HIGH item. v1.23 HARDEN (security, alerting, tooling; planned, starts after v1.22) takes the carried Phases 221 and 224 and the groups SECR-03/04, DBACC, HELD, ALRT, SQLG and LANE, listed under "Planned for v1.23" below. PROOF-01 applies there too. F-1's tier order holds inside each milestone. ⭐ **2026-11-25 (founder ruling in chat; also in `ROADMAP.md` and in each phase's CONTEXT.md):** "We will Move 157 and 155.2 into the next milestone". The carried Phases 155.2 and 157 moved to v1.23 HARDEN, with MT5-07..10, MT5-15, MT5-GOAL-01 and FCONF-01..04. Their requirement text stays under its "Carried" headings below; the traceability table maps them to v1.23. ⭐ **2026-11-27 (founder ruling in chat; also in `ROADMAP.md` and in each phase's CONTEXT.md):** "let's then move 228 & 230 to the next milestone and after 252 close the current one and start the next one". Phases 228 and 230 moved to v1.23 HARDEN, with CONN-02, CONN-04, MT5D-02 and MT5D-03. Their requirement text stays under its v1.22 headings below; the traceability table maps them to v1.23.

**Carried with Phase 155.2 and still binding (verbatim from `milestones/v1.18-REQUIREMENTS.md`):**

**Accounts in scope (founder 2026-11-13):** MM2, MM3, FX-AI_V. Labels only; no login, server or amount appears in this public repo.

- D-A **Pre-mark history: "Accept, judge closed P&L".** Days before a key's first stored NAV mark `S` are realized (closed-balance) basis by design (NAVMTM D-09, no backfill). They are judged against the terminal's closed-trade balance history (Gate A). The open-P&L-included 1% applies to days from `S` on (Gate B). The harness measures and reports the gap; it never invents marks.
- D-B **The 1% is "return gap, in points":** `|ΔE_ours − ΔE_oracle| / E(window start)`, checked separately for cumulative return, start level and end level, held in ONE named constant `MT5_PARITY_TOLERANCE = 0.01`.
- D-C **Statements: the founder gets broker statements** for these accounts and provides them in the session. They are the historical-equity oracle (month-end and/or daily).
- D-D **Clock read: "Allow narrow read".** One named, tick-time-only `Mt5Client` method is admitted; the forbidden list in the contract test stays, and the exception is pinned by a test (precedent `terminal_info`, 153.3/D-31).
- D-E **Weekend reading: "Yes, this weekend".** The founder reads frozen terminal Balance/Equity for each account on Sat 2026-11-14 or Sun 2026-11-15 (the Friday 2026-11-13 close), as one Gate B edge.
  - ⛔ **AMENDED 2026-11-22 (founder ruling, "Accept 11-20 as the edge"):** the D-E edge is the Fri 2026-11-20 frozen close, read from the terminal on Sun 2026-11-22 for MM2, MM3 and FX-AI_V. For this edge only, the Gate B window runs to 2026-11-20, past the 2026-11-19 run day. The 11-13 close is read from the daily statement instead. The text above is kept as lineage.
- Settled 2026-08-14 and unchanged: the measurement window ends before the run day.

Rulings still open are marked **(founder ruling at plan time)** on the requirement they touch. Each such requirement is written so it can be met either way. None is answered here.

## v1.23 Requirements (moved from v1.22)

Kept here when v1.22 closed on 2026-12-01. Every requirement below keeps its id and text. The v1.22 sections they sat in are archived in `milestones/v1.22-REQUIREMENTS.md`.

### Milestone-wide

- [ ] **PROOF-01**: Every gate a v1.22 requirement relies on is proven able to fail. It goes RED on pre-fix code, or on a neutered copy, with the expected named arm as the first failure. The file is then restored from a byte backup (`cp` back, `cmp` against the backup; never `git checkout`, `restore` or `stash`) and goes GREEN again. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`. A loosened tolerance, re-pinned values, a new skip or ledger line, an edit to an applied migration, a mutation waiver or drift made blocking is never a close. This requirement belongs to no single phase: it is a success criterion of every v1.22 phase and is closed at the milestone audit. By F-10 it is also a success criterion of every v1.23 phase, and is closed again at that milestone's audit.

⭐ **Re-opened for v1.23 on 2026-12-01.** It was closed for v1.22 at the v1.22 audit, and by F-10 it is closed again at the v1.23 audit.

### Carried: MT5 verification (Phase 155.2, verbatim from `milestones/v1.18-REQUIREMENTS.md`)

⭐ **Moved to v1.23 HARDEN, 2026-11-25** (founder ruling in chat: "We will Move 157 and 155.2 into the next milestone"). The six requirements below keep their ids and text, and are mapped to v1.23 in the traceability table. The text stays here so that its citations keep resolving.

- [ ] **MT5-07**: Rendered performance matches an external oracle within `MT5_PARITY_TOLERANCE` as defined in D-B: Gate A (pre-`S`, closed-trade balance basis) against the terminal's All-History export, and Gate B (from `S`, open P&L included) against broker statements and the weekend reading (D-C, D-E), over windows that end before the run day.
- [ ] **MT5-08**: The verification runs against the live funded accounts MM2, MM3 and FX-AI_V, with the founder at the terminal on a trading day; a demo, the v1.15 soak account or a weekend-only run does not satisfy it (the weekend reading is an edge input, not the run).
- [ ] **MT5-09**: Every surface that renders strategy performance shows the same, correct MT5 numbers for these accounts. ⚠️ Re-mapped 2026-11-13: the portfolio PDF (retired in Phase 195 TRIM) and `scenario-blend-panels.ts` (deleted) are dropped; the current surface list is fixed at discuss-phase, cited by symbol.
- [ ] **MT5-10**: Every surfaced discrepancy is fixed within the milestone at its root, wherever it lives, including shared backbone money-math (uncapped, founder decision 2026-08-14); a difference passes only if within tolerance, consistently withheld on every surface, or in a named bucket with a recorded founder ruling.
- [ ] **MT5-15**: The `complete_with_warnings` / data-quality flags carried by these accounts are read from stored data and each is eliminated, or understood and accepted in writing.
- [ ] **MT5-GOAL-01** *(umbrella acceptance, no implementation of its own)*: An MT5 strategy is usable end-to-end by the allocator who uploaded it (ingests, projects in a scenario, factsheet viewable), confirmed live by the founder.

### Carried: founder confirmations (Phase 157, verbatim from `milestones/v1.18-REQUIREMENTS.md`)

⭐ **Moved to v1.23 HARDEN, 2026-11-25** (founder ruling in chat: "We will Move 157 and 155.2 into the next milestone"). The four requirements below keep their ids and text, and are mapped to v1.23 in the traceability table. The text stays here so that its citations keep resolving.

- [ ] **FCONF-01**: The founder confirms the 2026-08-04 wizard restart is gone: with a live draft, `+ Strategy` shows the resume banner and Resume lands on the draft's step.
- [ ] **FCONF-02**: The founder sees the amber `wizard-sync-recomputing` block render as specified (heading, no red envelope, no metric numbers).
- [ ] **FCONF-03**: The founder sees the four 153.7 copy members render in a real wizard, with NO Retry control on `SEAM_INTERNAL_FAULT`.
- [ ] **FCONF-04**: `MT5_SPIKE_INVESTOR_PASSWORD` is rotated after the session's live reads, and gate 1 (all three keys sync `complete`) is re-checked afterwards.

### Data integrity: MT5 derives (MT5DERIVE2)

⭐ **MT5D-02 and MT5D-03 moved to v1.23 HARDEN with Phase 230, 2026-11-27** (founder ruling in chat: "let's then move 228 & 230 to the next milestone and after 252 close the current one and start the next one"). They keep their ids and text here, so that their citations keep resolving, and are mapped to v1.23 in the traceability table.

- [x] **MT5D-02**: Once that record has collected real nightly runs, the named cause of MT5 `derive_broker_dailies` second attempts is fixed at its root, so that over seven consecutive nights every MT5 derive ends `done` with `attempts=1`. Raising retries or a watchdog threshold is not a close. (covers: 175-NIGHTLY-MT5-DERIVE-CHECK)
- [x] **MT5D-03**: The MT5 derive values that moved without explanation are replayed under both server-clock settings, and each moved value is attributed to the clock switch or to another named cause. (covers: 202-MT5-CLOCK-LEAD-01)

### User-facing: honest connect answers (CONNECTTRUTH)

⭐ **CONN-02 and CONN-04 moved to v1.23 HARDEN with Phase 228, 2026-11-27** (founder ruling in chat: "let's then move 228 & 230 to the next milestone and after 252 close the current one and start the next one"). They keep their ids and text here, so that their citations keep resolving, and are mapped to v1.23 in the traceability table.

- [ ] **CONN-02**: Reconnecting an MT5 account with a rotated or mistyped password gets a named answer that matches what was stored. Validating and storing the new password, or refusing by name, is a founder ruling at plan time. (covers: L4097)
- [ ] **CONN-04**: `KEY_ORPHANED` copy tells an allocator-role owner which key to Disconnect. The archived-composite case is out (F-2). (covers: 167.1.2-ORPHAN-COPY-FIX)

## Planned for v1.23 HARDEN — security, alerting, tooling

Moved out of v1.22 by founder ruling F-10 (2026-11-23, "Yes, split into two milestones"). Every requirement keeps its id and text. They are mapped to the v1.23 phases in ROADMAP's v1.23 section, and are re-read when v1.23 starts.

### Security: secrets hygiene (SECRETSHYGIENE)

- [x] **SECR-03**: A full-history secret scan runs on a schedule. How historical findings are suppressed (commit-scoped fingerprints, or literals made obviously fake), and whether a red scheduled scan may block a redeploy, are decided at plan time. (covers: SECRETSCAN-FULLHISTORY-01)
- [x] **SECR-04**: `cron_sync_tick` and `ops_staleness_check` post the service key only to exact named hosts, never through a `.up.railway.app` suffix wildcard. The entry's gate-arm and tab-key guard gaps are closed. (covers: 167.1.2.2.2-CRON-TICK-RESIDUALS)

### Security: database access (DBACCESS)

- [x] **DBACC-01**: An anonymous request reads only the named metric keys a factsheet needs, never the whole `metrics_json_by_basis` column. (covers: RANK-SPLAT-01)
- [x] **DBACC-02**: A database-level backstop refuses an `api_keys` write whose `user_id` is not the caller's, including an insert through the admin client. The design gets architecture sign-off at plan time, and `FORCE RLS` on `api_keys` is not the mechanism. (covers: L2267)
- [x] **DBACC-03**: A client role holding UPDATE or DELETE cannot keep a table-wide lock past a set timeout. The timeout mechanism is first proven on TEST to be honoured through PostgREST. (covers: TRIGGERREVOKE-LOCKHOLD-01)
- [x] **DBACC-04**: An owner-surface read that lacks `api_key_id` fails to compile. (covers: 170.6.1.1-API-KEY-ID-OPTIONAL-OWNER-GUARD) ⭐ Founder decision 2026-11-27 ("Accept as narrowed"): met as narrowed — the compile guard (a public row cannot pass as `Strategy`) plus the blocking CI source-scan pin over cast-typed owner selects and its cast-site census; owner reads typed by casts are not compiler-checked. The shared StrategyTable/StrategyGrid optional-key remainder stays on TODOS `170.6.1.1-API-KEY-ID-OPTIONAL-OWNER-GUARD`.
- [x] **DBACC-05**: Each of the six routes outside the audit-log law writes an audit row, or carries a recorded founder exemption. The exact-set allowlist only shrinks. (covers: L2120)
- [x] **DBACC-06**: The `discovery-watchlist` RLS and auth assertions run in CI and can fail there. (covers: 158-OPS-03, MEDIUM entry)

### Carried phase 221 SENTRYSCRUB2

- [x] **SCRB-01**: A direct `Sentry.captureException` of a plain object carrying PostgREST `details` and `hint` produces an envelope with neither, proven by a real-SDK envelope test. (covers: 209-SENTRY-DIRECT-CAPTURE-DETAILS)
- [x] **SCRB-02**: A `captureToSentry` call in a `"use client"` module produces an event that passes the same scrub as a server event, and no build ships a client `Sentry.init` without that scrub in its `beforeSend`. (covers: 167.2.1-CLIENT-SENTRY-NOOP)
- [x] **SCRB-03**: The auth callback's GoTrue error branch logs the `error_code` value, sliced short, and never logs `error_description`. (covers: 219-CALLBACK-VERIFY-ERROR-LOG)

### Observability: alert paging and readers (ALERTPAGE, ALERTREADERS)

- [x] **ALRT-01**: An MT5 outage episode produces exactly one open, one recovered and one close, including when the outage relapses within the hour. A second healthy reading during the held recovery wait sends no duplicate RECOVERED and no false "restarted" wording, and relaunch debt paid outside the heal tick's check still closes the page. Each case is driven by a test on a fake clock across several ticks. (covers: 164.6.8-F4-WR03-DEBT-PAGE-NEVER-ENDS, 164.6.8-R4-SFH-F1-DUPLICATE-RECOVERY)
- [x] **ALRT-02**: An outage is credited to Sentry only when a notification can actually go out. A capture that returns no event id, or that falls inside the rule's action interval, is not credited, and the alert path signals that it was not. (covers: 164.6.8-F3-SENTRY-HALF-NOOP, 164.6.8-WR-R4-01-SENTRY-CREDIT-INSIDE-RULE-INTERVAL)
- [x] **ALRT-03**: A Sentry-credited recovery closes the open page within the probe tick's time budget. (covers: 164.6.8-WR-D16-01-PROBE-BOUND-INLINE-CLOSE)
- [x] **ALRT-04**: Every failure on the paging path, including a failed open-record write and the path's own failure handlers, logs at ERROR level or as a Sentry event, never at WARNING. (covers: 164.6.8-N2-OPEN-RECORD-FAILS-AT-WARNING, 164.6.8-WR05-ALERT-PATH-HANDLERS-AT-WARNING)
- [x] **ALRT-05**: `ops_staleness_check` reads its own delivery outcome from `net._http_response` and reports a failed delivery. A queued pg_net request is never taken as delivered. (covers: 164.6.8-F5-READER-DELIVERY-UNOBSERVED)
- [x] **ALRT-06**: The scrub reader reads every row since its last tick, and a second failed scrub with the same cause within an hour is paged, never marked paged and dropped. (covers: 164.6.8-F6-SCRUB-READER-NEWEST-ONLY, 164.6.8-N3-SCRUB-SECOND-FAILURE-SUPPRESSED)
- [x] **ALRT-07**: One key failing two syncs in a row does not page every hour. Paging happens at account or cohort level, followed by one recovered notice. (covers: 164.6.8-WR06-CRON-SYNC-ERRORS-PAGE-ON-PER-KEY-FAULTS)
- [x] **ALRT-08**: A failed match-engine cron run produces a readable signal outside the cron itself. Whether a tick that processes nothing counts as a failure is a founder ruling at plan time. (covers: L2255)

### Observability: held Sentry captures (SENTRYHELD)

- [x] **HELD-01**: A failing anonymous read produces exactly one tagged Sentry event that arrives, because the capture is held before the throw. (covers: 170.6.1.1-FAILANONREAD-CAPTURE-HELD)
- [x] **HELD-02**: A landing page view with failing social-proof stats produces at most one Sentry event per throttle window. (covers: 170.6.1.1-LANDING-CAPTURE-THROTTLE)

### CI and tooling: SQL gates (SQLGATES2)

- [x] **SQLG-01**: The anon strategies-projection census derives every axis from its source of truth (the route list from `PUBLIC_ROUTES`), so adding a public route without the census fails CI by name. (covers: 170.6.1.1-CENSUS-STALE-AXES)
- [x] **SQLG-02**: Every hidden-column exemption in the anon grants gate is asserted to be denied to anon. (covers: 170.6.1.1-GATE-HIDDEN-EXEMPTIONS-UNENFORCED)
- [x] **SQLG-03**: The trade-fetch provenance gate carries `RED-UNDER` twins, a CHECK-definition check, a rollback backup, and read and write denial arms. (covers: 167.1.2.2.2-PROVENANCE-GATE-RESIDUALS)
- [x] **SQLG-04**: `apply-test` tells a seeded ledger row apart from an applied migration without loosening its refusal, and its documented remedy never sends a migration to PROD without crossing TEST. (covers: 164.8-APPLYTEST-CANNOT-TELL-SEEDED-FROM-APPLIED)
- [x] **SQLG-05**: The contradictory VAC-04 acknowledgement blocks and the inverted check-6 note in applied migration `20260907130000` are corrected forward, after the CLI plan reading and after SQLG-04. The applied file is never edited. (covers: 164.7-MIGRATION-COMMENT-DRIFT)

### CI and tooling: test lanes (TESTLANES)

- [x] **LANE-01**: The live-DB execution ledger reads `ENTRY_COUNT = 0` with no assertion weakened. The wizard RPC role-gate failure (42501) is resolved by a migration or by an invariant (founder ruling at plan time). (covers: 164.9-LIVEDB-LANE-EXECUTION-CENSUS)
- [x] **LANE-02**: A sustained read timeout on a fence RPC fails the test, never skips it green, and `rpc` is not put back on the retried side. (covers: 164.9-RPC-RETRY-NARROWED-SKIP-REOPENED)
- [x] **LANE-03**: The lint gate reports the same warnings with a cold cache and a warm one. (covers: LINT-CACHE-MASKS-WARNINGS)
- [x] **LANE-04**: Whether PROD's Postgres image crashes a backend on a function EXECUTE denial after `SET ROLE` is measured on that image version locally, never against PROD. The verdict is recorded, and if it crashes, the exposure is fixed. (covers: 164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH)

### Carried phase 224 DEADLEFTOVERS

- [x] **DEAD-01**: `get_admin_compute_jobs` no longer exists on TEST or PROD, and no caller, test or census names it. (covers: 169-DEAD-ADMIN-JOBS-RPC)
- [x] **DEAD-02**: The retired `compute_analytics` family's daily enqueue and its `compute_job_kinds` rows are removed only after a read-only PROD count of jobs created per day for those kinds (the measurement behind F-8) shows none, and no queued row of those kinds can still exist. The `poll_positions` enqueue stays (F-8). (covers: L2925, the `compute_analytics` half)
- [x] **DEAD-03**: `managerSideKeyIds`, `excludedManagerSide` and the `"legacy"` `equityCurveSource` value are deleted together with their tests. (covers: 176-INERT-LEFTOVERS)
- [x] **DEAD-04**: Every reconstruct cap, marker and orphaned crawl item is removed or given a live caller, and `test_the_d04_inert_helpers_stay` is retired or rewritten to match. (covers: 176-RECONSTRUCT-CAP-MARKER-INERT)
- [x] **DEAD-05**: `src/lib/database.types.ts` declares no function that the schema lacks, and the way it is kept current (a regeneration step with a freshness gate, or a recorded decision) is written down. (covers: 164.5-STALE-GENERATED-TYPES)
- [x] **INT-01**: `first_hop_enqueue_sweep` names the contact form, never "contact support", in the sentence it writes to `strategy_analytics.computation_error`; rows still holding the old sentence are updated by exact match; a SQL gate fails on "contact support". (covers: 222-FIRST-HOP-SWEEP-CONTACT-SUPPORT; added to Phase 224 by founder ruling 2026-11-28, "Debt, fix early v1.23 (Recommended)")

## Future Requirements

Acknowledged, not in the v1.22 roadmap.

- **MTWEDGE-01** *(event-gated: waits on a real -10005 wedge, so it cannot be scheduled)*: When the next real MT5 -10005 account-switch wedge occurs, its captured snapshot names the mechanism before the auto-recycle erases the evidence. The recycle is never disabled to keep evidence. (covers: MT5-SWITCH-WEDGE-CAUSE-01)
- **LATENT-01** *(BINANCEREADY; trigger: the first Binance key is onboarded)*: A Binance futures account's collateral reaches the derive and holdings. Realized P&L, funding and marks read through methods the pinned ccxt has. The cron and the fetcher share one spelling of the income-fallback flag. (covers: 167.2.1.1-BINANCE-FUTURES-WALLET-UNREAD, 187-BINANCEINCOME-NEXT-MILESTONE, 167.1.2.2.2-INCOME-FALLBACK-PRODUCER-PIN)
- **LATENT-02** *(SHAREDDEADKEYS; trigger: a curve carries `shared_account_no_working_key`, or an sFOX key is onboarded)*: A shared account whose keys all fail follows the rule that a dead key affects only itself, not the older D-18 path. (covers: 186-SHARED-ACCOUNT-NO-WORKING-KEY)
- **Per-server clock** (parked MT5SERVERLEARN, carried from v1.18): only if the three MT5 accounts turn out to sit on servers with different DST rules.
- **Timeout findings #8 and #10** (TODOS, 153.5, carried from v1.18): tune from percentile data across several nightlies; booked separately if the data is not in by the milestone close.

## Out of Scope

| Item | Reason |
|------|--------|
| A public "verified" badge or advertising MT5 | MT5 is not advertised until Phase 155.2 passes (carried from v1.18) |
| Using our own gateway read as an MT5 oracle; spreading open P&L back over pre-mark history; widening the 1%; hardcoding a server offset | Carried from v1.18 and binding on 155.2 (D-A, D-B, MT5-06) |
| Composite work of any kind, including `180-BYBIT-LIVE-FLOW-KINDS`, `186-COMPOSITE-MEMBER-READ-GAPS`, the composite member read in `186-OTHER-FUNDING-CALLERS-DROP`, the composite halves of `167.1.2-ORPHAN-COPY-FIX` and `L2214`, the eight composite-only entries the triage dropped, and "MT5 as a composite member" (a v1.18 Future Requirement) | F-2, founder 2026-11-23: "Forget about conposites" |
| `189-OPTIONREPLAY-NEXT-MILESTONE` | F-7, founder 2026-11-23: "Bleiben in todos" |
| `164.8.4-REDACT-NO-POSITIVE-SCAN` | F-7, founder 2026-11-23: "Bleiben in todos" (it also carries a 2026-09-19 "NO PHASE" decision) |
| GLB-1 smoothed-MTM expiry day | F-4: its trigger has not fired |
| Retiring the `poll_positions` enqueue | F-8: measured live on PROD 2026-11-23 |
| BINANCEREADY / SHAREDDEADKEYS | Latent, with no PROD exposure today; see Future Requirements |
| MT5WEDGE | Event-gated; see Future Requirements |
| LOW and INFO `TODOS.md` entries | F-1; they stay in `TODOS.md` |
| `TODOS.md` entries marked ACCEPTED (founder-accepted limits, nine of them MEDIUM) | Not open; they stay as accepted limits unless the founder reopens one |
| Deleting the FIXED, STALE and composite-only `TODOS.md` entries | Records work, not a requirement |
| Rewriting git history to remove the demo credentials | Cannot reach clones or caches; declined under SEC-02 (2026-08-26) |
| New runtime packages, `sentry-sdk` 3.x, `use cache` / Cache Components | Research: no group needs them, and `sentry-sdk` 3.0 removes a hook the redaction depends on |

## Traceability

The roadmapper fills the empty Phase cells. Status cells stay a bare `Pending`, because `phase complete` flips only an exact `Pending`, `In Progress` or `Gaps Found`.

| Requirement | Phase | Status |
|-------------|-------|--------|
| MT5-07 | Phase 155.2 (v1.23) | Pending |
| MT5-08 | Phase 155.2 (v1.23) | Pending |
| MT5-09 | Phase 155.2 (v1.23) | Pending |
| MT5-10 | Phase 155.2 (v1.23) | Pending |
| MT5-15 | Phase 155.2 (v1.23) | Pending |
| MT5-GOAL-01 | Phase 155.2 (v1.23) | Pending |
| FCONF-01 | Phase 157 (v1.23) | Pending |
| FCONF-02 | Phase 157 (v1.23) | Pending |
| FCONF-03 | Phase 157 (v1.23) | Pending |
| FCONF-04 | Phase 157 (v1.23) | Pending |
| SCRB-01 | Phase 221 (v1.23) | Complete |
| SCRB-02 | Phase 221 (v1.23) | Complete |
| SCRB-03 | Phase 221 (v1.23) | Complete |
| DEAD-01 | Phase 224 (v1.23) | Complete |
| DEAD-02 | Phase 224 (v1.23) | Complete |
| DEAD-03 | Phase 224 (v1.23) | Complete |
| DEAD-04 | Phase 224 (v1.23) | Complete |
| DEAD-05 | Phase 224 (v1.23) | Complete |
| INT-01 | Phase 224 (v1.23) | Complete |
| PROOF-01 | Every v1.23 phase by F-10 (closed at the milestone audit; closed for v1.22 at the v1.22 audit 2026-12-01) | Pending |
| MT5D-02 | Phase 230 (v1.23) | Complete (#1358; nine clean nights 2026-11-27 to 2026-12-05, verified 2026-12-06) |
| MT5D-03 | Phase 230 (v1.23) | Complete (capture and full replay 2026-12-06; every moved value attributed, verified 2026-12-06) |
| CONN-02 | Phase 228 (v1.23) | Pending |
| CONN-04 | Phase 228 (v1.23) | Pending |
| SECR-03 | Phase 242 (v1.23) | Complete |
| SECR-04 | Phase 242 (v1.23) | Complete |
| DBACC-01 | Phase 243 (v1.23) | Complete |
| DBACC-02 | Phase 243 (v1.23) | Complete |
| DBACC-03 | Phase 243 (v1.23) | Complete |
| DBACC-04 | Phase 244 (v1.23) | Complete |
| DBACC-05 | Phase 244 (v1.23) | Complete |
| DBACC-06 | Phase 244 (v1.23) | Complete |
| ALRT-01 | Phase 245 (v1.23) | Complete |
| ALRT-02 | Phase 245 (v1.23) | Complete |
| ALRT-03 | Phase 245 (v1.23) | Complete |
| ALRT-04 | Phase 245 (v1.23) | Complete |
| ALRT-05 | Phase 246 (v1.23) | Complete |
| ALRT-06 | Phase 246 (v1.23) | Complete |
| ALRT-07 | Phase 246 (v1.23) | Complete |
| ALRT-08 | Phase 246 (v1.23) | Complete |
| HELD-01 | Phase 247 (v1.23) | Complete |
| HELD-02 | Phase 247 (v1.23) | Complete |
| SQLG-01 | Phase 248 (v1.23) | Complete |
| SQLG-02 | Phase 248 (v1.23) | Complete |
| SQLG-03 | Phase 248 (v1.23) | Complete |
| SQLG-04 | Phase 248 (v1.23) | Complete |
| SQLG-05 | Phase 248 (v1.23) | Complete |
| LANE-01 | Phase 249 (v1.23) | Complete |
| LANE-02 | Phase 249 (v1.23) | Complete |
| LANE-03 | Phase 249 (v1.23) | Complete |
| LANE-04 | Phase 249 (v1.23) | Complete |

**Coverage:**
- 116 requirements in all, across two milestones (F-10). FLOWK-01 was dropped by the founder on 2026-11-23 and is not counted.
- ⭐ **2026-12-01: v1.22 closed. Its 66 phase-mapped rows left this table for `milestones/v1.22-REQUIREMENTS.md`, and PROOF-01 re-opened for v1.23.** The two lines below are kept for lineage.
- **v1.22 TRUTH: 67.** ⭐ 2026-11-27: was 71; CONN-02 and CONN-04 (Phase 228) and MT5D-02 and MT5D-03 (Phase 230) moved to v1.23 with their phases (founder: "let's then move 228 & 230 to the next milestone and after 252 close the current one and start the next one"), so MT5D counts 6 and CONN 4 in v1.22 below, New groups 57, and Mapped 67/67 to 17 phases (222, 223, 225, 226, 227, 229, 231–241). ⭐ 2026-11-25: was 81; the carried 10 (MT5 6 on 155.2, FCONF 4 on 157) moved to v1.23 with their phases (founder: "We will Move 157 and 155.2 into the next milestone"). Phases 222, 223 and 225: 9 (ERRC 3, FLOWK 2, ONCE 4). New groups: 61 (MT5D 8, VREAD 8, DBOOK 2, FRESH 2, HOLD 5, NOCAP 4, HEAL 5, FIG 5, FACT 5, CACHE 4, CONN 6, RLIM 2, SOAK 3, SECR-01/02 2). Milestone-wide: 1 (PROOF-01). Mapped: 71/71, to 19 phases (222, 223, 225, 226–241). Phases 250–252, booked later, own no requirement row.
- **v1.23 HARDEN, planned: 49.** ⭐ 2026-11-27: was 45; Mapped 49/49 to 14 phases (155.2, 157, 221, 224, 228, 230, 242–249). Carried Phases 221 and 224: 8 (SCRB 3, DEAD 5). Moved from v1.22 on 2026-11-25 with Phases 155.2 and 157: 10 (MT5 6, FCONF 4). Moved from v1.22 on 2026-11-27 with Phases 228 and 230: 4 (CONN-02, CONN-04, MT5D-02, MT5D-03). New groups: 27 (SECR-03/04 2, DBACC 6, ALRT 8, HELD 2, SQLG 5, LANE 4). Mapped: 45/45, to 12 phases (155.2, 157, 221, 224, 242–249). PROOF-01 applies there too and is counted once, under v1.22.
- Unmapped: 0. Every requirement maps to exactly one phase, and PROOF-01 is milestone-wide.
- TODOS coverage: every open MEDIUM-and-higher entry in the 2026-11-23 triage (94 open, counting `158-OPS-03`'s HIGH and MEDIUM entries separately), plus the MEDIUM entries already owned by 221–223, maps to a requirement above, to a Future Requirement (MTWEDGE-01, LATENT-01, LATENT-02), or to a recorded exclusion (F-2 composite, F-7). None is unplaced. Basis: the triage's per-entry table, checked by id; `TODOS.md` at HEAD was not re-read. The LOW entries that Phase 224 owns are covered by DEAD-01..05 because the phase owns them by name.

---
*Requirements defined: 2026-11-23*
*Last updated: 2026-12-01, v1.22 closed and archived; this file now holds v1.23 (earlier 2026-12-01: PROOF-01 closed for v1.22 at the milestone audit; 2026-11-27: Phases 228 and 230 and their 4 requirements moved to v1.23 by founder ruling (2026-11-25: Phases 155.2 and 157 and their 10 requirements moved to v1.23 by founder ruling; 2026-11-23: roadmap created, traceability filled, and the v1.23 requirements moved under "Planned for v1.23" by F-10))*
