# Requirements: Quantalyze, milestone v1.24 TIGHTEN — carried debt, venue robustness, ops and upkeep

> ⭐ **v1.23 HARDEN closed 2026-12-07.** Its requirements and traceability rows are archived in `milestones/v1.23-REQUIREMENTS.md` (and v1.22's in `milestones/v1.22-REQUIREMENTS.md`). This file holds v1.24 only: the 12 requirements carried with Phases 155.2, 157 and 228, PROOF-01 (re-opened), and the new requirements drawn from the founder-approved scope of 2026-12-06.

**Defined:** 2026-12-07
**Core Value:** Allocators act on Bridge recommendations and see whether those suggestions actually worked — and can model the impact of composition changes before they make them.
**Milestone goal:** Close the founder-ruled backlog. Keep OKX and MT5 reads robust and measured, make ops and alerting report truthfully, add the missing venue data, and finish the small product and upkeep items.

**Sources:** the founder-approved scope of 2026-12-06 (recorded in `.planning/PROJECT.md`, Current Milestone v1.24), `TODOS.md` at the head of branch `v1.23-close`, `.planning/milestones/v1.23-MILESTONE-AUDIT.md` (tech debt), and `.planning/milestones/v1.23-phases/246-*/246-SECURITY.md` (observation 1). Research was skipped: the scope has no new domain. Each requirement names the `TODOS.md` id it closes in a `(covers: …)` suffix, so the shipping phase can delete that entry. An entry with no bracketed id is named by its heading text, quoted. Line numbers drift, so find an entry at HEAD by its id or text.

**Marking.** A requirement whose item could not be found, or looks partly or wholly fixed at HEAD, carries **(verify at plan time: …)** with what was found on 2026-12-07. It stays in scope until the plan-time reading settles it.

## Founder decisions binding this milestone

- **V-1 Scope (founder 2026-12-06).** The founder approved the scope list in full and excluded FOUNDER OPS (`RESEND_API_KEY`, the Deribit/Zavara mandate reconciliation, the sFOX/Nautilus go-live) and every `[263-COMPOSITE-*]` entry: "keep them in todos but don't include in next milestone". See Out of Scope.
- **V-2 PROOF-01 applies to every v1.24 phase.** It carries over from v1.22's F-10, which extended it to v1.23. It is a success criterion of every v1.24 phase and is closed again at the v1.24 milestone audit.
- **V-3 The migration lane.** A merge that touches `supabase/migrations/**` applies to shared TEST first (`supabase-migrate.yml`, `apply-test`). PROD then auto-applies once `apply-test` succeeds. The founder removed the `Production` environment's human reviewer on 2026-09-23 ("it should just apply. I want to develop fast"; `CLAUDE.md`, Phase 164.4.2 correction). So:
  - every review a migration needs, including a clean `migration-reviewer` and `rls-policy-auditor` pass, happens before the merge;
  - an applied migration is never edited, only corrected forward by a new migration;
  - a new data-reading `DO`-block guard is refused at author time by `scripts/lint-migration-data-dependence.mjs`, with no opt-out marker;
  - if `apply-test` refuses, the remedy is to revert the merge, never to edit `supabase-migrate.yml`.
- **V-4 TODOS closure rule (founder decision 2026-11-14, `CLAUDE.md` "TODOS.md holds open work only").**
  - (a) LOW and INFO review survivors are recorded in the phase's own `REVIEW.md` and are never booked in `TODOS.md`.
  - (b) Every phase ship deletes the `TODOS.md` entries it closed, in the same PR, and names them in its CHANGELOG entry. Ticking `[x]` or adding a "CLOSED" paragraph is not enough. A pointer in `CLAUDE.md`, a runbook or a test that cites a closed id is fixed in the same PR.
  - A test or script that reads `TODOS.md` to keep an entry alive is the wrong shape.

**Carried with Phase 155.2 and still binding (verbatim from `milestones/v1.18-REQUIREMENTS.md`):**

**Accounts in scope (founder 2026-11-13):** MM2, MM3, FX-AI_V. Labels only; no login, server or amount appears in this public repo.

- D-A **Pre-mark history: "Accept, judge closed P&L".** Days before a key's first stored NAV mark `S` are realized (closed-balance) basis by design (NAVMTM D-09, no backfill). They are judged against the terminal's closed-trade balance history (Gate A). The open-P&L-included 1% applies to days from `S` on (Gate B). The harness measures and reports the gap; it never invents marks.
- D-B **The 1% is "return gap, in points":** `|ΔE_ours − ΔE_oracle| / E(window start)`, checked separately for cumulative return, start level and end level, held in ONE named constant `MT5_PARITY_TOLERANCE = 0.01`.
- D-C **Statements: the founder gets broker statements** for these accounts and provides them in the session. They are the historical-equity oracle (month-end and/or daily).
- D-D **Clock read: "Allow narrow read".** One named, tick-time-only `Mt5Client` method is admitted; the forbidden list in the contract test stays, and the exception is pinned by a test (precedent `terminal_info`, 153.3/D-31).
- D-E **Weekend reading: "Yes, this weekend".** The founder reads frozen terminal Balance/Equity for each account on Sat 2026-11-14 or Sun 2026-11-15 (the Friday 2026-11-13 close), as one Gate B edge.
  - ⛔ **AMENDED 2026-11-22 (founder ruling, "Accept 11-20 as the edge"):** the D-E edge is the Fri 2026-11-20 frozen close, read from the terminal on Sun 2026-11-22 for MM2, MM3 and FX-AI_V. For this edge only, the Gate B window runs to 2026-11-20, past the 2026-11-19 run day. The 11-13 close is read from the daily statement instead. The text above is kept as lineage.
- Settled 2026-08-14 and unchanged: the measurement window ends before the run day.

**References in the carried text.** `F-2` (no composites) and `F-10` (two milestones) are v1.22 founder decisions, defined in `milestones/v1.22-REQUIREMENTS.md` and restated in `milestones/v1.23-REQUIREMENTS.md`. `L4097` is a `TODOS.md` entry with no id of its own, named by its start line in `TODOS.md` at commit `57bc06f2c` (`git show 57bc06f2c:TODOS.md`).

Rulings still open are marked **(founder ruling at plan time)** on the requirement they touch. Each such requirement is written so it can be met either way. None is answered here.

## v1.24 Requirements

### Milestone-wide

- [ ] **PROOF-01**: Every gate a v1.22 requirement relies on is proven able to fail. It goes RED on pre-fix code, or on a neutered copy, with the expected named arm as the first failure. The file is then restored from a byte backup (`cp` back, `cmp` against the backup; never `git checkout`, `restore` or `stash`) and goes GREEN again. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`. A loosened tolerance, re-pinned values, a new skip or ledger line, an edit to an applied migration, a mutation waiver or drift made blocking is never a close. This requirement belongs to no single phase: it is a success criterion of every v1.22 phase and is closed at the milestone audit. By F-10 it is also a success criterion of every v1.23 phase, and is closed again at that milestone's audit.

⭐ **Re-opened for v1.24 on 2026-12-07.** It was closed for v1.22 and for v1.23 at their audits. By V-2 it is a success criterion of every v1.24 phase, applied to the gates every v1.24 requirement relies on, and is closed again at the v1.24 audit.

## Carried from v1.23

⭐ **Moved to v1.24 TIGHTEN, 2026-12-06** (founder ruling: "Close v1.23 after 264 (Recommended)", plus "my blockers should be moved to the next milestone"). The 12 requirements below keep their ids and text. All three phases wait only on founder actions.

### Carried from v1.23: MT5 verification (Phase 155.2, verbatim from `milestones/v1.18-REQUIREMENTS.md`)

- [ ] **MT5-07**: Rendered performance matches an external oracle within `MT5_PARITY_TOLERANCE` as defined in D-B: Gate A (pre-`S`, closed-trade balance basis) against the terminal's All-History export, and Gate B (from `S`, open P&L included) against broker statements and the weekend reading (D-C, D-E), over windows that end before the run day.
- [ ] **MT5-08**: The verification runs against the live funded accounts MM2, MM3 and FX-AI_V, with the founder at the terminal on a trading day; a demo, the v1.15 soak account or a weekend-only run does not satisfy it (the weekend reading is an edge input, not the run).
- [ ] **MT5-09**: Every surface that renders strategy performance shows the same, correct MT5 numbers for these accounts. ⚠️ Re-mapped 2026-11-13: the portfolio PDF (retired in Phase 195 TRIM) and `scenario-blend-panels.ts` (deleted) are dropped; the current surface list is fixed at discuss-phase, cited by symbol.
- [ ] **MT5-10**: Every surfaced discrepancy is fixed within the milestone at its root, wherever it lives, including shared backbone money-math (uncapped, founder decision 2026-08-14); a difference passes only if within tolerance, consistently withheld on every surface, or in a named bucket with a recorded founder ruling.
- [ ] **MT5-15**: The `complete_with_warnings` / data-quality flags carried by these accounts are read from stored data and each is eliminated, or understood and accepted in writing.
- [ ] **MT5-GOAL-01** *(umbrella acceptance, no implementation of its own)*: An MT5 strategy is usable end-to-end by the allocator who uploaded it (ingests, projects in a scenario, factsheet viewable), confirmed live by the founder.

### Carried from v1.23: founder confirmations (Phase 157, verbatim from `milestones/v1.18-REQUIREMENTS.md`)

- [ ] **FCONF-01**: The founder confirms the 2026-08-04 wizard restart is gone: with a live draft, `+ Strategy` shows the resume banner and Resume lands on the draft's step.
- [ ] **FCONF-02**: The founder sees the amber `wizard-sync-recomputing` block render as specified (heading, no red envelope, no metric numbers).
- [ ] **FCONF-03**: The founder sees the four 153.7 copy members render in a real wizard, with NO Retry control on `SEAM_INTERNAL_FAULT`.
- [ ] **FCONF-04**: `MT5_SPIKE_INVESTOR_PASSWORD` is rotated after the session's live reads, and gate 1 (all three keys sync `complete`) is re-checked afterwards.

### Carried from v1.23: honest connect answers (Phase 228, verbatim from `milestones/v1.22-REQUIREMENTS.md`)

- [ ] **CONN-02**: Reconnecting an MT5 account with a rotated or mistyped password gets a named answer that matches what was stored. Validating and storing the new password, or refusing by name, is a founder ruling at plan time. (covers: L4097)
- [ ] **CONN-04**: `KEY_ORPHANED` copy tells an allocator-role owner which key to Disconnect. The archived-composite case is out (F-2). (covers: 167.1.2-ORPHAN-COPY-FIX)

## New requirements

### Carried debt: data integrity and correctness (TODOS sweep-3 items 1–8, plus two more from the sweep) — DEBT

- [x] **DEBT-01**: The OKX open profit that is still counted twice in the stored `allocator_holdings` history rows of OKX-holding allocators, and in the append-only scenario-commit audit sizes, is resolved. Either those rows are corrected by a founder-ruled path, or every reader stops presenting them as measured levels until they age out. A test proves that no reader shows a double-counted level as measured. Which path is a **(founder ruling at plan time)**; the entry's own trigger is a founder request. (covers: 167.2.1.1.1.1-OKX-DOUBLE-COUNT-BEYOND-REBUILD-WINDOW)
- [x] **DEBT-02**: Every `strategy_analytics` row whose `series_completeness` is NULL is re-produced through its own producer, never through a backfill `UPDATE`: a keyed strategy is re-derived (`derive_broker_dailies`), and a keyless CSV strategy re-runs `compute_analytics_from_csv`. A read-only PROD count, marker first, then shows zero NULL rows, or names each remaining row and why its producer cannot run. 19 of 45 was the 2026-11-14 reading; re-measure it. A composite row is re-stitched only if V-1's composite exclusion permits; that is a **(founder ruling at plan time)**. (covers: `DEF-142.2-09`, entry 9 of "v1.16 Phase-142.2 (MT5 on the unified backbone) — deferred items")
- [x] **DEBT-03**: A switched OKX key whose latest completed day's BTC close lands after the derive's current retry budget still ends `done` that night. First the time the close is actually written is measured, and its writer named. Then either the `switch_anchor_unpriced` retry window outlasts that time, or the derive is ordered after the close lands. A derive arm in which the close arrives after the current budget is shown RED on today's scheduling. (covers: 261-SWITCH-ANCHOR-CLOSE-LATE)
- [x] **DEBT-04**: No unbounded `.select()` on an unbounded-growth table can silently truncate at PostgREST's 1000-row cap. The census of such sites is re-measured at HEAD and itemised site by site, because the "7 remaining sites" figure was never itemised. Each site then uses a COUNT, `.range()` pagination, or an explicit `.limit()` that says so. A test or static gate fails on a new unbounded site. Named candidates: the `sync-funding` and `reconcile-strategies` cron sweeps, the `allocator/scenario/commit` holdings recompute, the `queries.ts` discovery aggregates, the marketing headline AUM sum, and `cron/cleanup-ack-tokens`'s reported deletion count. (covers: "CLASS — unbounded `.select()` on unbounded-growth tables", entry 4 of "v1.16 Phase-141.2 (SEAMFIX) — known limitations, residuals and class censuses")
- [x] **DEBT-05**: A recompute after an API key is deleted (`api_key_id` set NULL by `ON DELETE SET NULL`) never stamps `user_supplied` on a broker-derived series. `_stamp_user_supplied` in `analytics_runner.py` uses a structural check, not a null test, and a test with a deleted key fails first. (covers: `DEF-142.2-15` (a))
- [x] **DEBT-06**: `nav_gap_days` in `broker_dailies.py` counts interior holes only. An account whose NAV history starts later, or ends earlier, than the requested span is not stamped `sampled_gapped` for its leading or trailing gap, and a test with a late-starting account fails first. (covers: `DEF-142.2-15` (b)) ⛔ **CORRECTED 2026-12-10 (Phase 267, founder ruling):** the premise does not hold at HEAD (the count is already interior-only), so no test can fail first on today's code. Closed by a pinning test proven RED on a neutered copy, with no production change; see the ROADMAP SC-3 note. The original wording is kept as lineage.
- [x] **DEBT-07**: The composite exclusion in `analytics_runner.py` (`_stamp_user_supplied`'s caller) rests on structural identity, not on the `existing_flags` `'composite'` marker. A recompute of a row whose marker was cleared does not stamp `user_supplied`. This touches composite rows only to keep their provenance stamp honest, and builds no composite feature. (covers: `DEF-142.2-15` (c))
- [x] **DEBT-08**: `read_writer_basis` tells an empty-but-present writer basis apart from an absent one. A stitched account whose members all store an empty basis raises `writer_basis_absent_stitched`. Neither falls back quietly to the legacy roll. A test fails first on today's code; noting that the legacy roll is "still correct" is not a close. (covers: 167.1.2.2.1-WRITER-BASIS-EMPTY-READS-LEGACY)
- [x] **DEBT-09**: The allocator compose job splits departed and stitch-source BTC keys at their interior unpriced days exactly like counted keys, or refuses them with `key_inputs_mismatch` when they carry holes. A test fails first on today's code. (covers: 164.6.6.2.1-STITCH-DEPARTED-HOLE-SPLIT)
- [x] **DEBT-10**: A hop-2 failure restores everything hop 1 wrote, as the founder chose on 2026-08-25 (161.1-DEC D9, "widen the guard"). That means `data_quality_flags`, the by-basis scalars and the persisted basis series, snapshotted at hop-1 entry and restored on the hop-2 failure path. A test drives a hop-2 failure and shows every hop-1 write restored. If the snapshot proves large or awkward, atomicity is revisited with the founder before the failure path grows. (covers: "161.1-DEC (founder decisions, 2026-08-25)", DEC-2) **(verify at plan time: the entry says "it is not shown implemented"; no code reading was taken on 2026-12-07)**
- [x] **DEBT-11**: A migration with an executable `SET [LOCAL] ROLE` or `set_config('role', …)` followed by a possibly refused function call, or a `GRANT <role> TO CURRENT_USER`, is refused at author time. The refusal is in the `sql-gate-lint` family over `supabase/migrations/*.sql`, with a red and a green fixture and no opt-out marker. (covers: 249-MIGRATION-ROLE-SWITCH-GUARD)
- [x] **DEBT-12**: A CSV `asset_class` fill that arrives while a recompute is in flight gets its classification applied to the figures, instead of the current 409 refusal. Either the fill forces a follow-on job rather than being absorbed by `_enqueue_compute_job_internal`'s dedupe (a distinct idempotency key or a supersede arm), or the worker re-reads `asset_class` at write time and compares-and-sets. The fill is then never refused, and a test of a fill landing mid-compute shows the final figures use the new class. It changes the job/worker contract and the queue's dedupe invariant, so the choice is made at plan time. (covers: "FOLLOW-UP PHASE CANDIDATE — make the FILL arm's recompute actually guaranteed instead of refusing when it cannot be", Phase 146.2 recorded deferrals, second pass)
- [x] **DEBT-13**: `persist_allocator_holdings` no longer carries `HOLDINGS_CONFLICT_TARGET_PRE_D10` or its 42P10 retry branch, and their tests are removed with them. The same change updates the header of `supabase/migrations/down/20261011120000-rollback.sql` to say the writer must be rolled back first. The trigger is read first: a marker-first PROD read of `pg_indexes` on `allocator_holdings` shows the five-column unique index and not the four-column one. (covers: 170.4-HOLDINGS-UPSERT-FALLBACK)

### Carried debt: copy defects and lint (TODOS sweep-3 item 9) — COPY, LINT

- [x] **COPY-01**: A blank-slate Scenario (no strategy, 0 overlapping days) says to add strategies in every blend tile, not "Warming up — need 30 more days of synced data". Its embedded factsheet shows an honest empty state, not "0 observations" with the generic thesis "Scenario is a systematic strategy". (covers: 167.1.2.2-SCENARIO-BLANK-SLATE-COPY)
- [x] **COPY-02**: The Holdings tab's Strategies table empty state in `HoldingsTable.tsx` branches on the shared `hasConnectedKeys` predicate. With a connected key, it says no strategy is linked to the connected accounts yet. Without one, it keeps the connect prompt. (covers: 170.4-STRATEGIES-TABLE-CONNECT-COPY)
- [x] **COPY-03**: On the /allocations Scenario tab at narrow widths (measured at 500 px and 735 px), the sticky "No changes yet / Commit scenario" bar sits flush on the bottom nav, with no gap the chart scrolls through. The scroll container's own bottom padding is measured before the fix. (covers: 169.1-UAT-SCENARIO-COMMIT-BAR-GAP)
- [x] **COPY-04**: At 390 px the scenario composer's sticky commit bar change summary (for example "+0.67 Sharpe · −6.5% Max DD · +4.5% TWR") does not run underneath the Reset button, measured at 390 px. (covers: 170.1-SC5-SCENARIO-NARROW-DEFECTS item (1))
- [x] **COPY-05**: The CSV envelope summary pluralises correctly ("1 row", not "(1 rows)"). Once COPY-04 and COPY-05 both close, the entry is deleted. (covers: 170.1-SC5-SCENARIO-NARROW-DEFECTS item (4))
- [x] **LINT-01**: `eslint-config-next` is at 16.4.2 or later, with its `eslint-plugin-react-hooks` 7.1.x. `npm run lint` exits 0 because the flagged sites in `src/` were fixed (64 errors across `set-state-in-effect`, `refs`, `purity`, `immutability`, `preserve-manual-memoization` and `error-boundaries` at the 2026-10-30 reading). Every rule severity in `eslint.config.mjs` is unchanged; downgrading a rule to `warn` is not a close. (covers: DEPS-REACT-HOOKS-7.1-LINT)

### Carried TODOS entries — TODO

- [x] **TODO-01**: The founder confirms or changes each of the Phase 200 accepted risks (T-200-06, T-200-09, T-200-10, T-200-13) and orchestrator-default decisions (D-01..D-15, D-R1), starting with D-06 (the API keys tab for every role). Each answer is recorded with its date, and any change is booked or made. (covers: 200-FOUNDER-SIGNOFF-ACCEPTED-RISKS-AND-DEFAULTS)
- [x] **TODO-02**: When a sync run's re-read bound RPC is down and its seed-hold mark is then lost, the next run does not seed past the unread span on a set column with no stored fill. That covers both a failed mark write and a run that wrote its mark and ended `failed_final`. The two strict arms marked `RESIDUAL_DOUBLE_FAULT` in `analytics-service/tests/test_seedhold_bound.py` (`[okx-set-C]`, `[bybit-set-C]`) turn GREEN with the marker removed. A new `failed_final`-with-mark arm is added. Each is shown RED first. Holding the daily writers while a mark is outstanding changes daily-P&L freshness, so the mechanism is a **(founder ruling at plan time)**. (covers: 257-SEEDHOLD-DOUBLE-FAULT)
- [x] **TODO-03**: The OKX fills read's `begin` floor is set from a measurement. A read-only probe on an OKX account with fills in the 88-to-93-day band compares a `begin` at now minus 94 days, a `begin` at the floor, and no `begin`, and records how OKX answers. The clamp branch logs at WARNING. The `okx_fills_reach_clamped` flag survives the chained `derive_broker_dailies` prestamp, carried or cleared like the Binance sync flags. A test is pinned to the probed edge, and a log assertion covers the clamp. Running the probe on a founder account is a **(founder ruling at plan time)**. (covers: 255-OKX-BEGIN-REACH-PROBE)

### Leftovers — LEFT

- [x] **LEFT-01**: No test reads `TODOS.md` to keep `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` alive. Today the "every entry names … a booked destination" arm in `src/__tests__/lint-migration-data-dependence.test.ts` asserts that each ledger line's bracketed destination id appears in `TODOS.md`. That arm is replaced by a pin on the invariant itself, per V-4: the ledger shrinks only, and every entry names an existing migration and a declared rule. The ledger header and `scripts/lint-migration-data-dependence-baseline.txt` stop needing the `TODOS.md` entry. Whether the entry itself is then deleted, or stays as open repair work for the 83 guards, is a **(founder ruling at plan time)**; repairing the guards is not in this requirement. (covers: the `TODOS.md` dependency of 164.9-DATA-DEPENDENT-GUARD-CENSUS)
- [x] **LEFT-02**: `DEF-141.1-02-B` is no longer carried as stale. The `RETRY_AUDIT_NO_FLOW_TYPES.teaser` prose in `src/lib/seam-retry-registry.ts` names only the writes the path makes: the NEW `strategy_verifications` row and the `public_token` UPDATE onto that row, and no lead row (the lead is a PostHog event). Its `deferred_items` row in `.planning/STATE.md` (about line 370 on 2026-12-07) is removed in the same change. Deleting the prose with a retired teaser path also closes it, if that path is gone at plan time. (covers: `DEF-141.1-02-B`, `milestones/v1.16-phases/141.1-*/deferred-items.md`) ⛔ CORRECTED 2026-12-07 (Phase 281 review WR-06/WR-08): "(the lead is a PostHog event)" is false at HEAD — no lead event of any kind is emitted on the teaser path, so the shipped prose says the path writes no lead row and emits no lead event; the parenthetical is kept as lineage. **(verify at plan time: on 2026-12-07 the STATE row sat at line 370, not 375, and the overstating sentence was still present at `seam-retry-registry.ts:252`, so the defect is not fixed)**
- [x] **LEFT-03**: A push to `main` no longer turns CI red on the `sql-gate-lint` step "Baseline content-drift gate - committed baseline.sql agrees with the migration chain" in the window between a migration's merge and its baseline re-dump. All 6 failed runs among main's last 60 CI runs (2026-11-28 to 2026-12-06) failed that step, and `frontend` failed with it. Each of the six is first attributed to a cause, because no per-run cause has been traced yet. The window is then closed at its root, for example by ordering or by a named, scoped verdict that still goes red on real drift. Widening `CONTENT_DRIFT_ALLOWLIST`, or turning a real drift green, is not a close. **(verify at plan time: no TODOS entry exists for this item; the reading above was taken with `gh run list`/`gh run view` on 2026-12-07)**

### OKX and MT5 robustness — VROB

- [x] **VROB-01**: An OKX strategy whose history needs more than `MAX_FILLS_QUARTERS = 4` archive quarters completes automatically. Successive chained reads walk older quarters, and a chain-plus-job arm shows a five-quarter history completing across two reads. Keeping the manual `fills_apply` path instead is a **(founder ruling at plan time)**, and if chosen it is recorded with the reason. (covers: 259-ARCHIVE-QUARTER-CAP)
- [x] **VROB-02**: An OKX archive fills read that runs out of retries on `link_expired` starts the chain's cooldown, so the next sync does not re-chain a fresh read that spends archive applies again. `link_expired` leaves `_UNANSWERED_STOP_CLASSES`, and `test_cooldown_unanswered_classes_bind_the_job_sets` is updated to match. A chain arm in which an exhausted `link_expired` job holds the cooldown is shown RED on the current set. A short cooldown for other unanswered failures is optional. (covers: 259-LINK-EXPIRED-NO-COOLDOWN)
- [x] **VROB-03**: A BTC benchmark gap across a missing stored day is never stamped as one day's return in the metrics. Consumers build the cumulative overlay from closes or levels, and the inner-joined metrics from exactly-one-day returns, with a test for each across a missing day. `pricesToDailyReturns` in `src/lib/factsheet/benchmark-source.ts` (used by `src/lib/factsheet/align.ts`) is the named bridge. (covers: 169.2-BTC-GAP-RETURN-STAMP) **(verify at plan time: the entry's destination was Phase 169.4 ALLOCTRUTH, and `btc-closes` test helpers now exist, so the overlay half may already be done; `pricesToDailyReturns` still bridges at HEAD)**
- [x] **VROB-04**: A process whose MT5 terminal was moved by another process does not still treat a key as settled and skip the history wait (`mt5_history_wait_due`). The kept lease row (`holder`, `site`) is used to invalidate the per-process registries (`_MT5_TERMINAL_HOLDERS`, `_MT5_TERMINAL_HISTORY_SETTLED`, relaunch debt, scrub owed) after a cross-process handover. A two-process test shows the wait is taken after a handover. ⛔ CORRECTED 2026-12-10 (founder ruling "Two only (Recommended)"): only `_MT5_TERMINAL_HOLDERS` and `_MT5_TERMINAL_HISTORY_SETTLED` are invalidated; relaunch debt and scrub owed are kept, and a test pins that both survive a handover. (covers: 230-MT5-REGISTRY-CROSS-PROCESS-STALE)
- [ ] **VROB-05**: `ARCHIVE_BALCHG_IS_CCY_AMOUNT = True` (Phase 264, `analytics-service/services/okx_transfer_flows.py`) is measured against a live OKX bills-archive transfer bill. That means a funding-to-trading transfer inside the 93-day bills reach, read through a read-only path. The verdict is recorded with its date. If the assumption is false, the transfer amounts are corrected at their root with a test that fails first. A recorded "no transfer in reach yet" reading keeps the requirement open; it does not close it. (covers: v1.23 audit tech debt, Phase 264; no TODOS entry)
- [x] **VROB-06**: The -23.9% move in the USD headline on the two switched OKX keys (keys A and B) over 2026-12-01..12-04 is measured and attributed. Each day's move is traced to a real market or account cause, or to a named defect that is fixed at its root with a test that fails first. The verdict is recorded. (covers: the "BTC-unit stretch 12-01..12-04 on the switched OKX keys" side finding in Phase 264's CONTEXT and VERIFICATION; no TODOS entry) **(verify at plan time: the -23.9% figure was not found in any tracked file on 2026-12-07; Phase 264 records only the stretch, as out of scope)** ⛔ **RESOLVED 2026-12-09 (Phase 270):** the figure is the USD headline of keys A and B (-23.93% and -23.83%), not BTC units (the BTC segment moved -0.02%), so the wording above now says "USD headline"; it said "BTC units" until this date. Verdict: market, no defect.

### Ops and alerting — OPSA

- [x] **OPSA-01**: The prod-prober's delivered cadence matches what it declares, or what it declares is changed to match what it delivers. `prod-prober.yml` declares `cron: "0 * * * *"` (hourly), but GitHub delivered between 1 and 3 scheduled runs a day from 2026-11-30 to 2026-12-07. The delivered cadence is measured over a stated window and compared with the declared one. Moving the schedule off GitHub's best-effort cron, or re-declaring the cadence and its alert threshold to match, is a **(founder ruling at plan time)**. A gap above the chosen threshold is detected and alerted. (covers: no open TODOS id; earlier history in Phase 164.1.1 PROBERCADENCE) **(verify at plan time: no open TODOS entry; the delivered count above comes from `gh run list` on 2026-12-07)**
- [x] **OPSA-02**: No `scripts/prod-prober/arms/cron-obs.mjs` defect line copies remote text into a public issue. Today `cron-non-2xx` appends `Body (first 200 chars): …` and `cron-transport-error` appends `error_msg: …`. Both are replaced by tags, days and counts, as the Phase 246 body defects already are. A test fails if a remote body or error string reaches an issue line. (covers: `246-SECURITY.md` observation 1, "Pre-existing public-issue leak class"; no TODOS entry)
- [x] **OPSA-03**: A merge whose only migration is DML leaves `Supabase Migrate` green on `main`. When `baseline.sql` is byte-equal and only the carried-migrations marker moves, `composeAndPush` in `scripts/baseline-redump.mjs` composes a marker-only commit, or ends green with a named no-op verdict that says which. A `composeAndPush` arm with an unchanged `baseline.sql` proves it. (covers: 259-REDUMP-DATA-ONLY-RED)
- [x] **OPSA-04**: A re-dump push that lands on `main` while `git push` exits non-zero is reported as pushed. Before its moved/unmoved check, `composeAndPush` treats a fetched tip equal to the run's own HEAD as pushed. A self-test arm whose push seam runs the real push and then returns status 1 is shown RED on the current code, and `EXPECTED_ASSERTIONS` grows by one. (covers: 258-PUSH-LANDED-MISREPORT)
- [x] **OPSA-05**: A match-engine run that answers `partial` with `failed > 0` is no longer counted healthy by the prober's `cron-obs` arm. It raises a named defect, or a named warning signal outside the cron. This reverses the accepted limit recorded under decision MATCH-ARM in Phase 246 (in the arm header and `MATCH_BODY_HEALTHY`). The threshold, whether any failed allocator or a share of them, is a **(founder ruling at plan time)**. A fixture with `partial` and `failed > 0` is shown RED on today's arm. (covers: the MATCH-ARM accepted limit, Phase 246; no TODOS entry)
- [x] **OPSA-06**: A credential carried in a `/process-key` request body cannot survive the transport-catch scrub into a seam-level console line in `src/lib/process-key-client.ts`. Either the derived secret set includes body values of known credential-shaped keys, or the seam asserts that no credential-shaped key appears in the body. A test with an upstream error echoing a body credential fails first. (covers: "`process-key-client.ts` transport catch: a TRAP-1-shaped error could inline BODY credentials into a seam-level CONSOLE line")

### Missing venue data — VDATA

- [x] **VDATA-01**: Binance futures realized P&L and funding reach the derive, and Binance marks read real mark prices. Every implicit ccxt call uses a method the pinned ccxt actually has: today `fapiPrivate_get_income` (in `services/exchange.py` and `services/funding_fetch.py`) and `fapiPublic_get_premiumindex` do not exist. The mocks carry the real names, and a contract test fails on a method the pinned ccxt lacks. The six success criteria and the census of mixed-case implicit calls in the Phase 187 spec the entry names are met. This is data integrity: it changes published Binance numbers. (covers: 187-BINANCEINCOME-NEXT-MILESTONE)
- [x] **VDATA-02**: A Deribit key whose option-book replay raises `LedgerValuationError` (key C) gets replayed option values, or refuses by name, instead of the smoothed values and cash-basis days above +50% on the book's curve. The work follows the Phase 189 spec the entry names, including its three row shapes, and a read-only worker count comes first. Each worker run needs the founder's approval. (covers: 189-OPTIONREPLAY-NEXT-MILESTONE) ⛔ **CORRECTED 2026-12-14 (Phase 275, founder ruling D-01):** met by Phase 252 plan 08. Key C's replay no longer refuses; its derive builds the smoothed basis on PROD. The worker count was dropped and no worker run was taken. Key C's three per-key days above +50% on the smoothed basis are accepted as named (D-02). The text above is kept as lineage.
- [ ] **VDATA-03**: An MT5 broker server is learned on its first successful validation, instead of being hand-listed in `MT5_KNOWN_SERVERS`. The work builds on branch `feat/164.6.6.3.6-mt5serverlearn` (CONTEXT, RESEARCH, plan 01 and gate protocol S0-S9). The criterion-1 gate, a founder-run headless-resolution measurement on the founder's MT5 accounts, passes first. (covers: 164.6.6.3.6-MT5SERVERLEARN-NEXT-MILESTONE)

### Product and upkeep — UPKP

- [x] **UPKP-01**: On the allocator workspace, the sidebar and mobile-nav "Add a Strategy" entry does what the founder rules it should: open the allocator's add-allocation flow, become a manager-only entry, or be hidden **(founder ruling at plan time)**. It no longer opens the manager `WizardClient` for an allocator by default. `e2e/wizard-resume.spec.ts` is updated so it still reaches the wizard. (covers: 198-FD3-SIDEBAR-ADD-A-STRATEGY)
- [x] **UPKP-02**: The Trades & positions panel and the Exposure & benchmark greeks panel, dropped with `/strategy/[id]/v2`, live inside the factsheet's Advanced disclosure under the document layout. Each has a say-why line for an absent series and sits behind the same figure gates as the rest of the page. Tests include the record-gate and unit arms. The 13 chart-token exports and three minimum-history constants left behind for them (`196-ORPHANS-01`) are used or removed. (covers: 196-V2-PANELS-REVIVAL-01)
- [x] **UPKP-03**: `@upstash/ratelimit` is unpinned from 2.0.8, or the pin is kept with a measured reason. Whether PROD's Upstash accepts the `allow-key-locking` script flag is read against the real service. Then either the `frontend-seam-redis` lane moves to a Redis that accepts it and the new version ships with the `.github/dependabot.yml` ignore removed in the same PR, or the hold stays with the measured reason. Shipping 2.2.0 because the lane was skipped or relaxed is not a close. (covers: UPSTASH-RATELIMIT-KEY-LOCKING-01) ⭐ **2026-12-07 (Phase 285 plan time, orchestrator reading; recorded in 285-CONTEXT.md):** read on 2026-12-07: a real Upstash instance accepted the flag (`{"result":1}` for the flagged and the control EVAL). It is the local env's instance; that it is PROD's exact instance is not independently confirmed. `@upstash/ratelimit` 2.2.4 sends the shebang only to `.upstash.io` / `.kv.vercel-storage.com` hosts, so the unchanged `frontend-seam-redis` lane never sends the flag, and real Redis refuses it, so no lane Redis can "accept" it. The close taken: ship 2.2.4 (with `@upstash/redis` ^1.41.1), remove the dependabot ignore in the same PR, pin the host-gated wire form in a new fetch-stubbed test, and record the lane's green as not exercising the flag. The lane is neither skipped nor relaxed.
- [x] **UPKP-04**: `public/.well-known/security.txt` carries an `Expires` less than a year ahead of the edit (today `2027-04-10T00:00:00.000Z`; renew by 2027-03-10). The same edit re-measures `Contact:`, `Canonical`, `Policy` and `Acknowledgments` against the live file. Because the entry is re-booked for the next renewal, this requirement closes the current instance only. (covers: SECURITY-TXT-EXPIRES-01)

### v1.23 audit debt — AUDT

- [x] **AUDT-01**: The docstring of `_okx_archive_floor_day` in `analytics-service/services/job_worker.py` names every reader. It sets the OKX write floor, the coin floor, the covered-from check and the archive job seam, as well as `okx_zero_lead`, so it no longer says "Only `okx_zero_lead` reads it". No behaviour changes. (covers: v1.23 milestone audit tech debt, integration-check WARNING; no TODOS entry)

## Future Requirements

Acknowledged, not in the v1.24 roadmap. Carried from v1.23's list, with the parts v1.24 now owns marked.

- **MTWEDGE-01** *(event-gated: waits on a real -10005 wedge, so it cannot be scheduled)*: When the next real MT5 -10005 account-switch wedge occurs, its captured snapshot names the mechanism before the auto-recycle erases the evidence. The recycle is never disabled to keep evidence. (covers: MT5-SWITCH-WEDGE-CAUSE-01)
- **LATENT-01** *(BINANCEREADY; trigger: the first Binance key is onboarded)*: A Binance futures account's collateral reaches the derive and holdings. Realized P&L, funding and marks read through methods the pinned ccxt has. The cron and the fetcher share one spelling of the income-fallback flag. (covers: 167.2.1.1-BINANCE-FUTURES-WALLET-UNREAD, 187-BINANCEINCOME-NEXT-MILESTONE, 167.1.2.2.2-INCOME-FALLBACK-PRODUCER-PIN) ⭐ **2026-12-07:** the 187 half (realized P&L, funding and marks through real ccxt methods) moved into v1.24 as VDATA-01. The wallet-collateral and income-fallback-flag halves stay here.
- **LATENT-02** *(SHAREDDEADKEYS; trigger: a curve carries `shared_account_no_working_key`, or an sFOX key is onboarded)*: A shared account whose keys all fail follows the rule that a dead key affects only itself, not the older D-18 path. (covers: 186-SHARED-ACCOUNT-NO-WORKING-KEY)
- **Per-server clock** (parked MT5SERVERLEARN, carried from v1.18): only if the three MT5 accounts turn out to sit on servers with different DST rules. VDATA-03 learns the server name only; it does not add a per-server clock.
- **Timeout findings #8 and #10** (TODOS, 153.5, carried from v1.18): tune from percentile data across several nightlies.

## Out of Scope

| Item | Reason |
|------|--------|
| FOUNDER OPS: `RESEND_API_KEY` in Vercel production (with `164.6.8-OPS-ALERT-EMAIL-UNCONFIGURED`), the Deribit/Zavara mandate reconciliation, and the sFOX/Nautilus manager-data go-live | V-1, founder 2026-12-06: excluded by name. `[200-FOUNDER-SIGNOFF-ACCEPTED-RISKS-AND-DEFAULTS]` sits under the same `TODOS.md` heading but is in scope (TODO-01) |
| Every `[263-COMPOSITE-*]` entry (`[263-COMPOSITE-SPARSE-FIRST-MARK]`, `[263-COMPOSITE-HEADLINE-PREREACH-ROWS]`) | V-1, founder 2026-12-06: "keep them in todos but don't include in next milestone" |
| A public "verified" badge or advertising MT5 | MT5 is not advertised until Phase 155.2 passes (carried from v1.18) |
| Using our own gateway read as an MT5 oracle; spreading open P&L back over pre-mark history; widening the 1%; hardcoding a server offset | Carried from v1.18 and binding on 155.2 (D-A, D-B, MT5-06) |
| Repairing the 83 data-dependent guards in applied migrations | Not in the 2026-12-06 scope. LEFT-01 changes only how the ledger's test names its destination |
| `DEF-142.2-15` (e) and (f) | The scope names (a)-(c) only |
| The other `196-*` entries (`196-STYLE-DRIFT-CENSUS-BLIND-01`, `196-HINT-COPY-PARITY-01`, `196-FACTSHEET-DETAIL-CALLS-01`, `196-BENCHMARK-ROW-FULL-LAYOUT-01`, `196-PDF-ROUTE-RETRY-CLASSES-01`) | The scope names "196 factsheet leftovers (V2 panels)"; read as `196-V2-PANELS-REVIVAL-01` only. `196-ORPHANS-01` is touched only where UPKP-02 uses or removes the tokens |
| LOW and INFO review survivors | V-4 (a): they live in each phase's `REVIEW.md`, never in `TODOS.md` |
| `TODOS.md` entries marked ACCEPTED | Not open; they stay as accepted limits unless the founder reopens one |
| Every other `TODOS.md` entry not named in the 2026-12-06 scope | Not in scope; it stays in `TODOS.md` |
| Rewriting git history to remove committed credentials | Cannot reach clones or caches; declined under SEC-02 (2026-08-26) |

## Traceability

The roadmapper fills the `TBD` Phase cells. Status cells stay a bare `Pending`, because `phase complete` flips only an exact `Pending`, `In Progress` or `Gaps Found`.

| Requirement | Phase | Status |
|-------------|-------|--------|
| PROOF-01 | Every v1.24 phase by V-2 (closed at the milestone audit; closed for v1.22 and v1.23 at their audits) | Pending |
| MT5-07 | Phase 155.2 (v1.24) | Pending |
| MT5-08 | Phase 155.2 (v1.24) | Pending |
| MT5-09 | Phase 155.2 (v1.24) | Pending |
| MT5-10 | Phase 155.2 (v1.24) | Pending |
| MT5-15 | Phase 155.2 (v1.24) | Pending |
| MT5-GOAL-01 | Phase 155.2 (v1.24) | Pending |
| FCONF-01 | Phase 157 (v1.24) | Pending |
| FCONF-02 | Phase 157 (v1.24) | Pending |
| FCONF-03 | Phase 157 (v1.24) | Pending |
| FCONF-04 | Phase 157 (v1.24) | Pending |
| CONN-02 | Phase 228 (v1.24) | Pending |
| CONN-04 | Phase 228 (v1.24) | Pending |
| DEBT-01 | Phase 268 (v1.24) | Complete |
| DEBT-02 | Phase 267 (v1.24) | Complete |
| DEBT-03 | Phase 270 (v1.24) | Complete |
| DEBT-04 | Phase 277 (v1.24) | Complete |
| DEBT-05 | Phase 267 (v1.24) | Complete |
| DEBT-06 | Phase 267 (v1.24) | Complete |
| DEBT-07 | Phase 267 (v1.24) | Complete |
| DEBT-08 | Phase 268 (v1.24) | Complete |
| DEBT-09 | Phase 268 (v1.24) | Complete |
| DEBT-10 | Phase 269 (v1.24) | Complete |
| DEBT-11 | Phase 278 (v1.24) | Complete |
| DEBT-12 | Phase 269 (v1.24) | Complete |
| DEBT-13 | Phase 268 (v1.24) | Complete |
| COPY-01 | Phase 282 (v1.24) | Complete |
| COPY-02 | Phase 282 (v1.24) | Complete |
| COPY-03 | Phase 282 (v1.24) | Complete |
| COPY-04 | Phase 282 (v1.24) | Complete |
| COPY-05 | Phase 282 (v1.24) | Complete |
| LINT-01 | Phase 285 (v1.24) | Complete |
| TODO-01 | Phase 284 (v1.24) | Complete |
| TODO-02 | Phase 273 (v1.24) | Complete |
| TODO-03 | Phase 272 (v1.24) | Complete |
| LEFT-01 | Phase 278 (v1.24) | Complete |
| LEFT-02 | Phase 281 (v1.24) | Complete |
| LEFT-03 | Phase 279 (v1.24) | Complete |
| VROB-01 | Phase 272 (v1.24) | Complete |
| VROB-02 | Phase 272 (v1.24) | Complete |
| VROB-03 | Phase 283 (v1.24) | Complete |
| VROB-04 | Phase 273 (v1.24) | Complete |
| VROB-05 | Phase 271 (v1.24) | Pending |
| VROB-06 | Phase 270 (v1.24) | Complete |
| OPSA-01 | Phase 280 (v1.24) | Complete |
| OPSA-02 | Phase 280 (v1.24) | Complete |
| OPSA-03 | Phase 279 (v1.24) | Complete |
| OPSA-04 | Phase 279 (v1.24) | Complete |
| OPSA-05 | Phase 280 (v1.24) | Complete |
| OPSA-06 | Phase 281 (v1.24) | Complete |
| VDATA-01 | Phase 274 (v1.24) | Complete |
| VDATA-02 | Phase 275 (v1.24) | Complete |
| VDATA-03 | Phase 276 (v1.24) | Pending |
| UPKP-01 | Phase 282 (v1.24) | Complete |
| UPKP-02 | Phase 283 (v1.24) | Complete |
| UPKP-03 | Phase 285 (v1.24) | Complete |
| UPKP-04 | Phase 285 (v1.24) | Complete |
| AUDT-01 | Phase 272 (v1.24) | Complete |

**Coverage:**
- v1.24 requirements: 58 in all = 1 milestone-wide (PROOF-01) + 12 carried from v1.23 + 45 new.
- Carried from v1.23: 12, mapped to 3 phases: 155.2 (MT5 6), 157 (FCONF 4), 228 (CONN 2).
- New: 45 = DEBT 13, COPY 5, LINT 1, TODO 3, LEFT 3, VROB 6, OPSA 6, VDATA 3, UPKP 4, AUDT 1.
- New, mapped 2026-12-07: 45, to 19 phases (267–285): 267 PROVENANCE (4), 268 ALLOCBOOK (4), 269 RECOMPUTE (2), 270 SWITCHEDKEYS (2), 271 BALCHG (1), 272 OKXARCHIVE (4), 273 SYNCFAULTS (2), 274 BINANCEINCOME (1), 275 OPTIONREPLAY (1), 276 MT5SERVERLEARN (1), 277 PAGINATE (1), 278 MIGRATIONLINT (2), 279 REDUMP (3), 280 PROBER (3), 281 SEAMS (2), 282 ALLOCSURFACES (6), 283 FACTSHEETPANELS (2), 284 SIGNOFF (1), 285 UPKEEP (3).
- Mapped to phases: 57 of 57 phase-mappable (PROOF-01 is milestone-wide), across 22 phases. Unmapped: 0 ✓.
- Scope coverage: every item of the founder-approved scope of 2026-12-06 maps to at least one requirement above, or to the Out of Scope exclusions the founder named. Six requirements carry a "(verify at plan time: …)" mark: DEBT-10, LEFT-02, LEFT-03, VROB-03, VROB-06 and OPSA-01. Seven cite a source other than a `TODOS.md` entry: LEFT-03, VROB-05, VROB-06, OPSA-01, OPSA-02, OPSA-05 and AUDT-01.

---
*Requirements defined: 2026-12-07*
*Last updated: 2026-12-07 at the start of milestone v1.24 TIGHTEN (v1.23 archived to `milestones/v1.23-REQUIREMENTS.md`)*
