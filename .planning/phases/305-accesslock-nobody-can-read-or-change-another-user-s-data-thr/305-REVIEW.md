# Phase 305 review record

## PR-1 (#1586)

| Reviewer | Result |
|---|---|
| migration-reviewer | clean, re-confirmed on the final migration text |
| rls-policy-auditor | clean, re-confirmed on the final migration text |
| silent-failure-hunter | 1 MEDIUM: the arm on intro request updates was too narrow. Fixed |
| gsd-code-reviewer | 2 MEDIUM, both CHANGELOG wording. Fixed |

The last commit (test pins, one stale ratchet row removed) changed no migration and had no second code review.

### Accepted, not booked in TODOS.md

- **`get_shared_scenario(text)` keeps its grant to `authenticated`.** Low risk: it needs the hash of a secret token, its only caller uses the admin client, and the founder's frozen-spine exception covered one file only. If the frozen spine is unfrozen for another reason, the revoke can go along with it.
- CLOSED by 20261224056600: an intro request, with its portfolio snapshot fields, is written by the server only.
- CLOSED by 20261224056600: no client role holds INSERT on `contact_requests`.
- `phase19_soak_status` answers a visitor with an aggregate. LOW.
- The function census in the gate reads who can call a function, not whether the function still checks its caller.

## PR-2 (#1596)

| Reviewer | Result |
|---|---|
| migration-reviewer | 2 MEDIUM, fixed. Clean on the final text (518a1c533) |
| rls-policy-auditor | clean on the final text (518a1c533) |
| silent-failure-hunter | 1 MEDIUM: a late job could store a credential copy again. Fixed by removing the two writers |
| gsd-code-reviewer | 1 HIGH (trigger order), 2 MEDIUM. Fixed, clean |

After those reviews the `sanitize_user` change moved to the follow-up (coordinator decision), so PR-2 needs no exception. Both database reviewers read the reduced text.

- LOW: until the follow-up is live, an erasure does not clear a credential copy whose strategy no longer has a key. PROD held none on 2026-12-23.

## PR-3 (#1592)

gsd-code-reviewer: clean.

## Follow-up (#1602), OPEN

Not merged. It waits for three founder approvals, see plan 04. The round 2 HIGH about the match candidate link was fixed separately in 0.133.162.53.

| Reviewer | Result |
|---|---|
| migration-reviewer | round 1: 1 HIGH, 3 MEDIUM. Round 2: 1 HIGH (erasure refused by the match candidate foreign key, older than this phase). All fixed. Round 3: SQL clean, one stale generated file, regenerated and confirmed with `dump-sql-functions.ts --check` |
| rls-policy-auditor | round 1: the same four. Round 2: 1 MEDIUM (gate seeds too weak). Fixed, clean |
| silent-failure-hunter | 1 MEDIUM: a failed export-file removal closed the request. Fixed, clean |
| gsd-code-reviewer | 1 MEDIUM, test only: one case could pass on another case's call. Fixed, each case seen red |

After the last review: one arm of the gate lost a flagged addition (lint R3), and a second test suite gained a storage mock. No migration changed.

### LOW, not booked in TODOS.md

- Two people with the same display name: erasing one blanks the other's intro-email log subject.
- The admin decision route does not check that a match candidate belongs to the named allocator. It no longer blocks an erasure (0.133.162.53).
- `signOut` in the approve route is called with a user id where the library takes a token, so it probably always ends in its warning. The erasure deletes the sessions itself.
- No seed pins the restriction of the name match to the two intro email types.

Two more low points from this review and one from PR-1 are recorded outside this file until their fix is live.

## Later steps (plan 05)

| Step | Reviews |
|---|---|
| Review version (#1664) | migration-reviewer and rls-policy-auditor clean; code review clean, including the label condition added at the refresh |
| Sync guard (#1660) | first round 1 MEDIUM (a key linked to an upload passed), fixed; clean |
| Intro requests by the server (#1667) | both database reviewers clean |
| Internal columns (#1669) | auditor 1 MEDIUM (an arm was too narrow), fixed; both clean |
| Admin note (#1668) | 2 MEDIUM (a strategy that lost its key showed nothing; the test did not pin the columns), fixed; clean |
| Upload label (#1670) | auditor clean; migration-reviewer 1 MEDIUM (generated snapshot missing), added on the final base |
| Unused upload route (#1672) | read by the coordinator |
| Intro request reads (#1673) | both database reviewers clean |
| Intro request columns (#1676) | from the security check of the whole phase; both database reviewers clean |

### Accepted, not booked in TODOS.md

- Seven archived uploads have no upload label. None has figures from a file; they stay as they are.
- An earlier note said that approving a strategy without a key as an upload, once its job record is deleted after 30 days, gives no new power. That was wrong: the published label could have been the higher one. The label condition in the review route closes it.
- LOW: a census comment in the direct access gate says eleven columns; there are twelve.
- LOW: the test double of the review route ignores the arguments of `.order()`.
- LOW: a finalize on a strategy that the sync guard refuses offers a Retry that cannot succeed. No page leads there.
- LOW: the label rule fires on a change of the label, not on moving a row to another strategy. No code moves one.
- LOW: the owner's own list shows the API check mark for any strategy with a linked key.
- LOW: in the admin note a disconnected key still counts as connected, and an MT5 key without a stored server counts as a match.
- The sync guard reads the strategy and its labels in one query. The unit tests do not run that query against the real API; a live sync after the deploy covers it.
