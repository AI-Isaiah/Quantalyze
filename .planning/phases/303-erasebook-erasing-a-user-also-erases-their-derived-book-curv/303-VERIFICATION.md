---
phase: 303-erasebook
verified: 2026-12-22T21:43:26Z
status: passed
score: 5/5 must-haves verified
verified_at_sha: e110914247da77fc6177b77385d8cb1fd439b7b9
drift_subjects:
  - supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql
  - supabase/migrations/down/20261222230000-rollback.sql
  - supabase/schema/functions/sanitize_user.sql
  - supabase/schema/functions/drop_erased_allocator_write.sql
  - supabase/tests/test_key_lifecycle_tombstone.sql
  - scripts/check-gdpr-export-coverage.ts
  - scripts/baseline-content-drift-check.mjs
  - scripts/dump-sql-functions.ts
  - scripts/mutation-floors.mjs
  - src/lib/gdpr-export-manifest.ts
  - .github/workflows/ci.yml
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 4/5
  gaps_closed:
    - "SC-5: every new or re-pointed arm has its neuter edit and RED line verbatim in the plan SUMMARY"
    - "The unfixed MEDIUM+ findings are routed in TODOS.md"
  gaps_remaining: []
  regressions: []
---

# Phase 303: ERASEBOOK Verification Report

**Phase Goal:** When a user is erased with `sanitize_user`, their derived allocator book curve is erased with them.
**Verified:** 2026-12-22 at `e11091424`
**Status:** passed
**Re-verification:** Yes, after gap closure

The goal is met in the code and both record gaps are closed. One sentence in a new TODOS.md entry is wrong and should be corrected before the ship (see Re-verification).

## Re-verification

`git diff c1036a7cd..e11091424` changes five record files (ROADMAP, SUMMARY, SECURITY, the previous report, TODOS.md) and no code, so the gate, lint and test results below still apply. They were not re-run.

| Previous gap | Now | Checked how |
|---|---|---|
| SC-5 record | CLOSED | The SUMMARY has 14 arm blocks. Each `RED-UNDER-M` line is byte-equal to the gate's, and each RED line is byte-equal to the `TEST FAILED` text in the verifier's lane log for that arm. |
| Unrouted findings | CLOSED | TODOS.md on this branch has `[303-ERASED-TOKEN-OUTLIVES-ERASURE]`, `[303-DELETED-NAME-SKIPS-ERASURE]`, `[303-ERASURE-MATCH-CANDIDATE-FK]` and `[303-EXPORT-BUNDLES-SURVIVE-ERASURE]`, each with a reading, a closure and a trigger. |

Claims spot-checked in the new entries: `jwt_expiry = 3600` in `supabase/config.toml`; `reject_sentinel_writes` passes every role except `authenticated` and `anon`; the approve route treats a FALSE return as an idempotent re-run; the send-intro route takes `candidate_id`.

**To correct (WARNING, one sentence).** `[303-EXPORT-BUNDLES-SURVIVE-ERASURE]` says the bucket's policies let only the owner's folder be read, "so no other user can open it". That is wrong: `gdpr_exports_admin_read` (migration 20260417110538) lets any admin read every object in `gdpr-exports`. No later migration drops it. The finding and its closure are unaffected.

**Smaller notes, no action required to pass.** The SUMMARY's command line omits `--post-apply`, which the two `sql` twins (KD-LIFECYCLE-KEEPS-DERIVED, KD-ERASED-SCENARIO-DROPPED) need. Its earlier pre-fix RED line comes from an earlier revision of the gate; the final-gate line is in the KD-SANITIZE-DERIVED block and in the appendix here. Its export-hook result is a paraphrase; the verifier's verbatim first line, from a scratch copy without the migration, is `[check-gdpr-export-coverage] FAIL (H-0455/H-0457) - 3 USER_EXPORT_TABLES entry/entries have no matching row in the sanitize_user matrix (migrations 20260417110538_sanitize_user.sql / 20260513073518_sanitize_user_hardening.sql):`, followed by `allocator_equity_derived`, `scenario_shares`, `scenarios`, exit 1.

## Observable Truths

