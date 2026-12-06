# Phase 264: KEYBASE - Context

**Gathered:** 2026-12-06
**Status:** Ready for planning
**Source:** ROADMAP `### Phase 264`, Phase 263 records (`263-CONTEXT.md`, `263-06-SUMMARY.md`, `263-VERIFICATION.md`), `264-RESEARCH.md`, PROD reads of 2026-12-06 under the PRODUCTION marker (read only), and the founder's rulings of 2026-12-06 relayed by the coordinator. Public repo: ordinals, 8-character id prefixes, percentages and dates only.

<domain>
## Phase Boundary

Two items routed from Phase 263:

1. **The Feb..Jun 2026 key-mode base on two OKX keys.** Key A `5ece5214` (strategy S1 `13f7b07f`, book `cab4217c`) and key B `dd0876fa` (strategy S2 `ec722557`, book `37fbecf2`) are two keys on one OKX account. Their key-mode `csv_daily_returns` rows on 2026-03-31..06-07 (69 per key) are about 1.95x S1's rows. Diagnosed: the 2026-07-18 key derive rolled back from the live equity of that day (about 100k, after about 95k left the trading account on 2026-07-03/04) and booked no flow, so every day it wrote has a base about 95k too small. The rows before 03-31 come from the 2026-06-25 derive and are right. Repair the 138 rows and the same points in each key's USD unit segment; fix the live defect that caused it.
2. **Book `4d2b92f3` not moving with key D `7df15171`'s rows.** Diagnosed as not a defect: 263's "+8.9775%" was the curve level ratio 08-19/08-01, which counts key D's capital joining on 08-02 and is pinned by D's live anchor, so it cannot move with D's returns. D's rows do reach `payload.returns`. Close with a GREEN pin test.

