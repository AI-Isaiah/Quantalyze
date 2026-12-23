# Phase 294: KEYREMOVAL — disconnecting, deleting or reconnecting a key recomputes the book and keeps its history - Context

**Gathered:** 2026-12-20
**Status:** Ready for planning

<domain>
## Phase Boundary

Disconnect, delete and reconnect on Profile → Exchanges recompute the allocator book in the same transaction as the change, and the page says when the new figures will appear (KEY-01). A delete becomes a tombstone: the `api_keys` row stays, its credentials are wiped, and its history stays in the book (KEY-02, P-10). Deleting a key still linked to a strategy is refused for every role, and disconnect stays available (KEY-03, P-10, FQ-10). The 2026-09-25 unknown-identity default (history excluded) stays, and the delete dialog says so and offers the existing include switch (P-10, S8.2).

The phase ships as THREE PRs, in this order:
1. **Migration PR** (alone, first; V-3): the lifecycle RPC bodies, the tombstone schema, the strategy-link refusal, the reconnect refusal of a tombstone, and the SQL gates that prove them. PROD auto-applies once `apply-test` succeeds, so `migration-reviewer` and `rls-policy-auditor` are clean before the merge. A baseline re-dump PR follows the PROD apply (pre-authorized).
2. **App-backend PR** (after the PROD apply): the worker compose re-reads the lifecycle columns (`_markers_rechecked` extension), Python and TypeScript readers treat a tombstone as departed, the server-side read the pending-recompute note needs, the `database.types.ts` change, the GDPR export manifest, the schedule constant pinned to the cron.
3. **UI PR** (after the backend PR; built to the approved 288 UI-SPEC S8, founder "Design approved" 2026-12-20): the removal dialog S8.1–S8.3 with the FQ-15 labels `Keep key` / `Disconnect key` / `Retry check`, the pending note S8.4 on Profile → Exchanges and My allocation, the tombstone row S8.5, and the key row button renamed `Disconnect key`.

Out of scope: KEY-04 and KEY-05 (Phase 295), a departed key's rows leaving current holdings and exposure (Phase 292 EXPO-04 leads FIND-06), the dated key-list balance (Phase 289 BAUM-04), the S3 "Not in AUM" list itself (it consumes the tombstone state this phase adds), the add-key derive ordering (ARCHITECTURE §3.1 "Add" row).

</domain>

<decisions>
## Implementation Decisions

### Binding decisions this phase implements (quoted from their sources, not restated)
- P-10 (REQUIREMENTS.md): "A delete removes the credentials and keeps the key's history (a tombstone). The 2026-09-25 default stays: an unknown-identity key's history is excluded, and the delete dialog says so and offers the existing include switch. Deleting a key still linked to a strategy is refused with a message naming the strategy; disconnect stays available."
- FQ-10 (288-CONTEXT.md, founder 2026-12-20): "Every role (Recommended)": the refused delete of a strategy-linked key applies to every role, manager-only included.
- FQ-15 (288-CONTEXT.md, founder 2026-12-20): "Use the new labels (Recommended)": the removal dialog's buttons are `Keep key`, `Disconnect key` and `Retry check`, and the key row's own button on Profile → Exchanges becomes `Disconnect key` too.
- ROADMAP 294 goal: "The recompute is enqueued inside the lifecycle RPCs, never by a trigger, because the worker also writes `api_keys`." Every `CREATE OR REPLACE` is re-based on the newest definition across all migrations.
- V-3 (REQUIREMENTS.md): every migration review happens before the merge; an applied migration is never edited; no new data-reading `DO`-block guard; a refused `apply-test` is answered by reverting the merge.
- P-12 (REQUIREMENTS.md): no change that moves any MT5 figure merges until 155.2 passes. This phase changes no valuation, conversion or annualisation rule; it changes what a user's own removal does to their book. The planner states in each plan whether it moves an MT5 figure.
- PROOF-01 / V-2: every gate goes RED on pre-fix code or a neutered copy with its named arm, is restored from a byte backup (`cp`, `cmp`) and goes GREEN; a new SQL gate arm carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.

