---
phase: 294-keyremoval
verified: 2026-12-22T00:28:59Z
status: gaps_found
verified_at_sha: 13e16c9a3c2f6b2f59046b6f487050a6634c311a
score: 4/7 must-haves verified (success criteria 4/5, SC-5 partial; 1 derived truth failed; 1 plan truth behavior-unverified)
behavior_unverified: 1
overrides_applied: 0
drift_subjects:
  - supabase/migrations/20261221120000_key_lifecycle_tombstone.sql
  - supabase/schema/functions/delete_api_key_if_unreferenced.sql
  - supabase/schema/functions/delete_allocator_api_key.sql
  - supabase/schema/functions/disconnect_allocator_api_key.sql
  - supabase/schema/functions/reconnect_allocator_api_key.sql
  - supabase/schema/functions/_tombstone_api_key.sql
  - supabase/schema/functions/_api_key_has_history.sql
  - supabase/schema/functions/_enqueue_lifecycle_recompute.sql
  - supabase/schema/functions/_api_key_feeds_strategy.sql
  - supabase/schema/functions/get_allocator_recompute_state.sql
  - supabase/tests/test_key_lifecycle_recompute.sql
  - supabase/tests/test_key_lifecycle_tombstone.sql
  - analytics-service/services/job_worker.py
  - analytics-service/services/allocator_equity_derive.py
  - src/app/api/strategies/draft/[id]/route.ts
  - src/app/api/strategies/create-with-key/route.ts
  - src/app/api/keys/feeds/route.ts
  - src/lib/recompute-state.ts
  - src/lib/recompute-schedule.ts
  - src/lib/recompose-swept-books.ts
  - src/lib/queries.ts
  - src/lib/degrade-warnings.ts
  - src/components/exchanges/AllocatorExchangeManager.tsx
  - src/components/exchanges/key-feeds-confirm.ts
  - src/app/(dashboard)/allocations/components/RecomputeNote.tsx
  - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
  - src/app/(dashboard)/profile/page.tsx
gaps:
  - truth: "Discarding a wizard draft does not remove the credentials of a key that is connected in the owner's book (derived from the goal: credentials are removed by a delete, and CONTEXT: delete_api_key_if_unreferenced is not the user's book delete)"
    status: failed
    reason: "Regression for a connected key that has both holdings and history. The wizard's reuse arm puts a draft on a connected key. Discarding the draft calls delete_api_key_if_unreferenced, which tombstones any unlinked key that has history and never looks at holdings. Before this phase a key with holdings was protected: the hard DELETE raised 23503 (RESTRICT FK) and the key stayed. The migration is applied on PROD and main's route makes the same call, so this is live independent of PR-2 and PR-3."
    artifacts:
      - path: "supabase/schema/functions/delete_api_key_if_unreferenced.sql"
        issue: "history => _tombstone_api_key; no allocator_holdings check (cleanup_abandoned_wizard_drafts has one); EXECUTE is granted to authenticated"
      - path: "src/app/api/strategies/draft/[id]/route.ts"
        issue: "at HEAD calls the RPC for any draft with api_key_id, with no holdings check"
      - path: "src/app/api/strategies/create-with-key/route.ts"
        issue: "reuse arm requires only disconnected_at IS NULL, so the draft's key is connected"
    missing:
      - "A guard that keeps a key with holdings, shipped to production ahead of or with PR-2 (ship/294-pr2 at 3a751194 does not carry one), with a test seen RED first"
      - "A decision on whether the RPC needs the same guard by migration (a direct RPC call bypasses a route check)"
      - "A read-only PROD check for keys already tombstoned by a draft discard (not measured here)"
behavior_unverified_items:
  - truth: "A delete (or draft sweep) racing a strategy link never leaves a strategy pointing at a tombstone (plan 03 backstop truth; PR-1 review WR-01 and R2-03)"
    test: "On a local stack, two psql sessions: hold session A's delete open after its FOR UPDATE, link the key from session B, then commit in both orders"
    expected: "Either the delete is refused 23503 or the link is refused 55000 KEY_DELETED; no strategies or strategy_keys row points at a key with deleted_at set"
    why_human: "Single-session gates cannot interleave two backends; the migration comment says reasoned, not measured"
