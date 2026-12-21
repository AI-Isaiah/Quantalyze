---
phase: 289
slug: bookaum
status: verified
audited_at: 2026-12-21T17:38:22Z
audited_at_sha: 19c546cd09c2967e5e5cd31404eb3ab4ef0cef5b
asvs_level: 2
block_on: high
threats_total: 29
threats_closed: 29
threats_open: 0
verdict: SECURED
---

# Phase 289 BOOKAUM - Security Audit

Scope: STRIDE registers of plans 289-01 .. 289-13 (28 distinct `T-289-NN` ids plus the per-plan `T-289-SC`
supply-chain row, counted once). Depth: ASVS L2 (mitigation addresses the vector at the right boundary).
Backend plans 01-04 shipped in PR #1555; their code was re-read here at `19c546cd0`.

Supabase half: `git diff origin/main...HEAD --stat -- supabase` is empty. The UI half adds no migration and no RLS change.
Dependency files (`package.json`, `package-lock.json`, `analytics-service/requirements*`, `pyproject.toml`) are unchanged vs origin/main.

Gates re-run read-only: vitest (aum-breakdown, commit route allocation-aum, AllocatorExchangeManager.aum-terminal, aum-source-census,
queries.my-allocation, add-allocation, dust) 416/416 pass; pytest (test_aum_basis, test_allocator_equity_terminals,
test_aum_venue_oracles, test_allocator_positions_non_ccxt) 201/201 pass.

## Threat Verification

