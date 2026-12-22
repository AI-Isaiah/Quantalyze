# Phase 303: ERASEBOOK — erasing a user also erases their derived book curve - Context

**Gathered:** 2026-12-22
**Status:** Ready for planning

<domain>
## Phase Boundary

`public.sanitize_user(uuid)` (GDPR Art. 17) erases the subject's derived allocator book with them: every `allocator_equity_derived` row (the per-key derivatives already go with the keys). Outside an erasure nothing changes: a key disconnect, delete or reconnect keeps the history as 294 shipped it (P-10). One migration, one SQL gate extension, no app or worker code. (Widened by the amendment below.) The founder could not be asked during this run; every choice below is a recommended default taken as an ASSUMPTION and listed in the phase report.

</domain>

<decisions>
## Amendment 2026-12-22 (coordinator, four review findings, verified before each change)

This amendment replaces ASSUMPTION A-2's line on scenarios and the section on a late recompute below; both are kept as lineage.

- Late recompute: measured as real (1 row left with two sessions), so the fence ships here instead of being proposed. — **Reversibility:** costly — a trigger on the worker's write path, removable by the down file
- Saved scenarios: real. `profiles` is kept, so no cascade fired, and `get_shared_scenario` checks only `revoked_at`. `sanitize_user` deletes the subject's scenarios; share links cascade. — **Reversibility:** one-way — an erasure cannot be undone
- A repeat call deletes scenarios and derived rows before the already-erased return.
- One design for the fence. After an erasure two parties can still write: the worker (closed), and the erased user with an unexpired access token on every table whose policy checks `auth.uid()` only. Of those only a new scenario has a lasting public effect (a share link) and is closed; the rest is one root cause, the token outliving the erasure, routed as `[303-ERASED-TOKEN-OUTLIVES-ERASURE]`. The marker is `auth.users.banned_until`, which no user can write; the profile name can be changed by the erased user and chosen by a live one.

## Founder ruling 2026-12-23

Asked in the question dialog before the merge, the founder chose "Yes, delete and merge (Recommended)". It covers three points:

- Erasing a user also deletes their saved scenarios.
- Their shared scenario links stop working.
- The Phase 29 frozen-spine test accepts this one migration file by its exact path.

This replaces the "named for a founder decision" line of ASSUMPTION A-2 for `scenarios`. It does not cover ASSUMPTION A-1 (`bridge_outcomes` keeps its 30, 90 and 180 day figures), which stays an assumption.

## Implementation Decisions

### What is erased
- The subject's `allocator_equity_derived` rows go in one statement keyed on `allocator_id` alone, with no `kind` filter: the table holds many row families (measured on PROD 2026-12-22: basis_change, equity_curve, key_inputs, native_unpriced, nav_mark_refusal, read_incomplete; the worker also writes key_capture) and a new family needs no migration, so a kind list would leak the next one. — **Reversibility:** one-way — an erasure cannot be undone; the function change itself can be rolled back by the down file
- ASSUMPTION A-1: `bridge_outcomes` is NOT touched. The 30/90/180-day figures of a holding decision are computed from the allocator's `equity_curve` row (20261102120000) and stored, so they are a second-hand figure from the book. But `scripts/check-gdpr-export-coverage.ts` already records the table as PRESERVE-cross-party under an erasure, and removing the figures is not a plain edit: `bridge_outcomes_allocated_at_check` is re-checked on every UPDATE, so nulling a row older than 365 days raises 23514 and would abort the erasure. Overruling a recorded PRESERVE is the founder's call; it is named, not made. PROD held 0 measured holding outcomes on 2026-12-22. — **Reversibility:** costly — widening later needs a new migration
- The derivatives named as erased, all measured: `allocator_equity_derived` (this phase's one deletion), per-key `csv_daily_returns`, `api_key_nav_marks`, `api_key_flow_prices`, `mt5_server_clock_readings` (cascade from the api_keys delete) and `allocator_holdings` (294's statement). — **Reversibility:** one-way — an erasure cannot be undone
- ASSUMPTION A-2: "the book" is the key-derived allocator book. `portfolio_analytics` and `contact_requests.portfolio_snapshot` are computed from the `portfolios` model, which 20260417110538 decided to ANONYMIZE and PRESERVE; they are not touched. `scenarios` and `scenario_commit_idempotency` are user-authored records, not derived from the book. They are named for a founder decision, not changed. — **Reversibility:** costly — widening later needs a new migration

### A recompute that is queued or running during the erasure
- Measured, reported and NOT fixed here: the worker's upserts are keyed on `auth.users`, which `sanitize_user` keeps, so a late job can write a row back. The brief asks for the smallest fix to be proposed. The phase proves the write-back and the proposed fix on a local lane and leaves the shipping decision to the founder. — **Reversibility:** costly — a trigger on the worker's hot write path auto-applies to PROD

### Decided autonomously
- [Migration shape] Q: "Where does the added statement sit?" → Selected: "right after the holdings delete and before the api_keys delete, so the diff against 20261221120000 has 0 removed lines" — position has no effect on the result
- [Gate] Q: "New gate file or existing one?" → Selected: "extend supabase/tests/test_key_lifecycle_tombstone.sql, which already sets up the real sanitize_user, the derived series, and control users" — tests only
- [Migration checks] Q: "What does the self-verify assert?" → Selected: "catalogue only (one function, argument list, attributes, search_path, ACL), never a body text or a row" — a mutated copy must still apply so the gate can go RED

### Claude's Discretion
Arm names, comment wording, the rollback file's text.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `pg_temp.kd_seed_history(..., p_derived => true)` and `pg_temp.kd_hist` in the tombstone gate seed and read the curve.
- The export hook's SANITIZE_PARITY_ALLOWLIST entry for `allocator_equity_derived` claims a cascade that sanitize_user never fires; the live DELETE replaces it, as 20261124120700 did for `compute_job_attempt_failures`.

### Established Patterns
- PR #1573 (20261222010000) is the closest precedent: one re-based function, the snapshot, the rollback, a prod-body-ack, and every census moved by the new arms.
- `KD-SANITIZE-HOLDINGS` edits the sanitize_user body of 20261221120000. Once a later migration redefines the function that twin stops biting, so it must be re-pointed to the new migration.

### Integration Points
- No delete trigger exists on `allocator_equity_derived` (baseline.sql), so the `quantalyze.sanitize_in_progress` exemption has nothing to exempt for it; the flag still guards the api_keys and profiles triggers.
- The table FORCEs RLS; the function runs as its owner (BYPASSRLS on Supabase), as for its other deletes.

</code_context>

<specifics>
## Specific Ideas

PROD `sanitize_user` body md5 equalled the repo's 20261221120000 body on 2026-12-22 (read-only check), and PROD held 0 erased profiles, so no backfill is needed.

</specifics>

<deferred>
## Deferred Ideas

- Fence the worker's write-back after an erasure (founder decision; smallest fix proposed in the plan SUMMARY).
- What else `sanitize_user` leaves of an erased subject: saved scenarios and their live share links (allowlisted as cascade-erased, but the profiles row is never deleted), Bridge outcome figures and notes, portfolio analytics, intro snapshots, export bundles in the gdpr-exports bucket.

</deferred>