coincidental_reliance_items: []
deferred:
  - truth: "A removed key's positions leave Holdings and the holdings sum"
    addressed_in: "Phase 292"
    evidence: "Phase 292 SC-4: a departed key's holdings count in neither current holdings nor exposure (EXPO-04). The dialog copy that already claims this is a founder decision, listed below."
human_verification:
  - test: "When PR-3 is opened, read the e2e-seeded job for the two 'key removal' specs (axe-app-wide, reflow-sweep-authed)"
    expected: "Both run (not skipped): zero wcag2a, wcag2aa and best-practice violations with the dialog open and with the note shown; no sideways scroll at V390, V640, V960"
    why_human: "Never run anywhere; first run is PR-3 CI"
  - test: "In a browser, as an allocator, open Disconnect key on a key with no account id"
    expected: "Title 'Remove {label}?', two paragraphs, the unknown-identity line with the switch off, focus on 'Keep key', Esc closes and returns focus to the row button"
    why_human: "Nobody has looked at it in a real browser"
  - test: "Open the dialog on a key linked to one strategy and on a key linked to several long-named strategies, at desktop and 320px"
    expected: "Amber sentence naming them, no 'Delete key', 'Disconnect key' offered (allocator, both), text wraps inside the dialog"
    why_human: "320px wrap is wired to no test (plan 14 backstop)"
  - test: "After PR-2 and PR-3 are live: disconnect, reconnect and delete a test key through the UI"
    expected: "A note appears on Profile, Overview and Holdings with the change time and the daily-run day, and is gone after a reload once the recompute has finished"
    why_human: "Needs the deployed worker and queue"
  - test: "Founder decision: the dialog says 'its positions leave Holdings' (and 'its capital leaves AUM')"
    expected: "Either amend the sentence or hold PR-3 until Phase 292 makes it true"
    why_human: "The Holdings half of the approved sentence is untrue at HEAD; not yet listed with WR-02 and WR-03"
  - test: "Founder decision: WR-02, WR-03, the dropped daily-run clause, the undimmed rows"
    expected: "Accept or change each"
    why_human: "Approved copy and design choices"
  - test: "SC-5 record shortfall: accept it (override below) or have the records completed"
    expected: "A decision recorded in this file or in the SUMMARYs"
    why_human: "The criterion's wording is not fully met"
  - test: "Confirm the P-12 reading (no MT5 figure moves) that plans 01, 02 and 08 left for the founder"
    expected: "A recorded yes; none was found in the phase directory"
    why_human: "Founder call; PR-1 is already merged"
  - test: "Judgment-tier prohibition, unverified-prohibition: plan 01, no supabase db push / db reset --linked / --project-ref / --db-url from the checkout"
    expected: "Confirmation from whoever holds the session logs"
    why_human: "The repo cannot show which commands ran. No sign of a violation was seen (PROD apply is the CI apply job)."
---

# Phase 294: KEYREMOVAL Verification Report

**Phase goal:** Disconnecting, deleting or reconnecting a key recomputes the book, and the page says when the new figures will appear. A delete removes the credentials and keeps the key's history as a tombstone; deleting a strategy-linked key is refused by name; the unknown-identity default stays and the dialog offers the include switch.

**Verified:** 2026-12-22, at `13e16c9a3` (branch `phase-294-keyremoval`)
**Status:** gaps_found
**Re-verification:** No, initial verification

**The worktree changed during this verification.** Around 02:22 local time another session began editing `src/app/api/strategies/draft/[id]/route.ts`, its test and `src/__tests__/holdings-history-reader-census.test.ts`. The edits are uncommitted. They add a holdings check before the draft route's key sweep, which is aimed at the gap below. This report judges the committed HEAD only; the uncommitted edits were read once as a diff, not tested, and not touched.

## Gap: discarding a draft can wipe a connected key (BLOCKER, data integrity, live on PROD)

