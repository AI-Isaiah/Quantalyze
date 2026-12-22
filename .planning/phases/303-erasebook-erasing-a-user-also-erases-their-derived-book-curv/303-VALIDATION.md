---
phase: "303"
slug: "erasebook-erasing-a-user-also-erases-their-derived-book-curv"
status: approved
nyquist_compliant: true
wave_0_complete: true
created: "2026-12-22"
---

# Phase 303 - Validation Strategy

| Criterion | Behaviour | Test type | Automated command |
|---|---|---|---|
| SC-1 | no derived row of the subject survives sanitize_user, any family; another allocator's rows stay | SQL gate arms KD-SANITIZE-DERIVED, -FAMILIES, -CONTROL | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_key_lifecycle_tombstone.sql` |
| SC-2 | disconnect, reconnect and delete keep the curve | arms KD-LIFECYCLE-KEEPS-DERIVED, KD-HISTORY-KEPT, KD-NO-LAST-KEY-WIPE | same |
| SC-3 | body equals the shipped one plus one deletion | body diff | recorded in 303-01-SUMMARY.md |
| SC-4 | both SQL reviewers clean | review | 303-REVIEW.md |
| SC-5 | every gate goes RED first | mutation runner twins | same as SC-1 |

Sampling: the narrowed runner after each SQL edit; touched vitest files after each census edit; the full corpus in CI.
