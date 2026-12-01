---
phase: 259-okxarchivefills-okx-fills-older-than-fills-history-s-3-month
plan: 10
subsystem: OKX stored fills (legacy data correction)
tags: [okx, fills, migration, data-correction, prod]
requires:
  - phase: 259-09
    provides: "the legacy-gate stop that named the defect"
provides:
  - "300 legacy ETH-USDT-SWAP fills hold ETH quantity (and cost); 2 residue rows rounded"
  - "200 bill-sourced legacy fills hold OKX's own (negative) fee"
status: complete
---

# 259-10 SUMMARY: legacy OKX fill correction

Founder decisions: "Fix inside 259 (Recommended)" for quantity, and "Correct the 200 fees
(Recommended)" for fee.

| Migration | Release | Rows | PROD dry run (rolled back), then the applied census |
|---|---|---|---|
| `20261129090000_okx_legacy_fill_quantity.sql` | v0.133.128.0 (#1439) | 300 quantity and cost ×0.1, plus 2 residue rounds | corrected quantity sum 6553.16 to 655.316, fee/notional 31.8 to 318.4 ppm, fee and price sums unchanged; after apply: 0 unconverted, 0 residue, cost consistent on 300 of 300 |
| `20261201090000_okx_legacy_fill_fee_sign.sql` | v0.133.129.0 (#1443) | 200 fee = raw OKX fee | positive OKX fees 200 to 0, fee sum -3468.43 to -3969.62, quantity, price and cost sums unchanged, re-run hits 0 |

- Both migrations select by shape, never by id, and both are idempotent. Both were reviewed clean
  by migration-reviewer and rls-policy-auditor, and both report 0 NEW from
  `lint-migration-data-dependence`. Each was a 0-row no-op on TEST in a rolled-back transaction,
  then applied by `supabase-migrate.yml` (TEST first, then PROD).
- Not touched: 33 BTCUSDT SPOT fills (no contract value, non-zero fee; not this class).
- The live normaliser multiplies in Decimal and keeps OKX's fee sign, so neither class recurs.