1. "Finish setup" reuses a stored, connected key for a new draft (`create-with-key`, reuse arm: `disconnected_at IS NULL`, no strategy yet).
2. Discarding the draft deletes the draft row, then calls `delete_api_key_if_unreferenced` (`draft/[id]/route.ts`).
3. The RPC finds no link. If the key has history (a key-mode daily return, a NAV mark or a `key_inputs` row) it calls `_tombstone_api_key`: all five credential columns become NULL, the key is marked disconnected and inactive. Holdings are never checked.

| Key state | Before this phase | At HEAD |
|---|---|---|
| Has holdings | DELETE raised 23503, key kept intact | Tombstoned if it has history. Credentials gone. |
| No holdings, has history | Hard-deleted | Tombstoned (better) |

No dialog asks and no delete was requested. The wipe cannot be undone; the owner has to add the key again. The abandoned-draft cron is not affected, because it excludes keys with holdings. This is read from the code, not reproduced on a database. No SQL arm seeds holdings against this RPC.

**Against the recorded decision.** Tombstoning a key with history from the draft sweep was planned (CONTEXT [C8], plan 05, arm `KD-SWEEP-IFUNREF-HISTORY`), and the code does what the plan says. The plan's aim was "never erase a book history from a draft sweep". What it missed: the reuse arm puts a draft on a key the draft did not create; the old `RESTRICT` refusal for a holdings-bearing key disappeared with the hard delete; and this RPC never had the cron's holdings exclusion. PR-1 review WR-04 (booked LOW) and PR-2 review WR-01 both walked this path and judged only the missing recompute.

**Reach by role.** `/strategies/new` requires the manager surface, so through the UI this is a `manager` or `both` account; a `both` account is the one whose connected key normally has holdings. The `create-with-key` API itself is `withAuth` only, with no role gate.

PR-1 introduced it (`65c49ca2f`, applied on PROD). PR-2 adds a recompute after the sweep but no guard. The uncommitted route edit would restore the protection for keys with holdings; it would not change the RPC, and it would still tombstone a connected key that has history and no holdings rows (the old code removed that key entirely).

## Observable truths

| # | Truth | Status | Evidence |
|---|---|---|---|
| SC-1 | A disconnect, delete or reconnect recomputes without waiting for the nightly run, and the page says when | VERIFIED | See below |
| SC-2 | A delete removes credentials, keeps history; the dialog says so, states the unknown-identity default, offers the switch | VERIFIED (the delete action) | `_tombstone_api_key` nulls five columns and deletes no row; `KD-TOMBSTONE-SHAPE`, `KD-HISTORY-KEPT`, `KD-NO-LAST-KEY-WIPE`, `KD-INCLUDE-ARG`. Dialog: paragraphs, `departedHistoryInclusion(...).reason === "account_unknown"`, switch off by default, `p_history_inclusion` rides the same call. Worker keeps a departed key's inputs (only a missing key row is an orphan). The gap above is a different path. |
| SC-3 | A strategy-linked delete is refused with the strategy named; disconnect stays available | VERIFIED | SQL raises `KEY_LINKED_TO_STRATEGY` 23503 for either link form; `KD-LINKED-*`, `KD-LINK-TOMBSTONE-*`. Dialog hides `Delete key`, builds names from the feeds read, re-runs checks on a server 23503. Parity test passes. A composite the owner does not manage is deliberately not named (S8.3 R9). Names holding markup render as text (plan 14 encoding backstop, held by passing tests). |
| SC-4 | Migration PR first with clean reviewers; app PR after PROD apply; baseline re-dumped | VERIFIED so far | #1563 merged as `65c49ca2f`; its `apply-test` and `apply` succeeded; re-dump `90cd312ce` carries the migration; #1569 is open. #1563 itself merged with two by-construction reds (`test-db-drift` and the `frontend` aggregator); both are green on the merge commit. Reviewer-clean is a record (commit `96204752b`, made before the merge), not reproduced. The migration blob is identical at that commit, the PR head, the merge and HEAD. |
| SC-5 | PROOF-01: each gate RED, restored, GREEN, recorded verbatim in the plan SUMMARY | UNCERTAIN (partial, WARNING) | See below |
| D-1 | A draft discard does not wipe a connected key | FAILED | The gap above |
| P03 | A delete racing a strategy link never leaves a strategy on a tombstone | PRESENT_BEHAVIOR_UNVERIFIED | Lock and re-check present; two-backend order never played |