### Recompute on a lifecycle change (KEY-01)
- Disconnect and delete enqueue `derive_allocator_equity` for the caller (allocator-scoped). Reconnect enqueues `derive_broker_dailies` for the key (`p_api_key_id`), whose epilogue enqueues the compose; the researcher confirms that epilogue at HEAD, and if it does not hold, reconnect also enqueues the compose. Source: ARCHITECTURE §3.1. — **Reversibility:** costly — which job each RPC enqueues is pinned by SQL gates and read by the pending note.
- The enqueue runs inside the RPC, in the same transaction, after the state change, as definer (`enqueue_compute_job` is granted to `service_role` only). No trigger on `api_keys`. Source: ARCHITECTURE §3.2.
- A lifecycle action is NEVER refused because a compose is running (no 55006 for disconnect, delete or reconnect; ARCHITECTURE §3.3 and open TODO `[164.9.3.2.1-OQ1-DEPARTED-KEY-55006-DEFEATS-RETRY]`). The RPC folds into an in-flight job through the dedup, and promotes a `failed_retry` compose to `pending` the way `set_departed_key_history_inclusion` does, so a change never waits behind a parked retry. A queue race the RPC cannot resolve (the `serialization_failure` "race lost, winner terminal" arm) is retried once inside the RPC, then raises a named error and rolls the whole action back: the action and its recompute commit together or not at all (fail loud).
- The race with a compose ALREADY RUNNING is closed in the worker, not the RPC: `run_derive_allocator_equity_job`'s step-5a marker re-read (Phase 183 D-05, `_markers_rechecked`) gains the lifecycle columns (`disconnected_at`, the new `deleted_at`, `is_active`, `history_inclusion`, and the departed-relevant `sync_status` transitions only: `revoked`, `sign_in_failed`, `error`, per ARCHITECTURE §3.3's warning about poll-driven `sync_status` churn). This ships in the app-backend PR; until it deploys, a change that lands while a compose runs waits for the next run, which is today's behaviour. Recorded, not hidden.

### The tombstone (KEY-02)
- `delete_allocator_api_key(p_api_key_id, p_cascade_holdings)` keeps its signature (so PostgREST resolves the same overload and the shipped UI keeps working) and becomes, under the existing advisory lock and ownership check: refuse if strategy-linked (below); `UPDATE api_keys SET deleted_at = now(), disconnected_at = COALESCE(disconnected_at, now()), is_active = false`, every credential column set NULL (`api_key_encrypted`, `api_secret_encrypted`, `passphrase_encrypted`, `dek_encrypted`, `nonce`; the researcher lists any other secret-bearing column, MT5 included); enqueue the compose. It deletes NOTHING: no holdings rows (`p_cascade_holdings` is accepted and ignored, return value documented), no `allocator_equity_derived` last-key wipe (it contradicts P-10). Source: ARCHITECTURE §4.2. — **Reversibility:** one-way — a credential wipe on PROD cannot be undone, and the schema change below is applied by migration.
- Schema: `api_keys.deleted_at timestamptz NULL`; `api_key_encrypted` drops `NOT NULL` and gains `CHECK (api_key_encrypted IS NOT NULL OR deleted_at IS NOT NULL)`; a tombstone is also pinned as departed (`deleted_at IS NULL OR (disconnected_at IS NOT NULL AND is_active = false)`) so no writer can revive one by hand. — **Reversibility:** one-way — migration on PROD.
- Identity columns (`venue_account_id`, `venue_server`, `attested_venue`, `account_shared_with_api_key_id`, `account_share_kind`, `history_inclusion`, `label`, `exchange`) are KEPT: `departed_history_inclusion` needs them to bound and dedupe the departed history.
- `reconnect_allocator_api_key` refuses a tombstone with a named `KEY_DELETED` error. `disconnect_allocator_api_key` on a tombstone returns false as for any departed key. `set_departed_key_history_inclusion` keeps working on a tombstone (the S8.5 row keeps the switch).
- Any writer that could un-tombstone or re-credential a row (worker writes, `insert_api_key`, rotate-secret, `swap_account_slot` if present) is checked by the researcher; where one could write credentials onto a tombstone, the CHECK or the RPC refuses it.
- Account deletion and the `quantalyze.sanitize_in_progress='on'` path stay a TRUE delete: the `auth.users` cascade still erases every row of the user, tombstones and their history included. A SQL gate proves it.