| # | Truth | Status | Evidence |
|---|---|---|---|
| SC-1 | No derived row or named derivative of the subject survives; another allocator's rows are untouched | VERIFIED | Pre-fix run (setup without the migration) is RED on KD-SANITIZE-DERIVED; pristine run is GREEN with 77 arms. The delete has no `kind` filter. `bridge_outcomes` is outside by a recorded PRESERVE, see the decision below. |
| SC-2 | Outside an erasure nothing changes | VERIFIED | KD-LIFECYCLE-KEEPS-DERIVED (disconnect, reconnect), KD-HISTORY-KEPT and KD-NO-LAST-KEY-WIPE (delete) are GREEN pristine and each bit its twin in the verifier's 77/77 mutation run. |
| SC-3 | Body is the newest shipped body plus the deletion, signature, attributes, `search_path`, comments and ACL unchanged, diff in SUMMARY | VERIFIED, with a recorded deviation | Verifier's own extract and diff against 20261221120000: 0 removed lines, three added DELETE statements plus comments, identical to the SUMMARY diff. No later migration than 20261221120000 had redefined the function. |
| SC-4 | Both SQL reviewers clean before merge; baseline re-dumped after the PROD apply | VERIFIED for the pre-merge half | 303-REVIEW.md records both CLEAN at `e8cadd3aa`; the diff `e8cadd3aa..HEAD` changes only planning files. The re-dump is a post-merge step. |
| SC-5 | Every gate goes RED first, then GREEN, recorded verbatim in the SUMMARY | VERIFIED | Pre-fix RED, all 14 twins RED with their own arm named, unedited bytes GREEN, all re-run by the verifier; the SUMMARY now carries each edit and RED line. Twins edit scratch copies, so the tree never needs restoring. |

**Score:** 5/5

## The judgement calls

**SC-1 and `bridge_outcomes`.** Read as met. The criterion covers the derivatives the plan names, and the plan names as erased the derived rows, the per-key series and the holdings. `bridge_outcomes` holds per-decision 30/90/180-day figures, not the curve. `check-gdpr-export-coverage.ts` already recorded it PRESERVE-cross-party before this phase, and `bridge_outcomes_allocated_at_check` (read in `baseline.sql`) would reject an UPDATE of a row older than 365 days and abort the erasure. This reading is narrower than "every figure computed from the book is gone": CONTEXT A-1 itself calls these figures second-hand book data. Keeping them is a founder decision that has not been taken (assumption A-1). It is recorded only in CONTEXT.

**Export bundles.** `POST /api/account/export` stores a JSON bundle, which includes `allocator_equity_derived`, in the `gdpr-exports` bucket. An erasure does not remove it (the route removes an object only when signing fails; no other removal was found in the migrations or the route). It is now booked as `[303-EXPORT-BUNDLES-SURVIVE-ERASURE]`.

**SC-3 and the extra statements.** Met in intent: a faithful re-base that only adds erasure deletes for the subject. It is not literally "the one deletion". Two of the three statements delete `scenarios`, which is user-authored data and not a book derivative, and an erasure is one-way. The addition was approved by the coordinator, not by the founder, and the CONTEXT amendment and SUMMARY record it. The migration also adds an insert trigger on two tables that the roadmap goal does not mention. ROADMAP SC-3 now carries a dated correction from the coordinator that says this. It records the deviation; it is not a founder approval, so the founder should be told that erasing a user now deletes their saved scenarios.

## Required Artifacts and Links

| Artifact | Status | Details |
|---|---|---|
| Migration 20261222230000 | VERIFIED | Function re-base, trigger function, two triggers, catalogue verify block; applied last in the gate's RED-UNDER-SETUP, so CI and the lanes run it |
| Down file | VERIFIED (static) | Its `sanitize_user` body is byte-equal to the 20261221120000 extract; not executed |
| Function snapshots | VERIFIED | `npm run schema:functions:check` exit 0 |
| Tombstone gate (64 to 77 arms) | VERIFIED | Floors moved to match; census tests pass |
| Export hook and manifest | VERIFIED | Hook exit 0; on a scratch copy without the migration it exits 1 naming `allocator_equity_derived`, `scenarios`, `scenario_shares` |

The trigger's marker, `banned_until = '9999-12-31'`, is written only by `sanitize_user` in the migrations and `src/`. The data path is real: SQL only, no rendered surface.

**Prohibition** (no delete or update of a PRESERVE table): VERIFIED by observation. With statement triggers that raise when `sanitize_user` touches `bridge_outcomes` or `contact_requests`, the whole gate stays GREEN; a copy of the migration with such a DELETE goes RED for each table. `audit_log` is not on the lane; by reading the diff, the new statements do not touch it. No permanent gate arm holds the `bridge_outcomes` half.

## Checks run by the verifier

| Command | Result |
|---|---|
| `node scripts/mutation-runner/run.mjs --file supabase/tests/test_key_lifecycle_tombstone.sql` | arms 77/77/0, biting 77, no defects (exit 2 is the narrowed mode) |
| `check-gdpr-export-coverage.ts`, `schema:functions:check`, `lint-sql-gates`, `lint-app-guc`, `lint-migration-data-dependence`, `lint-migration-role-switch`, `baseline-content-drift-check` | all exit 0; drift check: compared 161, findings 0 |
| vitest, the seven census and hook files | 7 files, 1342 tests passed |
| Migration verify block on three neutered copies | RED each time: trigger missing, anon grant, wrong `search_path` |