The other plan must-haves were checked through these truths, not given a status one by one.

### SC-1 detail

- Disconnect and delete enqueue `derive_allocator_equity` in the RPC's transaction (`KR-FRESH`, `KD-ENQUEUE`). Reconnect enqueues the key's `derive_broker_dailies` (`KR-RECONNECT`), and both DONE exits of the key-mode derive run the compose epilogue.
- CI on the PR-1 head (`d00cfcc63`): `sql-tests` printed both sentinels (45 and 63 arms). `sql-mutation` ran FULL, 111/111 files, 1378 of 1378 arms biting, 45/45 and 63/63 on the two new files.
- The worker re-reads the lifecycle columns before every persist (each `_persist_refusal` call and the curve upsert) and writes `lifecycle_watermark`. Every DONE exit of the compose persists.
- Data flow: status RPC and derived rows, to `buildRecomputeNotes`, to `RecomputeNote` on Profile, Overview and Holdings. FLOWING.
- "When": the pending line names the change, the figures' time and the daily run's time and day, from a constant pinned to the cron manifest.

Limits, none of which fails SC-1 in my judgement:

- **Null `nextRunDay`.** It is the normal result of removing the only live key. Pending then says only "when the recompute finishes", with no date; failed gives no time at all. This is described accurately as a known item, and it is truthful: no daily run would compose that book.
- In that same case Overview shows the connect-a-key card and no note. Holdings and Profile still show it.
- A change landing between the worker's last re-read and its save waits for the next run (recorded, C1).

### SC-5 detail

SQL arms are sound: each of the 45 and 63 arms carries its `RED-UNDER` and `RED-UNDER-M` twin, `RED-UNDER-SETUP` lists the migration, and CI's runner bit every one.

For vitest and pytest pins the record is incomplete against the criterion's words. I did not reproduce any RED (that needs source edits).

- Plans 11, 13, 14 and 15 record RED output and neuters but no verbatim command line.
- The PR-2 and PR-3 review-fix gates (and the PR-1 fix rounds) are recorded in the REVIEW files, not a plan SUMMARY.
- 294-06: the live-DB RPC test was never run against a regressed RPC; its red proof is the old test failing against the new code.
- 294-11 and 294-14 re-captured lost RED output afterwards, by restoring the old source. That is acceptable and recorded.

**This looks like a record-form shortfall, not a missing proof.** To accept it, add:

```yaml
overrides:
  - must_have: "PROOF-01 neuter edit, command, RED line and GREEN line recorded verbatim in the plan SUMMARY"
    reason: "{why the recorded RED output and neuters are enough}"
    accepted_by: "{name}"
    accepted_at: "{ISO timestamp}"
```

## Known open items: are they described accurately?

| Item | Accurate? | Breaks a criterion? |
|---|---|---|
| WR-02: card subline "Historical holdings stay reflected in past performance." | Yes. It is untrue for a manager-only account and for an excluded unknown-identity key. | No |
| WR-03: an allocator is told to use a manager-only edit page | Yes (`strategies/[id]/layout.tsx` requires manager) | No. The refusal still names the strategy and offers Disconnect. |
| Daily-run clause dropped when `nextRunDay` is null | Yes | No (see SC-1) |
| Undimmed tombstone row | Partly: a disconnected row with a pending note is undimmed too | No |

**Not on that list (WARNING).** The dialog's second paragraph says "its capital leaves AUM and its positions leave Holdings". The second half is false at HEAD for both actions. `fetchLatestHoldingsPerKey` reads every key, departed ones included; the existing test "a live key that never polled leaves the departed key's rows standing" passes; the Overview's "Allocation equity" sums every one of those rows; Holdings shows them by default with a chip. For a delete this is also a change in behaviour, since the old dialog could remove the holdings. It is approved copy and Phase 292 owns the behaviour, so it needs the founder's word before PR-3 merges.