Out of scope: the BTC-unit stretch after the 256 switch (12-01..12-04); S2's sparse rows; the compose's dollar levels before 07-03 on books 1 and 2, which are low because the 07-03 transfer is not in `key_inputs.flows` (single-key TWR unaffected, and the transfer is outside today's bills reach, so the live fix cannot reach it; record as a known limit).
</domain>

<decisions>
## Implementation Decisions

### Founder rulings, 2026-12-06 (relayed by the coordinator, verbatim)
1. "Base: the strategy base is right. Keys A/B key-mode rows for 03-31..06-07 are wrong."
2. "Repair: "Copy strategy values (Recommended)". That is your option A: 138 csv rows plus the same 138 points in each key's USD segment, in one guarded transaction with the 263 SC-1 kit, proved on a pg-lane first. Send me the exact write plan and WAIT for my go before you run it. Then recompute books cab4217c and 37fbecf2, report before/after per book, and do a durability read after the nightly chain."
3. "Live defect: "Fix it in 264 (Recommended)". OKX funding↔trading transfers become flows on the key path, with a test that is RED on current code."
4. "Item 2: "Close with a pin test (Recommended)". Close it as not a defect and add a GREEN pin with neuter→RED→restore."

### D-01 — SC-1 data repair (ruling 2)
- Source values: strategy S1's rows (`strategy_id` prefix `13f7b07f`) on 2026-03-31..06-07, for BOTH keys A and B (S2 is sparse: 63 nonzero S1 days are missing from S2). Every one of the 69 days has an S1 row (measured 2026-12-06).
- Targets: the 69 key-mode rows (`strategy_id IS NULL`) of key A and of key B on those days (138 rows), and the same 69 dates in each key's `allocator_equity_derived` row `kind = 'key_inputs:<key>'`, `payload.unit_segments.segments[]` where `unit = 'USD'`, `returns[].value` (the USD segment covers 02-28..11-20).
- Guards as 263 SC-1 (263-CONTEXT `### SC-1`): marker query first and inside the block; clock outside 00:00-01:45 UTC; no in-flight compute job for the 2 keys and 2 books; exact `float8send` before-capture and match (never default float text); ROW_COUNT and post-update bit-equality checks; `updated_at` stamped; a rollback file restoring the captured bytes. Keys C and D, books 3 and 4, S1/S2 rows and every other key row stay byte-identical.
- Proof before PROD: the kit runs on a throwaway lane (`scripts/pg-lane/run.sh`): positive run, rollback, each refusal variant neutered (RED), restored from a byte backup (`cp`, `cmp`), GREEN. The kit lives outside the repo (scratchpad plus a durable copy), as 263's did, and tracked text carries no PROD ids.
- The exact write plan goes to the coordinator; the write runs only after the coordinator's go.
- After the write: recompute books `cab4217c` and `37fbecf2` through the product path (`derive_allocator_equity` via `enqueue_compute_job`, as 263-06), report before/after per book (points, cumulative return, the 03-31..06-07 window, trustworthy, degrade reasons), then a durability read after the next nightly chain (after 01:45 UTC).

### D-02 — the live defect (ruling 3)
- OKX transfers between the account's own funding and trading wallets (bills type 1, subTypes "11" Transfer in / "12" Transfer out, the existing single source `okx_archive_classify._FLOW_SUBTYPES`) become `ExternalFlow`s on the key path of the nightly derive, through the existing `external_flows` seam, valued in USD (USDT/USD-stable only; any other currency refused by name, as the non-USD OKX realized read already is).
- Coverage: key mode, non-switched and switched (unit-switch) builders, and the key-axis member path if it builds key rows. The strategy path may share the reader if the planner finds it is the same call site; it must not change the archive rebuild's seam rule (archive flows strictly before the live window, live from it on), so no day is described by two sources.
- Double counting must be reasoned and tested: a trading-to-funding transfer followed by an on-chain withdrawal from the funding account must not book two outflows against the trading account's equity (deposit/withdrawal history covers the funding account). Read the OKX API docs (bills type/subType, deposit/withdrawal history, account vs funding balance) and record the semantics used.
- Test: driven through the real derive with a bills fixture carrying a type-1 transfer inside the reach; asserts the flow is booked and the days before it carry the pre-transfer base. RED on current code (PROOF-01: neuter or pre-fix, RED, restore from byte backup, GREEN, recorded verbatim in the SUMMARY).
- mypy strict clean before any analytics push.

### D-03 — Item 2 pin (ruling 4)
- A GREEN pin through the real `compose_allocator_equity`: a book with a long-history key and a key joining mid-window; changing the joiner's window returns moves `payload.returns` over the window, while the curve level ratio across the join day is unchanged (anchor-pinned). Neuter (the joiner's returns excluded from `portfolio_returns`, or equivalent) turns it RED; restored from a byte backup; GREEN. Recorded verbatim.
- Item 2 is closed as not a defect in the VERIFICATION with the evidence (level ratio +8.977% vs flow-adjusted returns window +4.2368% on PROD, 2026-12-06).

### Planning decisions (orchestrator, 2026-12-06, after the planner's read; reversible code shape, not founder rulings)
- **Replace rule.** For OKX, type-1 transfer bills REPLACE the deposit-history and withdrawal-history reads at the derive's flow seam (key and strategy mode). The trading account (`totalEq`) only gains or loses capital by a transfer bill; withdrawals leave from the funding account only (OKX docs, cited in 264-03). Booking both would count one movement twice. Mirrors the Phase 186 Bybit decision. Known limit: entities whose deposits land directly in the trading account (OKX docs) are recorded, not built.
- **DQ-02 band, option A.** For OKX the derive's flow coverage starts at the bills reach (the transfer bills are read over the same walk), so the 90-day flow-floor terminus does not NaN-and-delete the days between the 93-day reach and the floor. Local to the derive; `nav_twr` and the archive job unchanged. Data-loss avoidance takes precedence.
- **Non-USD transfers.** Supersedes D-02's "any other currency refused by name": a transfer follows the same currency rule as a realized bill on the same path. Where the derive already values a non-USD bill (the switched unit's segment), it values a transfer of that unit the same way; where it refuses a non-USD bill by name, it refuses a transfer by name the same way (own token). No new pricing source.
- **Stable set for transfers (orchestrator, 2026-12-06, after 264-03).** 264-03 shipped the transfer classifier with the valuer's narrower stable set, so a USDE, PYUSD or USDB transfer refuses as `okx_transfer_non_usd` while a realized bill in the same currency is valued at par. That contradicts the "same currency rule as a realized bill" decision above. 264-05 aligns the transfer classifier with the realized read's `is_stable_value` set (valued at par), with a driven arm.
- **No PROD census of transfer bills is possible from the database** (bills are not stored; reading them needs the venue keys). The first nightly after deploy is the measurement, read through `key_inputs.flows` and the derive outcomes; reported in the verification.

