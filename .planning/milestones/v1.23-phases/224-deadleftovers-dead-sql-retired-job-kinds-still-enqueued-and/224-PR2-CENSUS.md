# Phase 224 PR-2 census (orchestrator, Supabase MCP, 2026-11-28)

Marker query first on each database. Names and counts only: no host, project ref, key, cron command text or view definition.
Regex for Q2-Q4: `\m(get_admin_compute_jobs|backfill_api_keys_history_reconstructed_at|allocator_trade_reads|allocator_trade_read_windows|history_reconstructed_at|history_reconstruct_attempts|compute_analytics)\M`, over the FULL text.

| Query | TEST | PROD |
|---|---|---|
| marker | names TEST | names PRODUCTION |
| Q1 `pg_proc` overloads in `public` | `backfill_api_keys_history_reconstructed_at()`; `get_admin_compute_jobs(p_limit integer, p_offset integer, p_status text, p_kind text, p_exchange text)` | same two, same signatures |
| Q2 `cron.job` hits (jobid, jobname) | none | none |
| Q3 `pg_proc.prosrc` hits in `public` | `_enqueue_compute_job_internal` (both overloads: the expected Phase 106 `compute_analytics` guard); `backfill_api_keys_history_reconstructed_at` (dropped in PR-2) | same |
| Q4 `pg_views` hits | none | none |
| Q5 `compute_jobs` kind `compute_analytics` | total 0, non-terminal 0, days with a created row in the last 90: 0 | total 0, non-terminal 0, days in last 90: 0 |
| Q6 trade-read tables | `allocator_trade_reads` 0, `allocator_trade_read_windows` 0 | 0, 0 |
| Q7 ledger tip `max(version)` | 20261128120000 | 20261128120000 |
| Q8 (INT-01) `strategy_analytics.computation_error ILIKE '%contact support%'` | 0 rows | 0 rows |

Verdict: no HALT condition (Q1 shows only the expected signatures, Q2/Q4 no hits, Q3 only the expected guard and the function PR-2 drops, Q5 no row). Q5 and Q8 are re-taken immediately before PR-2 merges. PR-2's migration timestamp must sort after 20261128120000 and after every migration on open PR branches at that time.
