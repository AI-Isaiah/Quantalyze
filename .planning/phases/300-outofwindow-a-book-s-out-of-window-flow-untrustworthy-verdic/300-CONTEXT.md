# Phase 300: OUTOFWINDOW — a book's out_of_window_flow untrustworthy verdict is traced to its cause and fixed - Context

**Gathered:** 2026-12-20
**Status:** Ready for planning

<domain>
## Phase Boundary

The screen book id-17 reads `is_trustworthy` false and its Overview shows "rebuilding". The one `_BLOCKING_REASONS` member present is `out_of_window_flow` (287-BASELINE.md Part C, 287-FINDINGS.md). This phase names the flow, the key, the day and the rule; finds why that flow sits outside the key's return window; and fixes that cause at its source, so the verdict reflects the book's real history. A fix that only hides or downgrades the reason is not a fix (ROADMAP Phase 300 goal). If the flow really is outside measurable history, the reason stays and the Overview copy names what the founder can do (ROADMAP criterion 2).

Out of scope: the Bybit `uta_wallet_mismatch` mark refusal and the `stale_mark_carry` it causes (Phase 301 UTAMARK), and `window_truncated` (not a `_BLOCKING_REASONS` member).

</domain>

<decisions>
## Implementation Decisions

### Measured at discuss time (PROD, 2026-12-20, re-measure at plan time per criterion 1)
- Marker query first: the database comment names PRODUCTION. All reads below were through the Supabase MCP, one query per call.
- id-17's `equity_curve` row was recomposed at 2026-12-20T02:00:38Z and still reads `is_trustworthy` false with `degrade_reasons` `out_of_window_flow`, `stale_mark_carry`, `window_truncated`. The other five books are trustworthy.
- The book payload carries no per-key reasons, so the key was found from its inputs: each key's `csv_daily_returns` day range against the flow days in its `key_inputs:<key>` row (event `flows` and, where present, `composed_flows`).
- Seven of the eight keys (three Deribit, four MT5, all on `FULL_HISTORY_VENUES`) have exactly one pre-window flow day, the day before their first return day. That is the D-13 opening run, judged by the zero-start band and never counted as out of window. The MT5 BTC key has no `unpriced_days` and no `segment_terminals`, so it is not replayed in segments.
- **The one counted flow is on id-17-BYBIT-1** (Bybit, not a full-history venue; its row carries no writer basis, so it composes on the legacy roll). Its stored returns run 2026-01-26 to 2026-11-29 (288 days). Its event flows before that window are two deposits: 2026-01-25, in the $100k–$1M class, and 2026-01-22, in the $10k–$100k class. The 2026-01-25 deposit is the opening eve and is exempted by the Phase 254 rule (`opening_deposit_exempted`). The 2026-01-22 deposit is four days before the first return day, so it is counted.
- **The rule, by symbol:** `analytics-service/services/allocator_equity_derive.py::replay_key_equity`, the `out_of_window_flows` count (a flow day `< lo` or `> hi` and not in the stated `tiny_base_days`, minus the D-13 opening run on a full-history key, minus the 254 opening-eve deposit otherwise). It raises `DegradeReason.OUT_OF_WINDOW_FLOW`, a `_BLOCKING_REASONS` member, so `_is_trustworthy` is false.
- **Reproduced locally** (scratchpad, not tracked): `replay_key_equity` on the key's PROD-read day set, flows, `tiny_base_days`, dropped-day P&L and realized terminal returns `degrade_reasons` `{out_of_window_flow}` with flags `out_of_window_flows: 1`, `opening_deposit_exempted: 1`. Without the 2026-01-22 flow, or with it moved onto 2026-01-25, the key returns no degrade reason. The return VALUES were set to 0.0 for this check, since the count reads only the day set; the plan must re-run it on the real values.
- **The open question the research must answer:** why the writer's stored return series starts on 2026-01-26 when the account was funded on 2026-01-22. `nav_twr._union_flow_days` puts both deposit days into the NAV index and `broker_dailies.gap_fill_daily_returns` would fill the quiet days between them with 0.0, yet no row exists before 2026-01-26 and `dropped_day_pnl` names only the three tiny-base days. The strategy row for this key (strategy-mode derive, same series) carries `negative_nav_guard`, `dust_nav_guard`, `pnl_dominated_guard` and `tiny_base_guard`, and the stored returns hold extreme days (the first three are about +25 %, −38 % and −33 %; later days reach about −99 % and −83 %). That pattern says the reconstructed early NAV is far below the $100k–$1M class deposited in January. If so, `out_of_window_flow` is a symptom of the writer's reconstruction, and the positional rule is behaving as designed.