- **Fourth fixer round, past the three-round review limit (founder ruling 2026-12-06, relayed by the coordinator, verbatim: "Fix both now (Recommended)").** Review round 3 left two user-facing MEDIUMs: SFH3-M1, which this phase introduced (topic C): a first switched derive whose switch day falls in the band between the 93-day reach and the archive floor stores a USD segment with 0 points, silently and for good; and R3-WR-01, which predates the phase: one estimated label is lost on a key whose first mark falls on a mixed day. Both are fixed in round F, followed by a narrow round-4 review of the F diff only. This deviates from the review rule that routes user-facing survivors of three rounds to a follow-up phase; the reason is that SFH3-M1 would ship a silent regression against main.

### Shipping
- One code PR (D-02 and D-03, analytics-service, no migration expected). SC-1 is a PROD write with no repo change; it can run as soon as its kit is proven and the coordinator says go, independent of the code PR.

### Claude's Discretion
- Plan split, wave order, test file layout (new files per criterion; a private copy of a shared harness is allowed, editing a shared harness is not, 262/263's rule).
</decisions>

<code_context>
## Existing Code Insights

- Writer: `run_derive_broker_dailies_job` in `analytics-service/services/job_worker.py`; flows today come only from `fetch_ccxt_transfers` (deposit-history, withdrawal-history), `services/ccxt_flows.py` documents that these exclude own funding↔trading moves.
- `combine_realized_and_funding` (`services/broker_dailies.py`) takes `external_flows` and rolls back from the live anchor.
- `okx_archive_classify._FLOW_SUBTYPES` and `okx_archive_rebuild` already book archive type-1 bills as flows on the strategy path.
- Compose: `compose_allocator_equity` (`services/allocator_equity_compose.py`), `portfolio_returns`, `replay_key_equity` (`services/allocator_equity_derive.py`).
- The 263 SC-1 kit pattern: 263-01 PLAN/SUMMARY and 263-06-SUMMARY.
</code_context>

<specifics>
## PROD reading, 2026-12-06 (PRODUCTION marker, read only)

| Measure | Key A | Key B | S1 |
|---|---|---|---|
| Rows 03-31..06-07 | 69 (written 07-18) | 69 (written 07-18) | 69 |
| Compounded 03-31..06-07 | -4.0454% | -4.0453% | -2.1097% |
| Implied base | ~99-104k | ~99-104k | ~194-200k |

`allocator_holdings` OKX USDT: ~198k on 05-10, 193-196k on every snapshot through 07-03, exactly 100k from 07-04.
</specifics>

<deferred>
## Deferred Ideas

- Compose dollar levels before 07-03 on books 1 and 2 (the 07-03 transfer is not in `key_inputs.flows` and is outside today's reach): known limit, recorded.
- S2's sparse strategy rows: side finding, recorded.
- The BTC-unit stretch 12-01..12-04 on the switched OKX keys: side finding, recorded.
</deferred>

---

*Phase: 264-keybase*
*Context gathered: 2026-12-06*
