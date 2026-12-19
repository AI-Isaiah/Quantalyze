# Project Retrospective

*A living document updated after each milestone. Lessons feed forward into future planning.*

## Milestone: v1.5 — Scenario Coverage-Window Blend

**Shipped:** 2026-07-03
**Phases:** 7 (55–61) | **Plans:** 16 | **Timeline:** 2026-07-01 → 2026-07-03

### What Was Built
- Coverage-window membership replaced the frozen blend convention (member iff enabled AND span ⊇ window; member-only divisor; renormalized weights) — pinned to an independent numpy re-derivation to fp precision before any UI work.
- Window control (intersection default, dual presets, auto-drop/restore, guided empty-intersection fix) + full coverage legibility (honest header, three-state chips, mini-gantt, include-cost disclosure).
- Windows persisted across save/share/compare (non-destructive schema v2→v3), share threading the owner's window verbatim through the SECDEF RPC.
- P61-BUG-1/2 fixes: added strategies join per-key book blends (`mergeAddedIntoPerKeySet`); compare mirrors the composer's engine-set; book-only shares refuse honestly at mint.
- Adjacent: CI wall time 14.6m → 8.4m and merge gate ~7m → ~5.5m (#568/#569).

### What Worked
- **The safety ordering held up exactly as designed**: compute core → parity re-verify → UI → persistence → re-bake → canary. Each phase's gate (numpy pin, parity guard, restored e2e net, live canary) caught real defects the previous layer could not.
- **The authed prod canary earned its phase slot**: it found two real prod bugs (inert drawer-adds, empty book-draft share/compare) that 7,400 green tests missed — because all add-tests ran gate=false and drove the OTHER adapter path.
- **Tests-first bug fixing with confirmed-red regression tests** plus a fresh-context adversarial review of the diff; the red team's FIX-FIRST finding (empty-state card contradicting a live blend) was itself a consequence of the fix and would have shipped otherwise.
- **Honest re-scoping of Phase 60**: proving the golden bake was a no-op (with evidence) instead of performing a ritual re-bake — and the restored e2e net immediately caught 3 latent bugs.

### What Was Inefficient
- The two adapter paths (holdings-snapshot vs per-key) disagreeing by construction generated the whole P61-BUG family; the divergence was known since Phase 37 but not priced as a risk. One engine-set selector should have been forced then.
- Phase 58/59 `human_needed` verification frontmatter was never flipped after P61 closed the items — surfaced only at milestone close as phantom "open artifacts."
- `.vitest-reports` hidden-dir upload failure cost a full CI round (#568 round 1) — upload-artifact v4.4+ hidden-file exclusion.

### Patterns Established
- **A view-derived default that isn't persisted diverges cross-surface** (RT-1 class): persist it, or derive it via ONE shared helper chain at every surface. Now locked for windows; generalizes.
- **Merge-point normalization**: when two unit systems must blend (raw USD per-key vs fractional added), normalize at exactly one merge point and prove the pre-existing path byte-identical (scale-invariance argument + reference-equality fast path).
- **Call-site wiring tests** (T_CP8 class): a tested helper + an untested call site is an untested feature. Pin the threading, not just the function.
- **Canary-found bugs get: root-cause file:line chain → confirmed-red regression tests → fix → red team → prod re-verify** — the full loop inside the same milestone.

### Key Lessons
1. Test-suite coverage follows the adapter paths you drive: 153 composer tests were green while the production path (gate=true) had zero add-coverage. Enumerate the path matrix, not the feature list.
2. "Fails honest" (em-dash shells, 0-overlapping-days columns) is better than inventing numbers but still reads as broken to a user — refuse early with the reason (the 409 mint gate) beats degrading late.
3. Flip verification/UAT ledger statuses the moment the closing evidence lands, not at milestone close.

### Cost Observations
- Model mix: predominantly opus (main loop + review/red-team subagents per /effort max policy); sonnet for the integration checker.
- Notable: the CI-speed work (#568/#569) paid for itself within the same milestone — 4 PR rounds after it landed each saved ~6 minutes wall.

---

## Milestone: v1.10 — Demo-Hero Portfolio Intelligence + Options MTM + Backbone Unification

**Shipped:** 2026-07-15
**Phases:** 12 (98–108) | **Plans:** 43 | **Tag:** `v1.10` @ `32494ba2` (v0.43.0.0)

*(v1.6–v1.9.1 were not individually retrospected here — their per-phase detail is in `MILESTONES.md` + `milestones/`. This entry resumes the living retro at v1.10.)*

### What Was Built
- **Demo-hero dashboard (PI-01..07):** real Exposure/Net-Exposure/Allocation widgets over an owner-scoped secretless read layer, optimizer sleeve replacing the hardcoded 10% favorites, Notes storage, a shared `KpiPanel` fold, and a real-PG partial-UNIQUE cross-process recompute fence.
- **Options MTM toggle that moves the WHOLE factsheet (MTM-01..04):** the basis toggle swaps the daily return SERIES (not just seven scalars) so every chart follows, single-key + composite, with a per-basis coverage mask and honest degrade-with-reason gating; cash byte-identical (SC-4).
- **The dailies-canonical backbone (BB-01..03):** `services/basis_series.py::derive_basis_series` became the ONE shared route; composite + onboarding routed onto it; the ~910-LOC trades-based legacy analytics chain + all 4 dark re-entry points deleted; `USE_COMPUTE_JOBS_QUEUE` made mandatory (kill-switches gone).
- **Leverage + scenario-planner onto the backbone (LEV-BB, SCEN-BB):** leverage became an `r→L·r` dailies transform re-deriving the whole factsheet (β→L·β / α→L·α honest); the scenario-planner routes through the canonical rolling primitives; ~990 LOC of frontend re-scale + second-Sharpe disclosure deleted, each behind a permanent liveness-proven delete-gate.

### What Worked
- **The fresh-context Fable red team earned its slot on EVERY phase.** It caught real defects that both the opus code-review AND the opus verifier missed — on 107 (L=0 pin misfire showing a persisted Sharpe over a flat-0% chart; peer/allocator/signature panels bypassing the levered view = an "entire factsheet" overclaim) and 108 (a crypto-√365 mutation guard silently lost in the migration because every test call-site used the 252 default). Two independent opus passes are not a substitute for a differently-modelled adversary.
- **The delete-then-gate discipline generalized cleanly** from 107's leverage-disclosure kill to 108's scenario-blend kill: delete the bypass, then land a permanent comment-stripped source-scan gate (forbidden tokens built by string-concat so the gate never self-matches; retired-line fixture so a regex typo can't pass everything; neuter-confirmed live once).
- **Measure, don't vibe, on perf:** the 235ms derive-debounce decision came from a real `tsx` timing probe against the ≥100ms rule, not a guess.

### What Was Inefficient
- **A deleted UI string lingered in an `e2e/` spec and only CI caught it.** The 107 SC-3 grep-gate scans `src/` only, so `composite-factsheet-render.spec.ts` still waited on the deleted `MODELED · 2×` eyebrow → e2e-seeded went red post-merge-attempt. The delete-gate's scan scope must include `e2e/` (or a whole-repo grep for deleted UI tokens must run) before shipping any disclosure delete.
- **I twice mis-described a change to the user** (108: called the population-std shift "invisible" when it's hover-visible in tooltips ~0.2–0.8%). The red team / user re-confirmation corrected the record — but the claim should have been checked against the actual tooltip render before asserting it.
- **Verification bookkeeping drifted again** (phases 98/103/107/108 left `human_needed`), surfacing as phantom open artifacts at close — the same class as v1.5's Phase 58/59.

### Patterns Established
- **Dailies are canonical → derive everything.** The single source of truth is the daily return series through the one backbone; scalars are a derived cache. This killed the Phase-101 √252 divergence class and is now the governing principle for any new metric/chart.
- **A different model is a different lens.** opus-review + opus-verify + Fable-red-team is not redundancy — each catches a class the others structurally miss. Budget the Fable pass every phase, not just the risky ones.
- **Delete-gates must scan the whole surface, not just `src/`.** Deleted UI tokens can hide in `e2e/` specs, docs, and fixtures.

### Key Lessons
1. Two same-model review passes ≠ two lenses. The adversary must be a different model to catch the class your own model rationalizes past.
2. When you delete a user-facing string, grep the WHOLE repo (incl. `e2e/`) for it before shipping — `src/`-only gates leave e2e specs waiting on ghosts.
3. Verify a UI claim against the actual render before telling the user it's "invisible"/"no change" — hover/tooltip states count.
4. Flip verification ledger statuses when closing evidence lands, not at milestone close (still unlearned since v1.5).

### Cost Observations
- Model mix: opus for the main loop + execution + code-review + verifier + fixers (per `/effort max` policy); **Fable for the fresh-context red team every phase** (where a differently-modelled adversary pays off) and the planner; sonnet for cheap mapping.
- Notable: the Fable red-team pass is cheap relative to a shipped-then-reverted defect — it caught a would-have-shipped headline-fabrication and a lost mutation-guard across the two phases.

---

## Milestone: v1.12 — sFOX Verified Integration (FOUNDATION close)

**Shipped:** 2026-07-19 (flag-OFF)
**Phases:** 6 archived (118–123; 124 never opened) | **Plans:** ~18 | **Timeline:** 2026-07-18 → 2026-07-19

### What Was Built
- A live non-ccxt sFOX read adapter (`SfoxClient` + `SfoxAdapter`) that reconstructs daily equity from the balance-history series through the ONE `derive_basis_series` backbone and carries the `api_verified` provenance stamp — the trust tier a CSV submitter can't fabricate.
- Every key chokepoint accepts `sfox` (worker validate/encrypt + all 3 Vercel routes, empty-secret Q1 carve-out), read-only asserted STRUCTURALLY, honest `KEY_AUTH_FAILED` on failure; a constraint-widening migration admitting `'sfox'` across the ≥5 exchange CHECKs (prod-applied).
- Flag-gated add-key UI (OFF = byte-identical, tested) + `api_verified` badge + read-only setup guide.
- Worker-hardening groundwork: `asyncio.wait_for`-bounded derive crawls (the v1.11-rollback root cause) + a kind-filtered claim RPC (prod-applied) + E2 anchor/flip fixtures + a go-live/rollback runbook + Fly egress-proxy artifacts.
- **All shipped dormant** (`NEXT_PUBLIC_SFOX_ENABLED`/`SFOX_ENABLED` empty): zero prod impact, nothing reads live.

### What Worked
- **Flag-OFF Foundation shipping decoupled code-landing from founder ops.** The whole spine landed to prod green and dormant, so the go-live sequence (Fly deploy + IP-whitelist, FLIP cutover, live E2) can run on the founder's clock without a stalled branch rotting. Byte-identical-when-OFF was tested at every UI seam, so "dormant" is proven, not asserted.
- **P115 economic-oracle discipline carried forward cleanly** into the sFOX reconstruction + the E2 anchor fixtures (hand-derived economics, never the module's own formula as oracle).
- **Honest re-scope over fake completion.** The go-live gaps were enumerated + re-homed to v1.13 with a continuous seed, not stamped done — the close is a Foundation with a plan, not a milestone pretending to be finished.

### What Was Inefficient
- **The GSD ledger diverges from this repo's reality** — `.planning/*` is gitignored (`commit_docs:false`), the milestone shipped flag-OFF with 4 phases re-homed, and the code shipped via a normal PR — so the stock `/gsd-complete-milestone` workflow's git-heavy steps (safety commits, `git rm REQUIREMENTS.md`, branch merges) were all no-ops and had to be recognized and skipped. The close is real, but the workflow assumes a clean "everything done, `.planning` in git" path this project doesn't run.
- **The close happened in two passes** (a prior-session "safe slice" — tag + ROADMAP reconcile + seed + archives — then this session's formal finish) because the first ran near context exhaustion. A single fresh-context pass would have been cleaner.
- **Recurring shared-test-DB fence flake resurfaced** (orphaned `running` compute_jobs from a workerless-project cron) and had to be hand-purged to green CI — the root-cause retention purge is itself re-homed to v1.13, so it will re-fire until built.

### Patterns Established
- **Foundation close (flag-OFF) as a first-class milestone outcome:** when a milestone is code-complete but its acceptance is founder-gated ops, close it as a Foundation with the go-live spine re-homed to a named next milestone + a seed — rather than blocking the ledger or faking completion. Frontmatter `close_type: foundation`, an audit doc with `verdict: shipped_flag_off_gaps_rehomed`, and an explicit re-home table.
- **Recognize when the close-workflow's git steps don't apply.** In a `commit_docs:false` / gitignored-`.planning` repo where code ships via PR, milestone close is a pure local-ledger operation — do the archives/entries/frontmatter, skip every `git rm`/safety-commit/branch step.

### Key Lessons
- A flag-OFF Foundation is the right shape when go-live is founder-ops-gated — but the re-home must be *explicit and enumerated* (table + seed + audit doc), or "closed as Foundation" silently becomes "closed with hidden gaps."
- Don't run a milestone close near context exhaustion; the format-heavy archive/audit/evolution steps want a fresh pass.

### Cost Observations
- Model mix: opus main loop + execution + code-review + verifier; Fable fresh-context red team every phase; sonnet cheap mapping (per `/effort max` policy).
- Notable: the two-pass close (safe-slice then formal-finish) cost an extra context reset that a single fresh pass would have avoided.

---

## Milestone: v1.20 — Backlog Burndown (Phases 158+)

**Shipped:** 2026-11-06 (v0.68.1.1 → v0.133.23.2, PRs #697–#1207)
**Phases:** 150 in the roadmap (142 delivered, 8 retired or absorbed) | **Plans:** 1078 | **Timeline:** 2026-08-20 → 2026-11-06, 475 commits on main

### What Was Built
- Ranking and public-trust correctness (RANK-01..09): failed or stale analytics leave published percentiles, anonymous embeds are explicit projections, the venue stamps the annualization, and the quantstats sign-flip is gone.
- Honest error and freshness surfaces (WIZERR, HONEST, SHARE): the wizard names real causes, badges follow the return series, and share links are revocable tokens.
- CI and test-database discipline (OPS, VAC): the evicting shared-TEST group became an advisory-lock mutex, then a private local-stack lane per job; SQL gates are mutation-tested, linted and drift-checked.
- Ledger-backed account correctness (LEDGER and Phases 176–191): marked-to-market NAV on every ingest, derive gaps, tiny-base days and the refusal-marker race.

### What Worked
- **Re-measuring a ledger claim at HEAD before acting on it.** Several booked remedies in TODOS were measured wrong at triage, and phases carried the corrections, not the bullets.
- **"Completion is historical, drift is a report" (2026-09-18).** Before it, the more carefully a phase was verified the more likely it was to go stale. After it, the milestone could close.
- **Reshaping our own ROADMAP/STATE files (2026-10-15)** made the gsd-tools handlers safe again instead of hand-editing around them, with hygiene rules guarding the shape.
- **Gates that must be seen RED before they count.** Neuter-then-restore caught spies that suppressed the failure they were meant to observe.

### What Was Inefficient
- **Scope grew from 8 planned phases to 150.** Most were decimal inserts from review findings and PROD readings. That was honest work, but the milestone stopped being a bounded burndown and ran 11 weeks.
- **CI ordering on shared TEST** took four rounds (mutex, key census, wait-only, private lanes) before it stopped costing sessions.
- **PROD readings that need a nightly** (186, 188, 190) stretched closes across days, and 188's SC-4 still ended NOT CONFIRMED, moved to the next milestone by founder decision.
- **Hand-orchestrating a milestone close** in a "lighter convention" was rejected by the founder. Run the full skill.

### Patterns Established
- CHANGELOG plus VERSION in every ship, with the version digit set by meaning, and records PRs for bookkeeping.
- Green means checks bound to the head SHA with the expected count. Never write the skip trailer, not even to deny it.
- Every deviation goes in both the phase CONTEXT and the ROADMAP.
- A PROD reading starts with the database marker query, run alone.

### Key Lessons
- A residual that can't be explained needs a control capture (a nightly with no deploy in between) planned up front, not after the fix ships.
- A backlog-burndown milestone needs a stopping rule for inserted phases, or it becomes the product roadmap.

### Cost Observations
- Model mix: the orchestrator and code review on the large model; executors, fixers, verifiers and security auditors on the mid model.
- Sessions: many; 69 distinct commit days.
- Notable: nightly-bound PROD readings, not agent time, set the pace of the late phases.

---

## Milestone: v1.21 — UX: trustworthy, navigable, lean

**Shipped:** 2026-11-13 (v0.133.24.0 → v0.133.39.0, PRs #1210–#1256)
**Phases:** 18 (192–206, with 194.1, 194.2 and 201.1 inserted) | **Plans:** 217 | **Timeline:** 2026-11-06 → 2026-11-13, 44 commits on main over 8 days

### What Was Built
- One true public story with the demo retired (192), and quiet factsheets that show only their own content and write nothing on a view (193).
- One figure verdict on every path: stored VaR/CVaR and 3M/6M on one rule in Python and TypeScript, and `figure-gate.ts` withholding annualised figures on a short total record, closed out by a census that fails on an ungated site (194, 194.1, 194.2, 205).
- Navigation without dead ends and less to wade through: role landing pages, one strategy page, Compare from discovery, three-tab My allocation, one key panel, and the leftover surfaces gone (195–200).
- Plain screening and one vocabulary (197, 201, 201.1), plus the 188 residual attributed (202, 203) and two hardening fixes (204, 206).

### What Worked
- **A persona review as the requirement source.** Five personas produced 32 concrete, testable requirements, and all 32 closed in one week.
- **Founder decisions taken early and written down** (D-05 "show, don't flag", D-11 retire the demo, D-15 total-record rule, D-09 real name everywhere). Each one removed a whole class of work or argument.
- **A census that goes RED on an ungated site** turned "every page" from a claim into a check, so 194.1 and 194.2 could close the residuals mechanically.
- **The control capture planned up front** for the 188 residual (202) settled in two captures what v1.20 could not: stored values do move across a deploy-free nightly, 1142 of 1214 attributed and 72 named unexplained.

### What Was Inefficient
- **Figure gating took four phases** (194, 194.1, 194.2, 205). The first plan named pages, not every reader of a figure, so the census found the rest afterwards.
- **UAT-driven polish phases** (201.1) followed 200/201. A UI-SPEC premise check (measured widths) before planning would have caught two false premises earlier.
- **The milestone close hit a tool refusal on archived history** (gsd-tools `audit-open` and seven older VERIFICATION statuses), which stopped the close for a founder decision.

### Patterns Established
- Withhold on the record, never flag a value: one shared verdict module and its Python mirror, with a census per surface.
- Retire rather than repair a surface that cannot be kept true (the demo), with a test that fails if a retired route or link returns.
- A founder decision that changes scope is recorded in the requirement itself (amended text kept as lineage), so traceability stays honest.

### Key Lessons
- Name every reader of a value in the first plan, not every page; a page list misses the share card, intros and the SQL rank.
- Archived history must stay readable by tools; a tool that refuses on it blocks every future close.

### Cost Observations
- Model mix: the orchestrator and code review on the large model; executors, fixers, verifiers and security auditors on the mid model.
- Sessions: many, with phases run in parallel by phase agents.
- Notable: a one-week milestone of 18 phases; UI and copy phases moved faster than v1.20's nightly-bound PROD readings.

---

## Milestone: v1.18 — MT5-VERIFY & founder confirmations

**Shipped:** 2026-11-23 (v0.133.39.2 → v0.133.61.2, PRs #1258–#1310)
**Phases:** 16 (155, 155.1, 207–220) | **Plans:** 93 | **Timeline:** started 2026-08-14, parked 2026-08-20, resumed 2026-11-13 → 2026-11-23, 46 commits on main over 11 days

### What Was Built
- An MT5 parity harness that accepts only external oracles, captures our side read-only from PROD and was shown to fail on three broken inputs before any real verdict (155).
- A live MT5 server-clock read inside every leased derive, kept write-once, with the rule chosen per broker server (155.1, 217).
- A TODOS-driven correctness tranche booked from the 2026-11-13 prune: working error-page retry, scrubbed error reports, truthful public cues, sync high-waters, key and draft flow, freshness readings, test reach, CSV status, wizard self-heal (207–216, 218).
- Account email display and change (219) and the extractor fix that let its baseline re-dump land (220).

### What Worked
- **Building the harness before the founder sat down.** 155 measured every agent-checkable item first and handed 155.2 a census and 18 named findings, so the one founder session could be short and scripted.
- **Proving the harness can fail before trusting it.** Three byte-backup RED proofs and a rehearsal flag that cannot read as final green kept the first real verdict honest.
- **Parallel phase agents on independent tranches.** 207–214 all completed on 2026-11-14 while the MT5 phases waited on the founder.
- **Moving founder-gated work out instead of holding the milestone.** The 2026-11-23 rulings let v1.18 close on what shipped, with the carried requirements and decisions recorded in one archived file.

### What Was Inefficient
- **The milestone's own goal did not close in it.** The goal named live parity, and it waited on broker statements, so 155.2 and 157 moved out and v1.18 closed on its harness and a tranche of unrelated fixes.
- **Scope changed three times on the close day** (157 out, 221–225 booked then moved, 155.2 out), each needing ROADMAP, STATE and REQUIREMENTS edits in a records PR.
- **Baseline re-dumps and census moves rode behind migrations** (219 needed 220 before main went green, plus two stale ratchet-row deletions).
- **`audit-open` still refuses on archived history,** so the pre-close check was done by hand again.

### Patterns Established
- Oracle provenance is a closed set in code, and our own gateway can never be an oracle.
- A founder ruling that moves scope is quoted verbatim where the scope lives, and moved requirements travel with their phase into the next milestone, carried in the archive until it starts.
- Raw money figures stay in an untracked capture directory; tracked records carry only ratios, ordinals and verdicts, behind a scanner.

### Key Lessons
- A milestone whose goal needs external documents (broker statements) should treat their arrival as a gate at roadmap time, not at the last phase.
- Booking a correctness tranche into a verification milestone gets work shipped, but it dilutes the milestone's story; name such tranches as their own milestone next time.

### Cost Observations
- Model mix: the orchestrator and code review on the large model; executors, fixers, verifiers and security auditors on the mid model.
- Sessions: many, with phases run in parallel by phase agents.
- Notable: 16 phases in 11 working days after the resume; the MT5 phases were bound by founder availability and trading days, not by agent throughput.

---

## Milestone: v1.22 — TRUTH: data you can trust

**Shipped:** 2026-12-01 (v0.133.61.4 → v0.133.131.x; roadmap PR #1312 through audit PR #1450 and the close)
**Phases:** 21 (222, 223, 225, 226, 227, 229, 231–241, 250–253) | **Plans:** 153 | **Timeline:** 2026-11-23 → 2026-12-01; from 2026-11-25 it shared `main` with v1.23 phases running in parallel

### What Was Built
- One account counts once across connect, Holdings, match scoring and the dashboard, with the MT5 login qualified by its broker server (225, 235).
- MT5 return chains that keep every day, and a soak that checks them with its own walk (226, 229, 234).
- Venue reads that are complete or refuse by name on Bybit, OKX, Deribit and Binance (223, 231, 232, 233, 250, 253).
- A failed-attempt ledger, a first-hop sweep and truthful sync stores, so no strategy is stranded silently (222, 227, 251).
- One figure convention, and surfaces that never claim a compute that did not happen (236–240).
- Options books withheld by name rather than published on the cash wallet (252), and the demo credentials removed (241).

### What Worked
- **Data integrity first, with PROOF-01 on every gate.** Every phase VERIFICATION cites RED-then-GREEN evidence, and the audit could close 67/67 requirements without a single unsatisfied row.
- **Moving founder-gated phases out early** (155.2 and 157 on 2026-11-25, 228 and 230 on 2026-11-27) let the milestone close on what was in reach.
- **A pre-audit three days before the close.** It found the one integration gap (INT-01). The gap was fixed in a v1.23 phase before the real audit, so the close carried no blocker.
- **Running v1.23 phases in parallel.** Security and CI work shipped while v1.22's last phase (252) finished its gap plans.

### What Was Inefficient
- **Phase 252 took twelve plans.** That included four gap rounds and a promotion path that, on PROD, never promotes. The founder's "keep withhold" decision came after the promotion was built.
- **Records drift accumulated between closes.** Three `status: partial` SUMMARY frontmatters, a stale `human_verification` list, and STATE prose naming a phase from the milestone's first day all had to be fixed at the close.
- **`audit-open` is noisy on archived history.** It listed 297 items. 86 of them are archived table rows that the CLI writer cannot acknowledge.
- **Two milestones on one `main`.** The close had to keep the v1.23 sections in ROADMAP and REQUIREMENTS instead of using the workflow's template reset.

### Patterns Established
- A milestone can be made current from an already-roadmapped plan at the previous close, without `/gsd-new-milestone`.
- Carried MEDIUMs with no owner get one cleanup phase at the close, not one entry each in the next milestone's planning.
- A SUMMARY frontmatter correction is committed together with a dated note in the phase VERIFICATION. A SUMMARY committed alone after its VERIFICATION would read as stale.

### Key Lessons
- Decide early whether a planned mechanism will run in production at all (252's promotion). Building the mechanism before that ruling cost gap rounds.
- Keep records current at each phase close, so the milestone close is a check and not a cleanup.

### Cost Observations
- Model mix: the orchestrator and code review on the large model; executors, fixers, verifiers and auditors on the mid model.
- Sessions: many, with up to five phase agents in parallel across two milestones.
- Notable: 21 phases in 9 days.

---

## Milestone: v1.23 — HARDEN: security, alerting, tooling

**Shipped:** 2026-12-07 (v0.133.132.2 → v0.133.140.x; current from the v1.22 close on 2026-12-01; its first phases had shipped beside v1.22 from 2026-11-25)
**Phases:** 24 closed (221, 224, 230, 242–249, 254–266); 155.2, 157 and 228 moved to v1.24 | **Timeline:** 2026-11-25 → 2026-12-07

### What Was Built
- **Secrets and database access fenced (242, 243, 244).** A scheduled full-history scan, exact-host cron keys, anon key allow-lists, caller-owned `api_keys` writes, and compile-time owner-read guards.
- **Alert paging with an episode lifecycle and loud failures; scrubbed and held Sentry captures (221, 245, 246, 247).**
- **CI census axes, executing live-DB lanes, direct baseline re-dumps and workflow size headroom; dead SQL retired (224, 248, 249, 258, 260).**
- **An OKX pipeline read whole and never overwritten from a shorter read (256, 259, 261, 262, 263, 264).** Unit switch, archive fills, the reach guard, the archive floor, and transfers as flows. Two guarded PROD repairs.
- **Stored days that survive failed or partial reads (254, 255, 257, 230, 266), and the six v1.22 MEDIUMs fixed (265).**

### What Worked
- **Routed findings became their own phases quickly** (254–266, all booked mid-milestone). Each was small enough to ship and verify in a day or two.
- **Guarded PROD repairs with a lane proof, an exact write plan and a durability read** (262, 263, 264). Every repair held through the next nightly.
- **Post-deploy measurement as a planned phase step** (264-07). A derive enqueued early through the product path gave the reading the same evening, and the nightly confirmed it.

### What Was Inefficient
- **The OKX chain took six phases.** Each fix surfaced the next edge: unit switch, archive fills, the reach guard, reach edges, the key base. The review rounds on 264 went to four.
- **A failed API service build went unnoticed until the post-ship read.** Railway's skip-on-red then held the redeploy. The derive kinds were safe only because they run on the backfill worker.
- **Records hygiene still bit:** a security record quoted path patterns literally and reddened a records PR.

### Patterns Established
- Founder-blocked phases move out at the close rather than holding the milestone open.
- When a planned measurement waits on a nightly, it can run early through the product's own enqueue path. A second reading on the real nightly confirms it.
- A milestone close can archive the closed phases by hand (`--no-archive-phases`) so that carried phases keep their directories.

### Key Lessons
- Check every Railway service's deploy after a merge, not just one. A worker that deployed does not mean the API did.
- Name patterns in prose, never literally, in tracked planning text.

### Cost Observations
- Model mix: the orchestrator and code review on the large model; executors, fixers, verifiers and auditors on the mid model.
- Notable: 24 phases in about 12 days, run up to five at a time.

---

## Milestone: v1.24 — TIGHTEN: carried debt, venue robustness, ops and upkeep

**Shipped:** 2026-12-19 (v0.133.140.3 → v0.133.161.x; roadmapped at the v1.23 close on 2026-12-07)
**Phases:** 18 closed (267–270, 272–275, 277–285, 285.1); 155.2, 157, 228, 271, 276 and 286 carried into v1.25 | **Plans:** 105 | **Timeline:** 2026-12-07 → 2026-12-19

### What Was Built
- **Stored analytics with true provenance that survive a failed recompute (267, 269).**
- **Allocator books composed from honest inputs, and switched OKX keys that finish their derive on time (268, 270).**
- **Venue reads that reach as far as they should and stop when the venue says stop (272, 273, 274, 275).**
- **No silent 1000-row truncation, with census gates on both code bases (277).**
- **Truthful CI, ops and alerting (278, 279, 280, 281), and honest product surfaces with the held upgrades shipped (282, 283, 284, 285, 285.1).**

### What Worked
- **One phase per topic, no phase depending on another.** 19 phases were roadmapped as independent PRs and ran in parallel; 17 of them closed inside the milestone.
- **Founder and event waits sat in their own phases** (271, 276, 284), so a wait held no agent work, and 284 closed in one sitting once the founder answered.
- **A finding routed mid-milestone became an inserted phase ahead of its dependant** (285.1 before 286), so the restored writers never filled columns anon could still read.

### What Was Inefficient
- **Six phases could not close in the milestone.** Four wait on the founder or on an outside event, and two (228, 286) shipped but wait on a live observation. The milestone closed with them carried rather than finished.
- **A deploy gap held a shipped phase.** 286 waited on the Railway plan after its merge, until the founder paid it on 2026-12-19.
- **The close tooling still needed hand work:** `--force` for an unstarted phase, a hand move of the closing phase directories, and 86 archived deferred rows the acknowledge writer cannot touch.

### Patterns Established
- A milestone can close with shipped-but-unobserved phases carried, as long as each carried phase keeps its directory, plans and verification unchanged and the carry is written into ROADMAP, MILESTONES, PROJECT and STATE together.
- An inserted security phase can sit between a UI phase and the writer that would feed it, so data never lands before its access control.

### Key Lessons
- Check the hosting plan, not just the deploy log, when a merge does not reach a service.
- A phase whose success criterion is a live reading should name the reading's earliest date in its plan, so a close knows whether to wait for it.

### Cost Observations
- Model mix: the orchestrator and code review on the large model; executors, fixers, verifiers and auditors on the mid model.
- Notable: 18 phases in about 12 days, run in parallel.

---

## Cross-Milestone Trends

### Process Evolution
- v1.2.2 → v1.5: every milestone now ends with a live authed prod canary; v1.5 is the first where the canary phase found (and the milestone fixed) real prod bugs — the pattern graduates from "verification" to "discovery."
- Frozen-engine discipline survived its first deliberate unfreeze: re-baseline as a reviewed act with independent re-derivation, then re-freeze. The mechanism (spine guards + zero-diff checks) works in both directions.
- v1.10: the per-phase **fresh-context Fable red team** graduated from optional to standard — it caught real defects the opus review + opus verifier missed on multiple phases, confirming that model diversity (not just pass count) is what closes the gap. The recurring miss is the reverse: verification-ledger bookkeeping drift keeps resurfacing at close (v1.5 → v1.10).
- v1.20: verification became a historical fact with drift as a separate report, and gates must be seen RED before they count. The recurring cost moved from review passes to nightly-bound PROD readings.
- v1.21: a persona review became the requirement source and closed 32/32 in a week; record-based withholding with a per-surface census replaced per-page fixes. The close exposed a tool refusal on archived history, recorded and drafted upstream.
- v1.18: an agent-built harness proved it could fail before the founder's single scripted session, and founder-gated work moved to the next milestone instead of holding the close. The milestone's own goal (live parity) carried over with its phase.
- v1.22: two milestones ran on one `main`: v1.23 phases shipped beside v1.22, and v1.23 became current at the v1.22 close without a new-milestone run. PROOF-01 on every phase let the audit close 67/67 with no unsatisfied row. The close now acknowledges archived open items through the CLI writer, but table-row deferred items stay outside its reach.
- v1.23: routed findings became small phases booked mid-milestone, guarded PROD repairs gained a planned durability read, and founder-blocked phases moved out at the close. A planned post-deploy measurement can run early through the product enqueue path.
- v1.24: a backlog milestone split into independent topic phases ran in parallel; waits on the founder or on events sat in their own phases. Six phases, four waiting and two shipped but unobserved, were carried into the next milestone unchanged.
