---
phase: 259-okxarchivefills-okx-fills-older-than-fills-history-s-3-month
plan: 09
subsystem: OKX archive fills (runbook and PROD backfill)
tags: [okx, archive, fills, prod, backfill, runbook]
requires:
  - phase: 259-08
    provides: "the shipped job, gates and runbook"
provides:
  - "SC-5: the PROD backfill. The archive spans of all three OKX strategies are written."
  - "SC-2 on real data: 621 overlap pairs per strategy reconcile by tradeId on side, price, size and fee, plus timestamp under the founder's one-sided 0-1000 ms rule."
affects: [259-10]
status: complete
---

# 259-09 SUMMARY: PROD calibrate and backfill

The runbook shipped with the phase. The PROD run found four real-data facts the synthetic
fixtures could not show. Each was fixed at its root before anything was written. Every PROD
write was preceded by the marker query, which named PRODUCTION each time.

## The real-data findings, in order

| # | Stop on PROD | Root cause (measured) | Fix |
|---|---|---|---|
| 1 | calibrate: OKX error 51604 | OKX answers a quarter with no request as 51604, not empty data | v0.133.117.0: 51604 reads as "no entry" and applies |
| 2 | calibrate: `unproven_inst_type` (`unmapped_trade_subtype` 430) | funding (173/174) and transfer (11/12) bills also carry a tradeId | v0.133.120.0: a fill is a mapped trade subType, a bill with an execType, or a documented fill-like subType (refused by name) |
| 3 | calibrate: `fills_reconcile_miss` on timestamp, 621 of 621 | stored live `ts` is OKX's record-generation time; the archive carries the fill instant. Stored minus archive: +26 to +943 ms, median +389, never negative (v0.133.125.0 measured it) | v0.133.126.0, founder decision: one-sided 0-1000 ms tolerance on timestamp only; ids and money stay exact |
| 4 | apply: `fills_legacy_mismatch` | 300 legacy ETH-USDT-SWAP fills held contract counts (10x); 2 converted rows held float residue; then 200 bill-sourced legacy fills held the fee negated | plan 259-10: two shape-scoped migrations (v0.133.128.0, v0.133.129.0), founder decisions |

## Fills before and after (by ordinal; ids are never recorded)

| ordinal | fills before | fills after | archive-sourced | earliest before | earliest after | first daily return |
|---|---|---|---|---|---|---|
| 1 | 1293 | 2000 | 707 | 2026-02-23 (200 legacy fills before 08-27) | 2026-02-23 | 2026-02-23 |
| 2 | 1199 | 2000 | 801 | 2026-04-23 | 2026-02-23 | 2026-02-23 |
| 3 | 1193 | 1453 | 260 | 2026-08-12 | 2026-05-01 | 2026-04-30 |

Ordinals 1 and 2 read the same OKX account, so each now holds the same 907 archive-window fills
plus the same 1093 later fills; 2000 each is that sum, not a cap.

- Job `okx-fills-apply-2026-12-01T-feesign`: `done`, outcome `applied`, inserted 707 / 801 / 260
  (the same as its `would_insert`). Legacy gate 0 unequal on all three, reconcile equal on all
  three, bal chain 1963 pairs.
- Idempotency: a second manual `fills_apply` (`okx-fills-apply-2026-12-01T-idem`) ended `done` with 0 / 0 / 0 inserted and 0 would-insert; the archive-sourced total stayed 1768.
- Unread spans, by design: each strategy before its first daily return (`before_anchor`).
  Ordinal 3's earliest fill (05-01) is one day after its first return (04-30); the archive holds
  no fill for that strategy on 04-30.
- Every OKX fill now carries a negative fee (0 positive), and every ETH-USDT-SWAP fill carries
  `_ingest_ctval`.

## Notes

- Each named stop of an automatic `fills_apply` puts the account on the 14-day chain cooldown.
  Manual runs are not bound by it. The automatic chain fired once (2026-11-28 21:04Z) and stopped
  on finding 4.
- `redump-push` went red after both data-only migrations (the dump did not change). Booked as
  `[259-REDUMP-DATA-ONLY-RED]`.