| Threat ID | Category | Severity | Disposition | Status | Evidence |
|-----------|----------|----------|-------------|--------|----------|
| T-289-01 | Tampering (stored figure integrity) | high | mitigate | CLOSED | `analytics-service/services/allocator_equity_compose.py:1158-1170`: `math.isclose(fsum(terminal levels), curve last point, rel_tol=1e-9, abs_tol=1e-6)` else `raise NavReconstructionError`; test `test_terminal_sum_disagreement_raises`, `test_terminal_disagreement_writes_the_refusal_record` (tests/test_allocator_equity_terminals.py:360,379) |
| T-289-02 | Info disclosure (raise string) | medium | mitigate | CLOSED | message is `terminals=<n>, units=<m>` only (compose.py:1167-1170); test asserts no key id, no ISO day, no amount (test_allocator_equity_terminals.py:365-375) |
| T-289-03 | DoS (false refusal) | medium | mitigate | CLOSED | terminals taken from `alloc.last_day_levels`, the same post-fillna array the curve sums (compose.py:1135-1153); tolerance as planned; 201 pytest incl. `test_terminals_sum_to_curve_last` pass |
| T-289-04 | Spoofing (wrong basis as fact) | high | mitigate | CLOSED | one table `_BASIS_BY_VENUE` (`services/aum_basis.py:48-62`), arm derived once from the FINAL `_anchor_mark` in `job_worker.py:13589-13606`; Bybit/Binance live = `wallet_only`; null anchor writes no pair (aum_basis.py:121-122); `test_basis_table` |
| T-289-05 | Tampering (stored pair) | medium | mitigate | CLOSED | `read_aum_basis` (compose.py:207-225): closed token set, `isinstance(str)`, strict ISO day, returns None, never raises; compose validates its keyword and raises ValueError on a caller bug (compose.py:684-690); `test_read_aum_basis_never_raises_on_a_malformed_pair` |
| T-289-06 | Info disclosure (malformed-pair warning) | low | mitigate | CLOSED | `job_worker.py:21727-21734`: count + allocator id only (the job's existing idiom), no key id, day, venue or amount; SF-03 warning (job_worker.py:13611-13620) names only the closed venue vocabulary |
| T-289-07 | Tampering (anchor read path) | high | mitigate | CLOSED | `tests/test_aum_venue_oracles.py`: `test_oracle_leveraged_perp_aum_equals_equity`, `test_oracle_no_double_count`, `test_holdings_never_reach_the_composed_book` through the real read on OKX, Bybit, MT5; neuters N3-A..N3-E recorded in 289-03-SUMMARY |
| T-289-08 | Info disclosure (fixtures) | low | mitigate | CLOSED | module docstring and 289-03-SUMMARY: synthetic values only; no cassette value copied; no network call |
| T-289-09 | Tampering (MT5 credit reaching a figure) | high | mitigate | CLOSED | `services/allocator_positions.py:1337-1348` stores `credit` as diagnostic only; `tests/test_allocator_positions_non_ccxt.py:994 test_no_reader_reads_the_mt5_credit` (scanner self-tested, anti-vacuity >= 50 files); TS side: `raw_payload` appears only in `src/lib/database.types.ts` (no `src/` reader) |
| T-289-10 | DoS (malformed credit) | medium | mitigate | CLOSED | `allocator_positions.py:1341-1348`: `float()` guarded by `(TypeError, ValueError)`, non-finite -> None, never fails the sync; `[non-numeric]/[nan]/[inf]` arms pass |
| T-289-11 | Tampering (`readKeyTerminals` input) | medium | mitigate | CLOSED | `src/lib/aum-breakdown.ts:106-165`: version 2 + `is_trustworthy` gate, owner-held ids (`owned.has`), finite level, calendar days, closed basis set, duplicate ids; any drop makes the WHOLE list null and is counted |
| T-289-12 | Info disclosure (reader log) | low | mitigate | CLOSED | aum-breakdown.ts:145-153 message `received N, kept M` only; same for `readStoredKeyList` (queries.ts:~4690-4700); tests assert no id/label/day (queries.test.ts:2139, 2296) |
| T-289-13 | Spoofing (holdings sum presented as AUM) | high | mitigate | CLOSED | `allocationAum` (aum-breakdown.ts:~168) reads only the accepted curve's last point, `null` unless state is `ready`; `src/__tests__/aum-source-census.test.ts` (`it.each(AUM_SOURCES)` names neither holdings-sum function); `HoldingsTabPanel.dust.test.tsx` renders a holdings sum beside a refused curve and requires a dash |
| T-289-14 | Spoofing (Total not the S1 figure) | high | mitigate | CLOSED | `AumByStrategyTable.tsx:296` Total = `formatUsd(aum.usd)`, header note at :18; rounding caption driven by `printedRowsSum !== printedDollars(aum.usd)` (:171-173); test "the Total is S1, not the printed rows' sum (T-289-14)" |
| T-289-15 | Repudiation (key silently missing) | medium | mitigate | CLOSED | `buildStrategyRows` (aum-breakdown.ts) adds a dated unpriced key as a row with capital null and its day; `AumByStrategyTable.test.tsx` "the incomplete row" arm |
| T-289-16 | Info disclosure (other tenant's strategy name) | high | mitigate | CLOSED | `queries.ts:3772 readKeyFeedsByApiKeyId`: `strategies` read `.eq("user_id", userId).in("api_key_id", ids)`; `strategy_keys` read bounded to `ids` (owner's own `getUserApiKeys` ids at queries.ts:5988-5991, RLS user client) and every embed goes through `compositeFeedFromRow(row, userId)` (`src/lib/key-feeds.ts:75-93`), which redacts id/name/status on owner mismatch or dangling embed; test `queries.my-allocation.test.ts:7237 N7-A` and `:7268` |
| T-289-17 | DoS (unbounded read) | medium | mitigate | CLOSED | `scripts/unbounded-select-census/ledger-ts.txt`: two `PS` rows for `readKeyFeedsByApiKeyId` with reasons; `ENTRY_COUNT` 82 -> 84; both reads are also `.in()`-bounded by the owner's own key ids |
| T-289-18 | Tampering (key_omissions / no_capital_exited_keys readers) | medium | mitigate | CLOSED | `readStoredKeyList` (queries.ts:~4640-4690): version 2, owner-held ids, closed reason set (`KEY_OMISSION_REASONS`, `NO_CAPITAL_EXIT_REASONS`), `isCalendarDay`, first-per-key, counted drop; tests queries.test.ts:2139, 2296 |
| T-289-19 | Repudiation (key in neither list) | medium | mitigate | CLOSED | enumeration test `NotInAumList.test.tsx:401-511` (every reason maps, `S3_AWAITING_RULING` named: departed `[]`, omission `["nonpositive"]`) |
| T-289-20 | Tampering (size from wrong base) | medium | mitigate | CLOSED | `add-allocation.ts buildAllocationRequest`: one divisor `aumUsd`, refused when null / non-finite / <= 0 / all keys stale / amount > AUM; `add-allocation.test.ts` (N9-A/N9-B) pass |
| T-289-21 | Info disclosure (position hidden as small) | low | mitigate | CLOSED | `allocations/lib/dust.ts:35-46 isDust(row, aumUsd)`: $50 floor only when AUM is not finite-positive, else share of AUM; `HoldingsTabPanel.dust.test.tsx` + `dust.test.ts` pass |
| T-289-22 | Info disclosure (`readOwnKeyTerminals`) | medium | mitigate | CLOSED | `AllocatorExchangeManager.tsx:439-451`: browser user client (`@/lib/supabase/client`, never admin), `.eq("kind","equity_curve").maybeSingle()`, three JSON-path selects only (`payload->version`, `->is_trustworthy`, `->key_terminals`), curve body never shipped. Relies on RLS alone (no `.eq("allocator_id")`, by plan): `supabase/migrations/20260717233529_allocator_equity_derived_surface.sql:93-100` `ENABLE`+`FORCE ROW LEVEL SECURITY`, policy `allocator_equity_derived_owner_select FOR SELECT TO authenticated USING (allocator_id = auth.uid())`, no anon policy (guarded at :362). Test `AllocatorExchangeManager.aum-terminal.test.tsx:173` ("one bounded owner read ... three JSON paths"), `:187` (manager not asked) |
| T-289-23 | Tampering (terminal entries) | low | mitigate | CLOSED | the component passes the row through `readKeyTerminals(row, mountKeysRef.current)` (:854); failure log is `{ code }` only and the Sentry message is a constant with tag `op: readOwnKeyTerminals` (:862-870) |
| T-289-24 | Repudiation (wallet-only shown as equity) | medium | mitigate | CLOSED | one mapping of the stored token to the basis line (`AllocatorExchangeManager.tsx:~418` and the wallet-only amber sentence); basis without reading day reads as not recorded (aum-breakdown.ts:134-142); tests aum-terminal.test.tsx:198, 214, 233, 242 |
| T-289-25 | Repudiation (Overview reading without owner decision) | low | mitigate | CLOSED | 289-12-PLAN.md:77 `checkpoint:decision gate="blocking-human"`, no `auto_select`; 289-12-SUMMARY.md quotes the founder answer ("Yes, all as drafted (Recommended)", 2026-12-21) |
| T-289-26 | Repudiation (reading without owner decision) | low | mitigate | CLOSED | 289-13-PLAN.md:80 `gate="blocking-human"`, no `auto_select`; 289-13-SUMMARY.md quotes the answers |
| T-289-27 | Tampering (client choosing its audit base) | low | mitigate | CLOSED | `src/app/api/allocator/scenario/commit/route.ts:214` `sizing_base: z.literal("allocation_aum").optional()`; closed to `voluntary_add` (route.ts:538-557, 400 before the limiter token); selects between two server-read figures, carries no number; `sizeSource = "server_allocation_aum"` audit (route.ts:1226-1237); not forwarded to the RPC, RPC's `percent_allocated` unchanged; tests `route.allocation-aum.test.ts:293, 374-402` |
| T-289-28 | Info disclosure (route's curve read) | low | mitigate | CLOSED | route.ts:599-620: user client (`createClient`), `.eq("allocator_id", user.id).eq("kind","equity_curve").maybeSingle()`, keys via RLS `getUserApiKeys(user.id)`; error path logs `err.message` and a Sentry `warning` with `extra: { user_id }` (the route's pre-existing idiom, route.ts:743-801), no amount; refusal 422 `AUM unavailable` before the RPC (route.ts:633-648); test `:302` |
| T-289-SC | Tampering (installs) | high | accept | CLOSED | accepted in each of the 13 plans (no package added or upgraded); verified: `git diff origin/main...HEAD --stat` over `package.json`, `package-lock.json`, `analytics-service/requirements.in|txt`, `requirements-dev.txt`, `pyproject.toml` is empty |

## Commit route (focus check)

- Auth: `POST = withAllocatorAuth(...)` (route.ts:405); `p_allocator_id: user.id` from the session, body `allocator_id` stripped by zod (T-10-01).
- Order: body read -> zod -> Idempotency-Key regex (malformed present key = 400, not silently dropped, route.ts:486-494) -> `sizing_base` scope check -> limiter -> AUM read -> RPC. A refused request burns no token.
- WR-04: `idempotencyKeyValid` drives both the RPC params (route.ts:673-674) and the 422 wording (route.ts:640-642): a keyed 422 omits "Nothing was recorded". Client `AddAllocationFlow.tsx:402-446` reads `keySentBefore` before `??=`, keeps the key and its body on an `AUM unavailable` refusal of a retry, and clears the key on every amount/date edit (:746, :771). `requestHash` is over the raw body, so a changed `sizing_base` is a body mismatch (422 path) and the server AUM is not part of the hash.
- AUM sizing: `serverSizeUsd = pct * allocationAumUsd / 100` only when `sizing_base` was sent and the curve is `ready`; otherwise the shipped holdings arm.

## Counts-only logging (T-186-20)

`readKeyTerminals`, `readStoredKeyList` (and so `readKeyOmissions`, `readNoCapitalExitedKeys`), `readKeyFeedsByApiKeyId`'s `fail()` (stage, code, key COUNT) and the manager's terminal-read failure carry counts, op tags and error codes only: no key id, label, day or amount. Confirmed by direct read and by tests queries.test.ts:2139, 2296 and queries.my-allocation.test.ts:7297-7303.

## Accepted Risks Log

| ID | Risk | Rationale |
|----|------|-----------|
| T-289-SC (x13 plans) | No dependency installed or upgraded | Verified empty dependency diff above |

## Unregistered Flags

None. All thirteen SUMMARY `## Threat Flags` sections map to registered threats or say "None" (plans 11-13 carry no new surface beyond T-289-22..26).

## Observations (informational, not threats, not counted)

1. `readOwnKeyTerminals` has no `.eq("allocator_id", ...)` and is RLS-only, as T-289-22 declares. The dashboard SSR read (queries.ts:5678-5681) and the commit route add the `.eq` as defence in depth; a client-side `.maybeSingle()` would return an error (caught, degraded to the shipped segment) rather than another tenant's row if RLS ever returned two. Consider adding the `.eq` only if the browser read is ever generalised; no action for this phase.
2. `readKeyFeedsByApiKeyId`'s `strategy_keys` read has no `user_id` filter by design: its tenant gate is the owner-held key-id list plus `compositeFeedFromRow`'s redaction (same as `GET /api/keys/feeds`). Both halves are present and tested (N7-A).
3. T-289-06's "count only" line also includes the allocator id; that is the job's existing logging idiom (289-02-SUMMARY) and the id is the owner's own, not a key id, day, venue or amount.

**threats_open:** 0