The AUM half is not shown false: the AUM screens of Phase 289 are recorded as held, I found no on-screen figure labelled AUM, and I did not trace whether the recomputed curve drops the removed key.

## Artifacts and key links

`verify.artifacts` passed for all 15 plans. `verify.key-links` passed for 14; plan 02's one unverified link is a tool limit (its pattern is not valid RE2), and the advisory lock it looks for is present in the delete body. Links also traced by hand: page to reader to builder to note (both My allocation mounts receive the payload through `AllocationsTabs`); Profile page to `ProfileTabs` to `ExchangesTabContent` to the manager; dialog to the two RPCs with `p_history_inclusion`; feeds route to the SQL predicate through the parity table; worker watermark to the note's done rule.

## Requirements coverage

| Requirement | Status | Note |
|---|---|---|
| KEY-01 | SATISFIED, browser check outstanding | SC-1 |
| KEY-02 | SATISFIED for the delete action | The draft-discard path removes credentials with nothing stated |
| KEY-03 | SATISFIED | For a manager-only account no screen offers Disconnect on a linked key (`/strategies` offers it on strategy-less keys only); the RPC allows it, and the manager copy never mentions it (ruled, FQ-10) |

No orphaned requirement ids. REQUIREMENTS.md still shows all three Pending, ROADMAP shows "0 plans", and VALIDATION is still `draft` and names a gate file that was split in two. These are records to close, not code gaps.

## Spot-checks run here

| Check | Result |
|---|---|
| vitest, 12 phase files (note rule, schedule pin, parity, note mounts, key manager dialog and rows, departed history, profile tabs, dashboard payload) | 594 passed |
| vitest, the departed-rows test in `latest-holdings-per-key` | 1 passed |
| pytest `test_derive_allocator_equity_job.py -k lifecycle` | 20 passed |
| PR-2 #1569 checks at `3a751194` | 30 of 30 success, not merged |

The #1569 head differs from the verified HEAD, outside `.planning/`, only by PR-3's UI, its tests and `package.json`, so its worker, payload and route code is the code judged here.

No probes are declared for this phase.

## Test quality, anti-patterns, decisions

- Debt markers: none in any added source line. The `TBD` hits in CHANGELOG.md are older prose quoting the word.
- The only disabled tests tied to a requirement are live-database cases that skip without a stack; CI's `frontend-live-db-lane` ran green on the PR-1 head.
- No circular expected-value pattern seen.
- CI skip-trailer prohibition (plan 08): no token in the branch's commit messages or the merge commit.
- Decision coverage: not evaluated; the tool could not parse the CONTEXT decisions block.
- Pre-existing, for the founder (deferred-items D-02-2): `sanitize_user` leaves `allocator_equity_derived` rows.

## Delivery items (not code gaps)

PR-1 is merged, applied and re-dumped. PR-2 (#1569) is green and open. PR-3 is built and not opened, and may merge only once PR-2 is live in production. The gap fix needs a home that reaches production early, since the exposure already exists there.

## Not run

Plan truths one by one. SQL lanes and any database, Docker, the mutation runner, the full vitest and pytest suites, mypy, tsc, eslint, build, any e2e, any browser. The new `key removal` e2e specs have not run anywhere. No RED was reproduced.

## Records update 2026-12-22 (after this report; status unchanged, not re-verified)

- The guard this gap asks for shipped in #1573 (v0.133.162.22, `0e921706b`): `delete_api_key_if_unreferenced` keeps a key that has holdings, by migration `20261222010000`, with the arm `KD-SWEEP-IFUNREF-HOLDINGS`. #1573 records the arm as red on the previous body. The baseline re-dump after its PROD apply is `1cf776a25`.
- PR-2 (#1569) merged on 2026-12-22 as v0.133.162.27 (`39fc81c5e`).
- PR-3 (plans 13 to 15) is built and not opened. It waits for the founder's wording answers.
- Still open: a re-verification of this gap at a commit that carries #1573, the read-only PROD check for keys already tombstoned by a draft discard, the two-session race (P03), the SC-5 record decision, and the human items above.

---

_Verifier: Claude (gsd-verifier)_
