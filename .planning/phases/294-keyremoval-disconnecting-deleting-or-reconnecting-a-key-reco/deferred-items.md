# Phase 294 deferred items (out of scope for the plan that found them)

## From plan 02 (tombstone delete)

### D-02-1. `sanitize_user` raises 23503 for any user whose key has an `allocator_holdings` row (pre-existing, measured)

- **Measured** 2026-12-20 on the pg-lane and on the local Supabase stack, at the plan 02 head, before any tombstone is involved: seed a LIVE key plus one `allocator_holdings` row for it, call `public.sanitize_user(<user>)`. It raises `23503` (`update or delete on table "api_keys" violates foreign key constraint "allocator_holdings_api_key_id_fkey"`), the key stays, nothing is erased.
- **Cause:** `sanitize_user` (newest body `20261201150000_sanitize_user_finite_ban.sql`) runs `DELETE FROM api_keys WHERE user_id = p_user_id` with no `allocator_holdings` delete ahead of it, and the holdings foreign key on `api_key_id` is `ON DELETE RESTRICT`. The comment in the function that says it deletes "the subject's records for all four owner keys before api_keys" is about `compute_job_attempt_failures` only. `DELETE FROM auth.users` does not have the problem (the holdings go with the allocator).
- **Why it matters here:** plan 02's must-have truth says `sanitize_user` removes a tombstone "with its holdings, history and marks". That cannot hold while this stands, for a tombstone or a live key. `KD-ERASURE-SANITIZE` therefore seeds history, marks, prices and readings but NO holdings row, and says so in its header; `KD-ERASURE-AUTH` seeds holdings and passes.
- **Not fixed by plan 02:** rewriting a GDPR erasure function is outside the plan's files and needs a VAC-04 `prod-body-ack`, a regenerated `supabase/schema/functions/sanitize_user.sql` and a founder-visible decision. The one-line fix is a `DELETE FROM allocator_holdings WHERE allocator_id = p_user_id` ahead of the api_keys delete, in this phase's migration (re-based on `20261201150000`) or its own phase. **Decision needed.**

### D-02-2. `sanitize_user` leaves the user's `allocator_equity_derived` rows (pre-existing, measured)

- Measured on the local stack: after `sanitize_user` the user's `equity_curve` and `key_inputs:<key id>` rows are still there (they cascade from `auth.users` only). Before plan 02 a hard delete of the last key wiped them; a tombstone keeps them by design (P-10), so after plan 02 they outlive both the key delete and `sanitize_user`, and only the `auth.users` delete removes them. Whether a sanitised (anonymised, not deleted) account may keep its derived curve is a GDPR call for the founder; plan 02 does not decide it and the sanitize arm does not seed or assert those rows.
