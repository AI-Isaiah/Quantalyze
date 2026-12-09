---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
status: secured
audited_at_sha: 91cc10ab7
threats_total: 45
threats_open: 0
asvs_level: 2
migrations: none
auditor: gsd-security-auditor (Sonnet, high)
audited: 2026-12-09
---

# Phase 277 security audit

**Verdict: SECURED.** All 45 threat-register rows across the 16 plans are CLOSED, including the accepted ones: T-277-16, T-277-24 and T-277-SC. Each was checked by reading the code and the diff `4001a44b2..91cc10ab7`. No tests were re-run in the audit. The phase has no migrations, so there is no RLS or DDL surface to audit.

## Per-threat summary

| Threats | Mitigation | Status |
|---|---|---|
| T-277-05, T-277-06 | `read-all-pages.ts`: the `maxPages` ceiling returns an error. A failed, null or non-increasing page returns `data: null` and never a prefix. | CLOSED |
| T-277-04 | `fake_postgrest.py` keeps PostgREST's order of operations and an exact count | CLOSED |
| T-277-01, -02, -03, -07, -08, -28, -32 | Census judge: closed class set, UNKNOWN CLASS, NOT LEDGERABLE, STALE, VACUOUS floor, PS refused on time-driven tables, no pending mechanism | CLOSED |
| T-277-29, -30, -31, -33 | ENTRY_COUNT pinned at 82 (ts) and 49 (py). The ledger history holds only phase-277 commits. | CLOSED |
| T-277-09 to T-277-14 | Python reads use `paginated_select` on a total order, with predicates kept on every page. `_load_db_fills` has a 50-page ceiling. The match batch clamp is 999. | CLOSED |
| T-277-15, T-277-17 | Cron routes return stable error codes. Cleanup uses `delete({count:"exact"})`; a null count returns 500. | CLOSED |
| T-277-16, T-277-24, T-277-SC | Accepted risks, bounded as declared; no manifest or lockfile change | CLOSED (accept) |
| T-277-18, -19, -34 | Anon reads: only `id` is added, `withPublishedOnly` on every page, the existing failure paths are kept | CLOSED |
| T-277-20, T-277-21 | GDPR: paged reads up to the caps, truncation flags taken from the helper, total order. The audit export is capped at 10,000 rows with its limiter kept. | CLOSED |
| T-277-22, -23, -25, -26, -27 | Scoping: the audit export uses the user-scoped client (RLS). GDPR pages carry the subject filter on every page. Admin guards run before the admin client. The fail-closed paths are kept. | CLOSED |

## Other checks

- **Authorization regressions:** none.
- **Information leaks:** none new. `X-Export-Truncated` is a constant, the cron codes are stable, and raw error text goes to server logs only.
- **Unbounded loops:** none. TS uses `maxPages` (default 100). Python uses `hard_cap_pages` (default 1000).
- **Secrets, PROD ids and home paths in added lines:** none.

## Residual risks (recorded, not blocking)

- **W-1 (MEDIUM-LOW, on T-277-21):** GDPR export heap.
  - The 50,000-row per-table cap is now reachable; PostgREST's 1000-row cap used to keep it dormant.
  - The fix in flight bounds the later indirect chunks to rows that displace kept ones. The peak per spec is still about cap plus one chunk read, with 10 specs fetched concurrently.
  - Exposure: the export is self-service, limited to 1 per day per authenticated user, and needs at least 50,000 rows in one table.
  - Follow-up if Vercel memory is tight: measure the worst-case heap, then lower the concurrency for indirect specs or add an early byte budget.
- **W-2 (LOW):** `paginated_select` callers without `hard_cap_pages` can hold up to 1,000,000 rows, for example `_fetch_fills` and the `cron_sync` api_keys read. Overflow still fails loud.
- **W-3 (INFO, pre-existing):** `paginated_select` stops on a short page, which is correct only while the server `max_rows` is at least 1000 (it is 1000 locally and hosted).
- **W-4 (INFO):** the cron sweeps fail closed above 100,000 candidates (the default `maxPages`).