Not run: the full mutation corpus, the local-stack lane (`sql-tests`, the live `sanitize-user.test.ts`), and the two-session interleavings in the SUMMARY's write-back table. The gate holds the lock's presence and strength, not the two-session wait. No remote database was contacted, so the SUMMARY's PROD readings are unchecked.

**Requirements:** PROOF-01 is SC-5 (met). **Debt markers:** none added outside `.planning`.

## Warnings for the routed findings (pre-existing, outside the five criteria)

- **`[303-DELETED-NAME-SKIPS-ERASURE]`.** Reproduced on the lane: a user whose display name is `[deleted]` gets `false` from `sanitize_user`, and afterwards still has 1 key, 1 daily-return row and 1 holdings row (derived rows 0). For that subject the per-key derivatives survive.
- **`[303-ERASURE-MATCH-CANDIDATE-FK]`.** Read in `baseline.sql`, not run: `match_decisions.candidate_id` references `match_candidates` with no ON DELETE, so `DELETE FROM match_batches` can raise 23503 and abort the whole erasure, curve included.
- **`[303-ERASED-TOKEN-OUTLIVES-ERASURE]`.** An unexpired access token can still write tables whose policy checks `auth.uid()` only.

## Post-merge steps

1. Confirm VAC-04 on the PR reports the same PROD hash as the `prod-body-ack` pragma.
2. After `apply-test` and the PROD apply, confirm both triggers and the function body on PROD, marker query first.
3. Re-check that no profile was erased before the apply; if one was, call `sanitize_user` on it again to remove leftover rows.
4. Re-dump `supabase/schema/baseline.sql`, regenerate `baseline-carried-migrations.txt` in the same commit, and delete the `drop_erased_allocator_write` row of `NAME_SET_RATCHET`.
5. At ship: VERSION, `package.json` and CHANGELOG are not in the diff yet, and the ship branch must carry the TODOS.md entries.

## Records update 2026-12-23 (after this report; verdict unchanged)

- #1580 merged as `6a772e2c8`, v0.133.162.35. Step 5 above is met: VERSION, `package.json`, the CHANGELOG entry and the four `TODOS.md` entries are on main, and the wrong sentence in `[303-EXPORT-BUNDLES-SURVIVE-ERASURE]` was corrected before the merge.
- **Founder ruling, 2026-12-23, question dialog: "Yes, delete and merge (Recommended)".** Erasing a user also deletes their saved scenarios, their shared links stop, and the one-file exception in the frozen-spine test is accepted. This settles the approval that "SC-3 and the extra statements" said was missing. `bridge_outcomes` was not part of the question.
- **Steps 2 and 3, PROD readings taken by the main session after the apply (not repeated here):** migration 20261222230000 is in the ledger; `md5(prosrc)` is `80f6cc0dbd329868477fe31c57fb4a1a` for `sanitize_user` and `a27a24daec15bbd13a0780c875a9a4b9` for `drop_erased_allocator_write`; both triggers are enabled; 0 erased accounts, so no backfill. Both values equal the md5 of the function bodies in the migration file on main, computed here.
- **Step 4, SC-4's second half:** the re-dump is on main as `93ea37ede` (v0.133.162.36, Supabase Migrate run `51186297921`), and the `drop_erased_allocator_write` row of `NAME_SET_RATCHET` is deleted in the records PR that carries this note.
- **OPEN:** that `allocator_equity_derived` still takes writes with the trigger in place. The main session reads this on PROD after the next nightly compose (after 02:25Z on 2026-12-23). No result is recorded here.
- **CLOSED 2026-12-23 (by record):** the main session read PROD between 02:15Z and 02:20Z on 2026-12-23. All 83 nightly jobs were done with 0 failed, and `allocator_equity_derived` was written that night with the trigger in place. The reading was not repeated when this line was added on 2026-12-30.

## Checked again 2027-01-02, on main at `504018bec`

The closure still holds. `sanitize_user` was replaced since by Phase 305 (`20261224058000`); the new body still deletes the subject's `scenarios` and `allocator_equity_derived` rows, on a repeat call too, and `drop_erased_allocator_write` is unchanged. Criterion 3 compares the migration this phase shipped and is not about later bodies. The gate file passes with every arm biting.

## Appendix: RED lines from the verifier's run

Command per case: `bash scripts/pg-lane/run.sh --workdir <tmp> --apply <RED-UNDER-SETUP list, with the edited migration copy> [--post-apply <twin sql>] --gate supabase/tests/test_key_lifecycle_tombstone.sql`. Each neuter is the arm's `RED-UNDER-M` line in the gate, applied to a scratch copy. GREEN on unedited bytes: `NOTICE:  00000: ALL 77 ARMS EXECUTED`.

