---
phase: 303-erasebook
audited: 2026-12-22
status: secured
threats_open: 0
asvs_level: 1
block_on: high
---

# Phase 303 - Security

Migration = `supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql`, gate = `supabase/tests/test_key_lifecycle_tombstone.sql`. Audited at c1036a7cd by gsd-security-auditor.

| Threat | Severity | Status | Evidence |
|---|---|---|---|
| T-303-01 curve survives an erasure | high | CLOSED | the delete with no kind filter, and again on a repeat call; KD-SANITIZE-DERIVED, -FAMILIES, KD-SANITIZE-REPEAT |
| T-303-02 another user's rows deleted | high | CLOSED | every delete filters on `p_user_id`; -DERIVED-CONTROL, -SCENARIOS-CONTROL |
| T-303-03 lost SECURITY DEFINER hardening or ACL | high | CLOSED | attributes and `search_path` kept, ACL restated and checked by the verify block; the trigger function has no EXECUTE for API roles |
| T-303-04 a re-base drops a shipped fix | high | CLOSED | 0 removed lines against 20261221120000; KD-SANITIZE-HOLDINGS |
| T-303-05 a late worker write restores the curve | medium | CLOSED | `drop_erased_allocator_write()`; KD-ERASED-WRITE-DROPPED, -LIVE-NAME, -RENAMED, -LOCK |
| T-303-06 a scenario share link outlives the erasure | high | CLOSED | the scenarios delete and the same trigger; the four scenario arms |
| T-303-07 an erased user's unexpired token still writes their own rows | medium | OPEN, not blocking | routed as `[303-ERASED-TOKEN-OUTLIVES-ERASURE]` |
| T-303-SC supply chain | low | ACCEPTED | see below |

## Accepted risks

- T-303-SC: no package is installed by Phase 303 (npm, pip, cargo); no manifest dependency or lockfile changed.

## Limits

- An account named `[deleted]` is read as already erased and gets no ban, so neither the deletes of its keys nor the trigger apply. Older than this phase; `[303-DELETED-NAME-SKIPS-ERASURE]`.
- Lifting the ban of an erased user lifts the trigger.