### Strategy-linked refusal (KEY-03)
- The link predicate is the one `/api/keys/feeds` and `src/lib/key-feeds.ts` already use: `strategies.api_key_id = key` OR a `strategy_keys` row for the key. One predicate, written once in SQL and named; the TS reader and the SQL refusal are pinned to agree.
- The refusal applies to every caller of `delete_allocator_api_key` (allocator, both and manager; FQ-10). It raises a named error with `ERRCODE '23503'` (foreign_key_violation), because the shipped dialog already answers 23503 by re-running its checks, which then name the strategy from the feeds read. The error carries no strategy name: a composite's name may belong to another tenant (UI-SPEC S8.3 R9). The message naming the strategy is the UI's, built from the feeds read.
- The check is race-safe: the RPC locks the key row before reading the links, and linking a tombstoned key to a strategy is refused at the link writers (the existing `strategies` / `strategy_keys` ownership or coherence triggers gain a tombstone check; the researcher names them at HEAD), so no strategy ever points at a key with no credentials.
- `delete_api_key_if_unreferenced` (wizard drafts, rotate-secret, draft cleanup cron) is NOT the user's book delete. The researcher measures whether any of its callers can hard-delete a key that is in an allocator book or has history; if one can, the plan routes it through the tombstone or refuses it, and records which.

### The include switch with a removal (P-10, S8.2)
- The switch's choice is applied in the SAME transaction as the removal: `disconnect_allocator_api_key` and `delete_allocator_api_key` take an optional history-inclusion argument (NULL = leave the default rule). A second call to `set_departed_key_history_inclusion` after the removal would race the compose the removal just enqueued (the worker claims a pending job within seconds, and that RPC then raises 55006), so the two-call order is rejected. Adding the argument means DROP + CREATE with the grants re-pinned, or a new overload; the planner picks one and pins the grants either way. — **Reversibility:** costly — an RPC signature is a PostgREST contract the UI calls.

### The pending-recompute note's data (S8.4)
- The note needs, per change: the key, the action (disconnected, deleted, reconnected), the change time, the state of the recompute it enqueued (pending or failed), and `computed_at`. Disconnect and delete are dated by `disconnected_at` and `deleted_at`. Reconnect clears `disconnected_at`, so the migration adds one stamp for it (`api_keys.reconnected_at timestamptz NULL`, set by the reconnect RPC) rather than an event table, unless the researcher finds a reader that needs more. — **Reversibility:** one-way — a column on PROD.
- The job state is read server-side (`compute_jobs` is deny-all under RLS; the reader uses the service client or an owner-scoped SECDEF read). The researcher picks the shape that fits the existing dashboard payload; any SECDEF read lands in the migration PR with the standard hardening.
- `{schedule time}` comes from one constant pinned against the `derive-allocator-key-dailies` cron schedule by a test; never typed into copy.

