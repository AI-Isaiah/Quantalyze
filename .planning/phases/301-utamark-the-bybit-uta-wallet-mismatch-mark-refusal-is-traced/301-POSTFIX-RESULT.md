# Phase 301 UTAMARK: post-fix result (plan 06, Task 1)

Run date: 2026-12-22. Authority: plan 06 of Phase 301. Read-only: only the plan's closed read set was run on PROD, plus one read of the holdings symbols (see Reading). Nothing was written.

ship-merge-commit: 67a89f9d1588aa7bf4c27261049e4c2abcb5ebc4
main-ci: 12 runs, all success
deployed-commit: 24810c30134d39da260dd1949a73b3133453cf1d
deploy-success-day: 2026-12-21
which-database: PRODUCTION
live-bybit-keys: 1
change-day: 2026-12-21
marks-after-2026-11-29: 1
first-new-mark-read-utc: 00:31
open-share: 0.0351
refusal-row: none
key-inputs: nav_mark_mark_day=2026-12-21 marks_trailing_since=null nav_mark_refusal=null anchor_equals_mark_nav=true mark_gap_days=2026-11-30..2026-12-20 (21)
marker-row: from_mark_day=2026-12-21
strategy-analytics: linked=1 computed_at=2026-12-22T00:44:14Z status=complete_with_warnings error_present=false newest_derive=done/none
strategy-side: PASS
equity-curve: stale_mark_carry=absent last_curve_date=2026-12-21 computed_at_day=2026-12-22
holdings-asof: 2026-12-22
anchor-usd: withheld
holdings-contribution-usd: withheld
difference-usd: withheld
difference-over-anchor: -0.0051
wallet-gap-usd: withheld
pnl-gap-usd: withheld
poll-price-vs-close: -0.0011
btc-move-usd: withheld
wallet-residual-over-anchor: 0.0004
pnl-gap-over-anchor: -0.0064
difference-cause: the mark was read at 00:31Z and the holdings poll at 01:02Z, and over that offset the open derivative P&L rose while the BTC price sat 0.11 percent below the stored close; the wallet gap left after that BTC move (wallet-residual-over-anchor) is within the ticker-versus-index basis.
baseline-287: difference-usd withheld difference-over-anchor 0.1178
SC-2: PASS
SC-3: RECORDED

## Reading

The first night after the deploy stored a mark, the first since mark day 2026-11-29. The deployed commit above is the one the worker ran when that mark was read. The mark's open share is 0.0351, against 0.0715 with the haircut in it at the probe. No key carries `stale_mark_carry`; the curve's remaining degrade reasons are `classified_rotation` and `window_truncated`.

The 21 days 2026-11-30 to 2026-12-20 have no mark and stay named in `mark_gap_days`; they are not rewritten (P-7). The key's anchor moved down from the 2026-11-29 mark; the dollar figures of this reading are withheld here because this repository is public, and the ratios above are as read.

This is one night. Phase 291 PR-A (merge f1486a236) reached the worker after it and edits the same functions. Its euro legs do not run for this key, whose only spot balances on 2026-12-22 were BTC and USDT, but its first night with this key is mark day 2026-12-22.