```
pre-fix  ERROR:  P0001: TEST FAILED (KD-SANITIZE-DERIVED): sanitize_user did not erase the subject's derived equity curve (derived rows before the erasure 4 expected 4, sanitize raised none (none) and returned true, equity_curve rows left 1 expected 0).

TEST FAILED (KD-SANITIZE-HOLDINGS): sanitize_user did not erase a user whose live key has a holdings row (raised 23503 (update or delete on table "api_keys" violates foreign key constraint "allocator_holdings_api_key_id_fkey" on table "allocator_holdings"), returned NULL, key rows left 2 expected 0, holdings left 1 expected 0). allocator_holdings.api_key_id is ON DELETE RESTRICT, so the holdings must go before the keys.
TEST FAILED (KD-LIFECYCLE-KEEPS-DERIVED): a disconnect or a reconnect outside an erasure changed the owner's allocator_equity_derived rows, or did not run (disconnect answer {"msg": null, "ret": true, "sqlstate": null}, reconnect answer {"msg": null, "sqlstate": null}, reconnected rows 1 expected 1, derived before equity_curve {"curve": []} 2026-12-22 23:37:29.870558+02; key_inputs:81187c51-d9e9-435a-a6a1-0da2d2f99552 {} 2026-12-22 23:37:29.870558+02, after the disconnect none, after the reconnect none).
TEST FAILED (KD-SANITIZE-DERIVED): sanitize_user did not erase the subject's derived equity curve (derived rows before the erasure 4 expected 4, sanitize raised none (none) and returned true, equity_curve rows left 1 expected 0).
TEST FAILED (KD-SANITIZE-DERIVED-FAMILIES): a stored derivative of the subject's book survived sanitize_user (derived kinds left: kd_future_family, key_inputs:c303d7c0-34ab-4bd3-9a95-edc6477a0217, key_inputs:e325dfee-6a9b-4599-885e-6ddf80ae7cec expected none, first key history csv=0 marks=0 flow=0 clock=0 hold=0 curve=0 inputs=1, second key history csv=0 marks=0 flow=0 clock=0 hold=0 curve=0 inputs=1, expected all zero).
TEST FAILED (KD-SANITIZE-DERIVED-CONTROL): erasing one user changed another allocator's book (control derived rows 0 expected 3, before csv=1 marks=1 flow=1 clock=1 hold=1 curve=1 inputs=1 equity_curve {"curve": []} 2026-12-22 23:37:43.520156+02; kd_future_family {} 2026-12-22 23:37:43.520156+02; key_inputs:31e01cb3-b5b9-4091-bf37-6de674f2fe73 {} 2026-12-22 23:37:43.520156+02, after csv=1 marks=1 flow=1 clock=1 hold=1 curve=0 inputs=0 none).
TEST FAILED (KD-ERASED-WRITE-DROPPED): a write for an erased user was kept, or a live allocator's write was dropped (erased user rows 1 expected 0, live allocator rows written 1 expected 1).
TEST FAILED (KD-ERASED-WRITE-LIVE-NAME): the derived write of a live user whose display name is [deleted] was dropped (rows 0 expected 1).
TEST FAILED (KD-ERASED-WRITE-RENAMED): an erased user who renamed themselves was written for again (rows 1 expected 0).
TEST FAILED (KD-ERASED-WRITE-LOCK): a derived write did not lock its owner's profiles row, so an open write can outlive an erasure (xmax before 0 expected 0, after 0 expected non-zero, bodies that say FOR SHARE 0 expected 1).
TEST FAILED (KD-SANITIZE-REPEAT): a second sanitize_user did not remove a derived row left after the first (rows before 1 expected 1, returned false expected false, rows after 1 expected 0).
TEST FAILED (KD-SANITIZE-SCENARIOS): an erased user's scenario or its share link survived sanitize_user (link resolved before 1 expected 1, returned true, link resolves after 1 expected 0, scenario and share rows left 2 expected 0).
TEST FAILED (KD-SANITIZE-SCENARIOS-CONTROL): erasing one user broke another user's scenario share link (resolves 0 expected 1).
TEST FAILED (KD-ERASED-SCENARIO-DROPPED): an erased user could save a scenario, or a live user could not (erased user rows 1 expected 0, live user rows 1 expected 1).
TEST FAILED (KD-SANITIZE-REPEAT-SCENARIOS): a second sanitize_user left a scenario share link working (resolved before 1 expected 1, returned false expected false, resolves after 1 expected 0).
```

---

_Verifier: Claude (gsd-verifier)_
