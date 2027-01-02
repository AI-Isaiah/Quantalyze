# Phase 303: ERASEBOOK - Research

**Researched:** 2026-12-22 (inline, by the phase agent, at origin/main 7c1130220)
**Confidence:** HIGH for everything marked MEASURED

## Newest definition (MEASURED)
Ten migrations define `public.sanitize_user`; the newest is `20261221120000_key_lifecycle_tombstone.sql` (STEP 16). `20261222010000` and `20261222180000` do not name it. PROD's `md5(prosrc)` equals the md5 of that body (`95b57b62b5f2f968f1ad90fbd08d38fc`), so re-basing on the file is re-basing on PROD.

## Stored book derivatives (MEASURED from baseline.sql foreign keys and the writers)
| Table | Holds | Under sanitize_user today | This phase |
|---|---|---|---|
| allocator_equity_derived | equity_curve, key_inputs, key_capture, read_incomplete, nav_mark_refusal, native_unpriced, basis_change rows | SURVIVES: only FK is auth.users, which is updated, never deleted | DELETE by allocator_id |
| csv_daily_returns (per-key axis) | daily returns per key | cascades from api_keys | unchanged |
| api_key_nav_marks, api_key_flow_prices, mt5_server_clock_readings | per-key marks, prices, clock | cascade from api_keys | unchanged |
| allocator_holdings | positions | deleted (294) | unchanged |
| match_batches, match_candidates | scores computed for the allocator | deleted | unchanged |
| bridge_outcomes.delta_* (holding decisions) | account return over 30/90/180 days, computed from equity_curve | SURVIVES, recorded PRESERVE-cross-party | unchanged, founder decision |
| portfolio_analytics, contact_requests.portfolio_snapshot | figures from the `portfolios` model, not the key book | ANONYMIZE / PRESERVE by 20260417110538 | unchanged |

## Triggers (MEASURED)
baseline.sql has no trigger on `allocator_equity_derived`. The table has FORCE RLS; the function's owner bypasses RLS on Supabase, as for `allocator_holdings`.

## A late recompute CAN write back (READ in the worker, to be measured on a lane)
- Queued `derive_allocator_equity`: its compute_jobs row references auth.users, so it survives the erasure. It then finds no key and upserts an `equity_curve` refusal row (no curve, no figure).
- Running `derive_allocator_equity`: re-reads the keys just before the save, so only a commit between that re-read and the upsert writes the real curve back.
- Running `derive_broker_dailies`: `csv_daily_returns` writes now fail on the api_keys foreign key, but `key_inputs:`, `key_capture:`, `read_incomplete:` and `nav_mark_refusal:` upserts have only the auth.users foreign key and succeed.
Smallest full fix: a BEFORE INSERT OR UPDATE trigger on `allocator_equity_derived` that takes the owner's profiles row FOR SHARE and drops the write when `display_name = '[deleted]'`. sanitize_user updates that profiles row before it deletes, so the lock orders the two: a write that got in first is deleted, one that comes later is dropped.

## Pitfalls
1. `KD-SANITIZE-HOLDINGS` edits 20261221120000; with a newer definition in the setup the twin no longer bites. Re-point it.
2. Every census of twinned arms, steps and sentinels moves (list: PR #1573).
3. The export hook's allowlist entry must go in the same change as the live DELETE.

## Validation Architecture
SQL gate `supabase/tests/test_key_lifecycle_tombstone.sql` on the pg-lane mutation runner (RED per twin) and on the local Supabase stack in CI (`sql-tests`); vitest for the censuses and the export hook.
