---
phase: 305-accesslock-nobody-can-read-or-change-another-user-s-data-thr
verified: 2026-12-24T08:35:39Z
status: gaps_found
score: 11/14 must-haves verified
verified_at_sha: 649571f9fa920516ac807e7afd561c0fd1a99ec3
drift_subjects:
  - supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql
  - supabase/migrations/20261223010000_tighten_direct_database_access.sql
  - supabase/migrations/20261223030000_profiles_and_strategy_references.sql
  - supabase/migrations/20261223040000_clear_stored_credential_copies.sql
  - supabase/migrations/20261223050000_founder_intro_names_its_kind.sql
  - supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql
  - supabase/migrations/20261224056020_approval_before_strategy_and_share.sql
  - supabase/migrations/20261224056030_no_client_upload_to_storage.sql
  - supabase/migrations/20261224056040_approval_names_the_review_it_saw.sql
  - supabase/migrations/20261224056600_intro_requests_written_by_the_server.sql
  - supabase/migrations/20261224056700_internal_columns_and_unused_rules.sql
  - supabase/migrations/20261224056800_upload_keeps_its_label.sql
  - supabase/migrations/20261224056900_intro_request_reads.sql
  - supabase/tests/test_direct_database_access.sql
  - supabase/tests/test_profiles_and_strategy_references.sql
  - supabase/tests/test_key_lifecycle_tombstone.sql
  - supabase/tests/test_strategy_owner_limits.sql
  - supabase/tests/test_internal_columns_and_unused_rules.sql
  - supabase/tests/test_contact_requests_insert_intro_authz.sql
  - supabase/tests/test_get_published_trust_signals.sql
  - src/app/api/intro/route.ts
  - src/app/api/intro-response/route.ts
  - src/app/api/admin/intro-request/route.ts
  - src/app/api/admin/strategy-review/route.ts
  - src/app/api/match/decisions/holding/route.ts
  - src/lib/constants.ts
  - analytics-service/routers/process_key.py
  - analytics-service/services/ingestion/long_fetch.py
  - analytics-service/requirements.txt
  - package-lock.json
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "SC5: a strategy that is neither published nor the caller's own cannot be added to a portfolio or an outcome record; existing rows stay"
    status: partial
    reason: "The guard is live on both tables. The criterion does not name strategies the caller was introduced to, and the final rule for them belongs to plan 04."
    artifacts:
      - path: "supabase/migrations/20261223030000_profiles_and_strategy_references.sql"
        issue: "guard_strategy_reference() gets its final text in plan 04"
    missing:
      - "20261224058500 of plan 04, after founder approval 3"
      - "The introduction case named in the criterion, or an accepted override"
  - truth: "SC6: erasing a user or deleting a key leaves no stored credential copy behind"
    status: partial
    reason: "Live for every copy whose strategy still uses the key when the key or the user goes. The latest sanitize_user (20261222230000) does not clear a copy whose strategy no longer has a key. That statement is part of plan 04."
    artifacts:
      - path: "supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql"
        issue: "The latest sanitize_user has no statement for strategy_verifications.encrypted_credentials"
    missing:
      - "20261224058000 of plan 04, after founder approval 1"
  - truth: "Plan 04: an erasure removes the sign-in identity and leaves no personal text, on the first and on a repeat call"
    status: failed
    reason: "Built and reviewed, not merged. #1602 is an open draft whose pushed head is outdated."
    artifacts:
      - path: "supabase/migrations/20261224058000_sanitize_user_erases_identity_and_text.sql"
        issue: "Not on main"
      - path: "supabase/tests/test_sanitize_user_personal_text.sql"
        issue: "Not on main"
    missing:
      - "The three founder approvals named in 305-04-PLAN.md"
      - "Re-base on current main, both database reviewers on the final text, merge, apply and a PROD catalogue read"
---

# Phase 305: ACCESSLOCK Verification Report

**Phase goal:** A person who talks to the database API directly, signed in or not, reads and changes only what the product already shows them or lets them do. The product itself behaves as before.
**Verified:** 2026-12-24
**Status:** gaps_found
**Re-verification:** No, initial verification

This report judges the seven success criteria and the plans' own truths. It does not certify the goal sentence as a whole, because the phase is still open: plan 04 (#1602) waits for three founder approvals, and the phase does not close without it.

Functions and policies were read in their latest definition across `supabase/migrations`, and compared with `supabase/schema/functions` and the committed dump.

## Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Daily positions are read by the owner only; server-only functions by the service role only | VERIFIED | `20261223010000`: owner-only policy, `anon` holds nothing on the table, EXECUTE revoked on the four functions. No later migration touches them. The dump of main shows the same policy and grants. Arms FN-*, PS-ANON, PS-OTHER, PS-OWNER |
| 2 | A new function is not granted by default, and CI fails on an unlisted one | VERIFIED, with a recorded limit | The default grants to both client roles are gone from the dump. CENSUS-ANON and CENSUS-AUTH compare the callable functions with a list; `sql-tests` is a strict row of the `frontend` aggregator. Limit (D-09): PostgreSQL's own grant to PUBLIC stays, and the list covers functions that run with their owner's rights. One that runs with the caller's own rights is not listed |
| 3 | An intro request is changed only through the server routes | VERIFIED | No client role holds INSERT (`20261224056600`) or UPDATE (`20261223010000`) on any column, and no policy admits a DELETE. `/api/intro`, `/api/intro-response` and `/api/admin/intro-request` write with the service role after their own checks. Arms CR-INSERT, CR-UPDATE, CR-KEEP |
| 4 | A profile is read by its owner and by the manager who received the person's request; a visitor reads none | VERIFIED | `20261223030000` leaves one read policy, for signed-in users only. The public view runs with the caller's rights. Arms PR-ANON-ROW, PR-ANON-COL, PR-STRANGER, PR-SELF, PR-REQUESTER, PR-NOT-BACK |
| 5 | A strategy that is neither published nor the caller's own cannot be added to a portfolio or outcome | PARTIAL | See gap 1. Live: one guard on both tables, for a new row and for a changed strategy, seven REF-* arms. No statement touches existing rows. Waits: the final rule for introductions |
| 6 | Erasing a user or deleting a key leaves no stored credential copy | PARTIAL | See gap 2 and the table below |
| 7 | The dependency upgrades with published advisories are in | VERIFIED | anyio 4.14.2, pillow 13.0.0, vite 8.3.7, es-toolkit 1.53.1; rpyc unchanged. `npm audit --omit=dev --audit-level=high` was run again and exits 0. pillow 13.0.0 is the newest release and keeps one medium advisory without a fixed version, in a module our code does not use; the CHANGELOG says so |

### Criterion 6, part by part

| Part | State | Evidence |
|---|---|---|
| The key row's own credentials go when the key is deleted | Live | `_tombstone_api_key` clears all five columns, and a table CHECK refuses a deleted row that holds one |
| The copy goes when a strategy stops using a key, by replacement, member removal or removal of the key row | Live | Two triggers of `20261223040000`; arms KD-CREDS-REPLACED, KD-CREDS-MEMBER, KD-CREDS-DELETE |
| Erasing a user clears the copies of strategies that still use a key | Live | `sanitize_user` deletes the user's keys, and the foreign keys fire the same two triggers |
| No service writes a new copy | Live | No caller of `transition_strategy_verification` sends one, and the response field is always empty |
| No client role reads a copy | Live | Column grant removed; arm KD-CREDS-ACL |
| Erasing a user clears a copy whose strategy has no key any more | Waits for plan 04 | Absent from the latest `sanitize_user` (`20261222230000`) |

Whether a row still holds a copy from before the change is a question about stored data. Code cannot answer it.

## Other truths from the plans

| Truth | Status | Evidence |
|---|---|---|
| Public strategy reads carry no internal column (02) | VERIFIED | `STRATEGY_PUBLIC_COLUMNS_ARR`; `anon-strategies-projection.test.ts` run: 55 passed |
| A strategy keeps what it was reviewed with while published or in review (05) | VERIFIED | `20261224056010`; LOCK-* and KEEP-* arms |
| A review decision applies to the version and figures the reviewer saw (05) | VERIFIED | `20261224056040` and the version filter in the review route; VERSION-* arms; route tests run: 115 passed |
| Internal strategy and analytics columns, and the admin's note on an intro request, are read by the server only (04, 05) | VERIFIED | `20261224056700`, `20261224056900`; arms COLS-STRATEGY, COLS-ANALYTICS, COLS-SERVER, CR-NOTE |
| A strategy that began as an uploaded file keeps its upload label (05) | VERIFIED | `20261224056800`, a table trigger for every writer; arms in `test_get_published_trust_signals.sql` |
| An allocator with a decision made from the match queue can be erased (04) | VERIFIED | Shipped earlier than plan 04: `20261223050000` sets the link to ON DELETE SET NULL; arm INTRO-CANDIDATE |
| An erasure removes the sign-in identity and leaves no personal text (04) | FAILED | See gap 3 |

**Score:** 11 of 14 verified, 2 partial, 1 failed.

## After this verification

`20261224057100` (#1676) came later. It limits the signed-in reads of an intro request to the seven columns the app uses. The arm CR-COLUMNS replaces CR-NOTE. The verdict above was not issued again for it.

## Evidence that was given, not measured here

- PROD catalogue reads after `20261224056600`, `056700`, `056800` and `056900`, done by the coordinator, passed.

## Checks run for this report

| Check | Result |
|---|---|
| Checks of #1673 on its head | 33 of 33 passed, among them `sql-tests` and `sql-mutation` (`ARMS_FLOOR` 1503, `WAIVED_CEILING` 0) |
| Shipped PRs of plans 01, 02, 03 and 05 | All merged |
| TEST and PROD apply jobs at the verified commit | Both succeeded |
| `src/app/api/intro/route.test.ts` | 36 passed |
| `src/lib/anon-strategies-projection.test.ts` | 55 passed |
| `src/app/api/admin/strategy-review/route.test.ts` | 115 passed |
| `/api/trades/upload` | Route is gone |
| Unreferenced debt markers in the lines this phase added | None |

## Requirements coverage

| Requirement | Status | Note |
|---|---|---|
| ACCESS-01 | OPEN | Partly met; closes with plan 04. The id is named in the ROADMAP and the plans, and `.planning/REQUIREMENTS.md` has no entry for it |

## Decisions for the founder

1. The three approvals in `305-04-PLAN.md`.
2. Criterion 5: name the introduction case in the criterion, or accept it as an override.
3. Founder question 4 in `305-CONTEXT.md`: which fields a person's own data export contains. It holds up no migration.

## Gaps summary

Four of five plans are live and hold up in the code. All three gaps lead to plan 04: its erasure migration closes gaps 2 and 3, and its reference rule closes the open part of gap 1. No gap needs new work outside plan 04, except the wording of criterion 5.

---

_Verifier: Claude (gsd-verifier)_