### Resolved after research (2026-12-20, phase agent; each supersedes the CONTEXT line it names, which is kept above as lineage)
- [C4/C5] The optional history-inclusion argument is added by DROP + CREATE only, never by a defaulted `CREATE OR REPLACE` (probed: that mints a second overload and every call becomes ambiguous, 42725 / PGRST203). The first two parameters keep their names and order byte-identical; grants re-pinned exactly as shipped (`REVOKE ALL ... FROM PUBLIC, anon`; `GRANT EXECUTE ... TO authenticated` plus `service_role` for delete). Every arity pin moves in the same PR (`pronargs = 2` gate, drift-gate identity, `NAME_SET_RATCHET`, censuses). Supersedes "or a new overload".
- [C6] The tombstone CHECKs are both directions: a live row has `api_key_encrypted`; a row with `deleted_at` has ALL five credential columns NULL and is departed. The rotate-secret route also pre-checks `deleted_at` (PR2).
- [C7, OQ-3] `REVOKE DELETE ON public.api_keys FROM authenticated, anon` in the migration (root cause: a direct REST DELETE skips the tombstone and the KEY-03 refusal). No browser code deletes `api_keys`; the two compensating deletes in `create-with-key` and `validate-and-encrypt` run on the service client. Arm 4 of `test_api_keys_exchange_not_user_writable.sql` and its twin are re-based in the same PR.
- [C8, OQ-4] Only `src/app/api/strategies/draft/[id]/route.ts` calls `delete_api_key_if_unreferenced`; the cron calls `cleanup_abandoned_wizard_drafts()`. Both may still hard-delete a key with NO history; a key with history (key-mode `csv_daily_returns` or `api_key_nav_marks` rows, or a `key_inputs:<id>` row) is tombstoned through the same private helper instead, and a key with a `strategy_keys` row is left alone (KEY-03 predicate). Never erase a book history from a draft sweep.
- [C1, OQ-1] The residual fold-into-running window (a change committing between the worker's last re-read and its save) is accepted and recorded, not closed by refusing. The worker's lifecycle re-read runs immediately before EVERY persist, refusal exits included (C2), not only before the curve save.
- [C3, OQ-2] The pending note's done-signal is a lifecycle watermark, not bare `computed_at`: the compose records in its saved payload the newest lifecycle stamp it read, and the note shows while the change's stamp is later than that watermark (for a reconnect, also until the key's own `key_inputs:<id>` `computed_at` is later than `reconnected_at`). The note reads the raw `computed_at` of the derived row, never `derivedCurveComputedAt` (null on a refusal row). This keeps the approved S8.4 copy and its intent ("New figures replace them when the recompute finishes") and replaces only the mechanism sentence, which would clear the note on a stale curve. Reported to the coordinator for the founder; it changes no visible copy.
- [C3 amended, PR-2 review 2026-12-22, phase agent] Two narrowings. (1) The reconnect condition on `key_inputs:<id>` applies only while the key passes `isPerKeyDailiesEligibleKey`; a key revoked after its reconnect gets no further derive, so the watermark alone decides. (2) `nextRunDay` is null when no key of the book passes that predicate, because the daily run composes a book only through its live keys; the note then omits the daily-run clause of the approved S8.4 sentences. (2) changes visible copy by omission, reported to the coordinator for the founder.
- [Reconnect] Reconnect enqueues only `derive_broker_dailies` for the key; its worker epilogue enqueues the compose on success, the short exit, a named refusal and the outer timeout. Its preflight exits (inactive key, decrypt failure, breaker deferral) do not, so the status read reports the key's derive job too.
- [Status read] One owner-scoped SECDEF read in the migration returns the caller's in-flight and latest `derive_allocator_equity` / key `derive_broker_dailies` job states (`compute_jobs` is deny-all; `get_user_compute_jobs` is strategy-only). Hardened: `REVOKE ALL FROM PUBLIC, anon`, `GRANT EXECUTE TO authenticated`, `auth.uid()`-scoped. `GRANT SELECT (deleted_at, reconnected_at) ON api_keys TO authenticated` ships in the migration.
- [Errors] `KEY_DELETED` uses SQLSTATE `55000` (not a 23505-class code, so the shipped reconnect UI does not say "already connected"); `KEY_LINKED_TO_STRATEGY` uses `23503`.
- [Schedule] `{schedule time}` is pinned against `scripts/prod-prober/cron-manifest.json` (`derive-allocator-key-dailies`, `40 0 * * *`), not against a migration body (PROD was moved by hand).
- [UI] Because a delete keeps holdings, the dialog's holdings-count gate and the manager-holdings refusal go with the removed history literals (S8.1 "Removed"). `StrategiesSection` changes only where its copy states what the changed RPCs no longer do.
- [P-12, A7] No valuation, conversion or annualisation rule moves and nothing is backfilled. An MT5 owner's own removal now recomputes their book, and an MT5 reconnect runs the key derive on demand instead of waiting for the nightly. The phase agent reads this as outside P-12; the coordinator confirms with the founder before the merge.
- [D-02-1, orchestrator 2026-12-20] `sanitize_user` raised 23503 for any user whose key has an `allocator_holdings` row (RESTRICT FK, measured by plan 02). The tombstone makes that the normal case after a delete, so plan 05 Task 3 fixes it at the root: `sanitize_user` deletes the subject's holdings before its keys. D-02-2 (`allocator_equity_derived` kept after `sanitize_user`) is pre-existing, not changed by this phase, and left for the founder as a GDPR call.
- [V-4] `[164.9.3.2.1-OQ1-DEPARTED-KEY-55006-DEFEATS-RETRY]` concerns only `set_departed_key_history_inclusion`, which this phase does not touch; it is NOT closed here.

### Founder ruling on the PR-3 wording (2026-12-23)
The founder answered "294 yes" on 2026-12-23: the recommended answer stands for each open wording item, as recorded in 294-VERIFICATION.md, 294-PR3-REVIEW.md and the plan SUMMARYs.

| # | Question | Recommended answer on record | Result |
|---|---|---|---|
| 1 | WR-02: the Disconnected card's subline says "Historical holdings stay reflected in past performance." | Drop that sentence (294-PR3-REVIEW.md, WR-02 fix) | The subline ends after "stopped syncing.", for every role |
| 2 | WR-03: an allocator is told to link another key on an edit page only a manager can open | End the allocator form after the first option; keep the `both` text (294-PR3-REVIEW.md, WR-03 fix) | `{Strategy} uses this key, so it cannot be deleted. Disconnect it instead.` for `allocator`; `both` and `manager` unchanged |
| 3 | The note drops the daily-run clause when no daily run will compose the book | Keep the omission ([C3 amended] above; 294-PR2-REVIEW.md, WR-01) | As built |
| 4 | A tombstone row, and a disconnected row with a pending note, are not dimmed | Keep them undimmed, for contrast (294-15-SUMMARY.md, deviation 5) | As built |
| 5 | The dialog says "its positions leave Holdings" while Holdings still lists a departed key's rows | **None on record.** 294-VERIFICATION.md names two options and recommends neither | Not ruled. A replacement is proposed below |

Items 1 and 2 supersede the matching words of `288-UI-SPEC.md` S8.3 and of plan 15 ("the shipped subline stays").

### Proposed, awaiting founder (2026-12-23, coordinator review of PR-3)
Items 1 to 3 change text or placement the founder approved in S8, and item 4 changes shipped wizard copy. None is a ruling until he answers.

1. **The dialog's sentence.** Approved: `its capital leaves AUM and its positions leave Holdings.` Proposed, and built in PR-3: `its capital leaves AUM, and Holdings keeps listing the positions we last read from it.`
   - The approved words are false on `main`: the rows stay listed, and Allocation equity and Exposure still sum them. They stay false after Phase 292 PR-C (#1562), which takes a departed key's rows out of the totals and keeps listing them by default.
   - "leave your Holdings totals" was considered. It becomes true with #1562 and is false on `main` today, so it is not used.
   - The proposed sentence is true in both states. Edge: when another key reads the same exchange account, that key's rows stand in for it.
2. **No recompute note on Holdings.** S8.4 places the note above Exposure. Holdings' figures come from the stored positions, not from the recompute, so "New figures replace them when the recompute finishes" is untrue there, before and after #1562. PR-3 shows the note on Profile → Exchanges and Overview only.
3. **The note names what is recalculated.** Approved: "Recomputing your allocation since …", "The figures on this page are from …" and "The recompute after …". Proposed, and built in PR-3 (every other word unchanged):
   - Pending: "Recomputing your allocation's equity curve and factsheet since …, after … was …. The last recompute that finished is from … and does not fully include that change. Both show new figures when the recompute finishes, …"
   - Failed: "The recompute of your allocation's equity curve and factsheet after … was … on … did not finish. The last recompute that finished is from …. The daily recompute … computes both again. …"
   - Why the time is the recompute's and not the figures': after two changes close together it can be later than the first change, and Overview draws neither the curve nor the factsheet while the history is rebuilding.
   - On Overview, "this page" was untrue for every figure in the panel under the note: YTD, Sharpe and Max DD leave a removed key out at page load, and Allocation equity and Positions come from stored positions.
   - On Profile → Exchanges it was untrue too: the key rows show stored balances and sync times, and a recompute writes neither.
4. **The wizard's "Delete this draft?" dialog.** Shipped: "Your draft and its linked API key will be removed. You will start over from step 1." Proposed, and built in PR-3: "Your draft will be removed. Any API key in it is removed too, unless another strategy uses it, we have stored positions for it, or the draft uses key windows. You will start over from step 1."
   - The draft route keeps a key that has holdings (#1573) or that another strategy uses, and never removes the keys of a draft that uses key windows, one window or several, because such a draft has no `api_key_id`.
   - Edge: when the check or the removal itself fails, the key is kept although the dialog said it goes.

**Question for the founder, nothing built (review M4, 2026-12-23).** "its capital leaves AUM" is not true yet either: until #1562 ships, Allocation equity on Overview and Holdings still counts a removed key. After it, the sentence is true, unless another connected key reads the same account. The only-key sentence, "My allocation shows no AUM until you connect another key", is untrue on Holdings for the same reason. If he wants words that are true today: "Either way, this key brings in no new balances, and Holdings keeps listing the positions we last read from it." and "This is your only connected key. After you remove it, Overview asks you to connect a key."

### Decided autonomously
- [Delivery] Q: "How is the phase split into PRs?" → Selected: "migration PR, then app-backend PR, then UI PR, in that order; the coordinator merges" — cheap to undo: plan grouping only.
- [Gates] Q: "Where do the KEY-01..03 SQL gates live?" → Selected: "new `supabase/tests/*.sql` gate file(s) for the lifecycle RPCs, with `RED-UNDER` twins and the migration in `RED-UNDER-SETUP`, run on the local-stack lane" — cheap to undo: test files only.
- [Readers] Q: "How do readers recognise a tombstone?" → Selected: "a tombstone is also departed (`disconnected_at` set, `is_active` false), so readers that already filter `disconnected_at IS NULL` need no change; readers that list every key (the key list, the dashboard payload, the GDPR manifest) read `deleted_at`" — cheap to undo: reader code.
- [Errors] Q: "What names do the new errors carry?" → Selected: "`KEY_DELETED` (reconnect of a tombstone), `KEY_LINKED_TO_STRATEGY` (23503), and one named queue-race error for the unresolved enqueue race" — cheap to undo before the UI maps them; the planner fixes the final spellings in the migration plan.

### Claude's Discretion
- The exact migration file split (one migration or several in the same PR), function bodies, and gate arm layout, within the rules above.
- Whether the app-backend PR also regenerates `supabase/schema/functions/*.sql` or that lands in the migration PR (whichever the repo's CI requires).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `supabase/schema/functions/{delete_allocator_api_key,disconnect_allocator_api_key,reconnect_allocator_api_key,set_departed_key_history_inclusion,enqueue_compute_job,_enqueue_compute_job_internal}.sql` — generated canonical bodies; re-base on these AND grep `supabase/migrations/` for any later definition.
- `set_departed_key_history_inclusion` — the in-flight lock, `failed_retry` promotion and enqueue pattern to copy (minus its 55006 refusals).
- `src/lib/key-feeds.ts`, `GET /api/keys/feeds` — the strategy-link predicate.
- `src/lib/departed-history.ts` `departedHistoryInclusion` — the TS twin of the worker's `departed_history_inclusion`; the S8.2 dialog evaluates it with the key treated as departed.
- `analytics-service/services/job_worker.py` `run_derive_allocator_equity_job` (`_markers_rechecked`, `_load_keys`) — the marker re-read to extend.
- `analytics-service/services/encryption.py` — decrypt already fails loud on a NULL `api_key_encrypted` / `dek_encrypted`.

### Established Patterns
- Lifecycle RPCs are `SECURITY DEFINER`, `SET search_path`, check `auth.uid()` ownership, and raise named errors with an ERRCODE; delete takes `pg_advisory_xact_lock(hashtext('alloc:'||uid))` and `lock_timeout = '3s'`.
- `compute_jobs` has one in-flight row per (allocator_id, kind) and per (api_key_id, kind) (partial unique indexes over pending/running/done_pending_children).
- Every DROP + CREATE re-pins grants (CLAUDE.md, the `insert_api_key` comment).

### Integration Points
- `src/components/exchanges/AllocatorExchangeManager.tsx` (`openDeleteConfirm` → `runDeleteChecks` → `handleDeleteKey`, `handleReconnect`, `renderDepartedHistory`), `src/app/(dashboard)/strategies/StrategiesSection.tsx` (disconnect).
- FKs on `api_keys(id)`: CASCADE from `csv_daily_returns` (XOR CHECK `num_nonnulls(strategy_id, api_key_id) = 1`, so SET NULL is impossible), `api_key_nav_marks`, `api_key_flow_prices`, `compute_jobs`, `strategy_keys` and others; SET NULL from `strategies.api_key_id`; RESTRICT from `allocator_holdings`. The tombstone deletes no row, so no FK changes.
- `api_keys_user_exchange_venue_account_uniq` applies while `disconnected_at IS NULL`, so a tombstone frees the slot for a new key on the same account.

</code_context>

<specifics>
## Specific Ideas

- Sources: ARCHITECTURE.md §3 (recompute, the `_markers_rechecked` race) and §4 (tombstone), PITFALLS.md R-3 (the XOR CHECK, the cascade) and its checklist line "after a delete, the key's `csv_daily_returns` rows still exist and the secret columns are empty. Deleting the user account still erases them".
- 287 FINDINGS routed here: FIND-07 (revoked Bybit keys keep stale anchors; a disconnect recomputes the book) and the disconnected-key half of FIND-05.
- The interim between the migration PR's PROD apply and the UI PR: the shipped dialog's history-removal copy and holdings checkbox become untrue (a delete keeps history), and a tombstone may show a `Reconnect` that now refuses with `KEY_DELETED`. The plans keep that window short and the report names it.
- The UI PR follows 288 UI-SPEC S8 verbatim (copy in its Copywriting Contract), read from branch `phase-288-bookdesign` until 288's PR lands on main.

</specifics>

<deferred>
## Deferred Ideas

- Add-key derive ordering (ARCHITECTURE §3.1 "Add") — not a KEY-01 event.
- A departed or tombstoned key's holdings rows leaving the current holdings view — Phase 292 (EXPO-04).
- One account behind several keys counted once, tombstones included — Phase 295 (KEY-04, KEY-05).

</deferred>