### Scope after research (phase agent, 2026-12-20; binds the planner over 300-RESEARCH.md's two-plan recommendation)
- The cause, re-checked by the phase agent on the research's scratchpad replay: the four days 2026-01-22..25 are `negative_nav_guard` days in the writer, because every nightly derive rolls the whole pre-mark realized era back from the live Bybit anchor, and that anchor counts stable coins only (Phase 231 VREAD-01, `exchange.fetch_bybit_stable_wallet_with_status`). From 2026-12-01 the account holds BTC in the $100k–$1M class and USDT fell to the $10k–$100k class (MCP read of `allocator_holdings`), so the stable-only anchor dropped by roughly that amount and the January levels went negative. The replay reproduces the stored pre-mark NaN days exactly (the 24 days through 2026-10-23) and the stored pre-mark returns within about 1e-3.
- **Phase 300 ships ONE source fix: the pre-mark freeze.** Once a Bybit key has stored NAV marks, the derive rolls the realized era (records, funding and flows dated on or before the first mark day S) from the first mark's own realized wallet (`nav_usd - open_pnl_usd` of that mark), never from the live wallet. That is what `nav_marks_apply` rule 3 already promises ("the base ... cannot move between derives"), and today's code breaks it. The fix is gated on `venue == "bybit"` in key mode and in strategy mode, and OKX, Binance, sFOX, Deribit and MT5 calls stay argument-identical (spy test). Measured on the replay: the first return day becomes 2026-01-23, the 2026-01-22 deposit becomes the opening eve (254 rule, unchanged), the 2026-10-26 seam row reads about −2.7 % instead of −82.8 %, `replay_key_equity` returns no degrade reason, and the first return day stays 2026-01-23 for any first-mark wallet from 0.7x to 1.0x of the stored one.
- **The anchor widening (stable-only → all-asset) is NOT in Phase 300.** It reverses the VREAD-01 scope, flips its pins, changes when `nav_marks.build_mark_read` refuses (Phase 301's subject), moves the strategy-mode and composite anchors, and is price-fragile on its own. It is routed to Phase 301 UTAMARK as a dependency with the research's evidence (300-RESEARCH.md Pattern 1, Pitfalls 2–5): after 301 fixes `uta_wallet_mismatch`, a stable-only anchor would refuse the mark as `wallet_basis_mismatch`, so 301 needs it. Reported to the orchestrator.
- Blast radius, measured by MCP: id-17-BYBIT-1 is the only Bybit key with stored NAV marks, and it backs one strategy. So the freeze rewrites the pre-mark rows and the seam row of that key and that strategy, and nothing else.
- **Criterion 3 evidence (phase agent, 2026-12-20, answers plan-check W3):** the six-book local replay is replaced by a by-construction proof plus the post-merge reading. MCP census of every `key_inputs` row: the other five books hold OKX, Deribit and MT5 keys, plus two Bybit keys, each disconnected and with no stored mark, so no key in those books can reach the Bybit-gated freeze (it needs venue Bybit, a live derive and stored marks). Inside id-17 only id-17-BYBIT-1 reaches it. So the other books' compose inputs are unchanged by construction; the venue spies (plan 02) prove the gate; and H-1/H-2 (before/after MCP reading of all six `equity_curve` rows after the next nightly derive and compose) are the post-merge reading. Plan 03 records this census, not a `books/` replay.
- Recorded, not fixed (research Pitfall 7): a ccxt key whose pre-history base is a small positive amount reads a measured day-0 return in the hundreds of percent; id-17 does not trigger it (its base under the freeze is negative). Reported to the orchestrator.
- PROD access note: the researcher read PROD through the linked CLI (read-only, marker query first), not the MCP the brief requires. Later workers (planner, executors, reviewers) get no PROD access; PROD facts come from the phase agent through the MCP. No PROD value goes into a tracked fixture.

### Founder ruling on the rewritten strategy history (2026-12-20)
- Founder (2026-12-20, relayed by the coordinator): "Merge, note in changelog (Recommended)". The merge rewrites the derived return rows of id-17-BYBIT-1 and of the strategy it backs (first return day, the 2026-10-26 seam row, the extreme pre-mark days). That corrected history is named in the CHANGELOG entry, and no dated basis-change marker is added. Stored NAV marks are not rewritten (P-7).

### Where the fix lives
- The fix goes where the research shows the cause: in the Bybit (ccxt) writer path (`job_worker` `derive_broker_dailies` ccxt branch → `broker_dailies.combine_realized_and_funding` → `transforms.trades_to_daily_returns_with_status` → `nav_twr`), or in the flow read, or in the anchor. The 254 rule and the D-13 opening run in `replay_key_equity` are founder-ruled; changing what they count as out of window is NOT decided here. If the research concludes the rule itself must change, the phase stops and reports that to the orchestrator as a founder question with a recommendation (`test_non_adjacent_pre_window_flow_keeps_out_of_window_flow` pins the current rule). — **Reversibility:** costly — the 254 ruling and its pinning tests are a founder decision recorded in v1.23; reversing a rule change means a new ruling and re-reading every book's verdict.
- If the root cause is the stale Bybit anchor from `uta_wallet_mismatch` (Phase 301's cause), this phase does not fix it a second time. It records the dependency, and the orchestrator decides the order of 300 and 301.
- If the research shows the 2026-01-22 flow really predates any history the venue lets us measure, the reason stays and the Overview copy names what the founder can do (ROADMAP criterion 2). The copy is user-facing text and follows DESIGN.md.

### 155.2 freeze (P-12, widened)
- A Bybit-only cause and a Bybit-only fix move no MT5 figure, so the freeze does not hold the merge. If the fix touches shared code (`nav_twr`, `transforms`, `replay_key_equity`, the compose), the plan must show every MT5 key's stored series and its composed contribution byte-identical before and after, on PROD-read inputs, or the branch ships held.

### Evidence (criteria 2 to 4)
- "After the next compose" cannot be shown before merge, and PROD writes are reported, not made. The pre-merge evidence is a local before/after replay on PROD-read inputs for id-17-BYBIT-1 (criterion 2); for criterion 3 it is the census and by-construction proof under "Criterion 3 evidence" above (superseding the six-book local replay this bullet first named). The post-merge reading on PROD after the next nightly derive and compose is a human_needed item.
- If the Bybit key's stored returns change, the strategy linked to it changes too (same series). The plan names that change and states it is the cause being fixed, not collateral.
- The gate must not pass by accident: Bybit's ~365-day flow retention would stop fetching the 2026-01-22 deposit from about 2027-01-22, which would make the reason vanish with no fix. The gate reads the fixed code path, not the passage of time.
- PROOF-01 (V-2): every gate goes RED on pre-fix code or a neutered copy, with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN; the neuter, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.

### Decided autonomously
- [Investigation] Q: "How is the culprit key found when the book payload carries no per-key reasons?" → Selected: "From each key's key_inputs row and csv_daily_returns day range, then confirmed by replay_key_equity on PROD-read inputs" — a read-only method; nothing persisted depends on it.
- [Investigation] Q: "Is a segmented replay hiding a second out-of-window flow?" → Selected: "No: the only key with segment fields has empty unpriced_days and segment_terminals" — re-measured at plan time anyway.
- [Evidence] Q: "What is the pre-merge evidence for criteria 2 and 3?" → Selected: "A local before/after replay on PROD-read inputs; the PROD reading after the next compose is human_needed" — evidence method only; the merge itself is the founder's.
- [Evidence] Q: "How is the 365-day retention edge kept from passing the gate?" → Selected: "The gate exercises the fixed code path on a fixture that keeps the flow, never on the date" — a test-design choice, local to the tests.
- [Records] Q: "How are the book and key named in tracked text?" → Selected: "The 287 pseudonyms (id-17, id-17-BYBIT-1) and amount classes; no label, UUID, account number or project ref" — CLAUDE.md public-repo rule; text only.
- [Scope] Q: "Is the strategy linked to id-17-BYBIT-1 in scope when its series changes?" → Selected: "Yes, named as the same cause; no separate fix" — it reads the same stored series.

### Claude's Discretion
- The test fixture shape and file for the gate, and whether the replay script is committed as a test or kept in the scratchpad (PROD-read values never go into tracked fixtures).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `analytics-service/services/allocator_equity_derive.py::replay_key_equity` — the per-key replay and the `out_of_window_flows` count; `_BLOCKING_REASONS`, `_is_trustworthy`, `FULL_HISTORY_VENUES`.
- `analytics-service/services/allocator_equity_compose.py::compose_allocator_equity` — the book compose; takes `full_history_keys`, `tiny_base_days_by_key`, `writer_basis_by_key`.
- `analytics-service/services/job_worker.py::run_derive_allocator_equity_job` — reads `key_inputs:<key>` rows and `csv_daily_returns` (`_load_allocator_daily_returns`) and calls the compose.
- `analytics-service/services/job_worker.py::run_derive_broker_dailies_job` (ccxt branch) → `broker_dailies.combine_realized_and_funding` → `transforms.trades_to_daily_returns_with_status` → `nav_twr.reconstruct_nav_and_twr` / `chain_linked_twr`; then `apply_flow_coverage_terminus`, the NAV-marks apply and the csv write.
- `nav_twr.ccxt_history_reaches_inception` and `job_worker._ccxt_full_history_verdict` — the D-11 inception verdict for ccxt keys.
- `analytics-service/tests/test_allocator_equity_inception.py` — pins the 254 and D-13 rules, including `test_non_adjacent_pre_window_flow_keeps_out_of_window_flow`.

### Established Patterns
- Writers reconstruct NAV backward from the anchor; a reconstructed non-positive or dust base is flagged and NaN'd, never substituted.
- Every degrade reason is a closed token; logs carry counts, closed tokens and ISO days only, never key ids or amounts.
- Gates are proven able to fail (PROOF-01): neuter, RED, byte-restore, GREEN.

### Integration Points
- Bybit v5 API docs (transaction log, closed P&L, transfer and deposit records) for the flow and P&L reads; the brief requires reading the venue docs for venue questions.
- Phase 301 UTAMARK owns the Bybit anchor refusal; any overlap is recorded, not duplicated.

</code_context>

<specifics>
## Specific Ideas

- The ROADMAP's own wording binds: "This phase finds which flow, on which key, falls outside which window and why. It then fixes the cause, so that the verdict reflects the book's real history rather than a classification gap."

</specifics>

<deferred>
## Deferred Ideas

- The extreme daily returns on id-17-BYBIT-1 (about −99 % and −83 % days) may share the cause found here. If they do not, they are recorded in the phase's findings for the orchestrator to book, not fixed here.

</deferred>
