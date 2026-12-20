# Phase 287 — BOOKBASELINE: reconciliation table

Capture day: 2026-12-20 [c:context#capture.capture_day].
Records only, taken before any v1.25 fix merged; see 287-CAPTURE-MANIFEST.md.
Screen book: id-17.

## Part 0 — Capture night

| Item | Value |
|---|---|

| Item | Count | Oldest next attempt | Newest update |
|---|---|---|---|

| Job | Target | Kind | Status | Attempts | error_kind | updated_at | Outcome |
|---|---|---|---|---|---|---|---|

## Part A — Roster and BASE-01

| Key | Venue | Unit | State | Created (UTC) | id stamped | Strategy link | Scope |
|---|---|---|---|---|---|---|---|
| id-17-MT5-2 | MT5 [c:roster#id-17-MT5-2.venue] | BTC [c:roster#id-17-MT5-2.unit] | active true [c:roster#id-17-MT5-2.is_active]; sync status complete [c:roster#id-17-MT5-2.sync_status] | 2026-10-03T20:35:31Z [c:roster#id-17-MT5-2.created_at] | true [c:roster#id-17-MT5-2.id_stamped] | true [c:roster#id-17-MT5-2.backs_strategy]; links 1 [c:roster#id-17-MT5-2.strategy_links] | null [c:roster#id-17-MT5-2.history_inclusion] |

| Venue · unit | Keys held | Live keys | Books |
|---|---|---|---|

| Item | Value |
|---|---|

## Part B1 — Key list and holdings, per key

| Key | Key-list balance, DB (USD) | Key-list balance read time | Key-list screen | Holdings contribution (USD) | Holdings read time | Holdings rows |
|---|---|---|---|---|---|---|
| id-17-MT5-2 | $160 [c:roster#id-17-MT5-2.account_balance_usdt]; 0.00339403 BTC [c:roster#id-17-MT5-2.account_balance_native]; close day 2026-12-19 [c:roster#id-17-MT5-2.account_balance_usdt_close_date] | not dated | Balance 0.003394 BTC · ≈ $160 at Dec 19, 2026 close [c:scr-exchanges#id-17-MT5-2.balance_text] | $160 [c:holdings#id-17-MT5-2.holdings_contribution_usd] | 2026-12-20T01:01:53Z [c:holdings#id-17-MT5-2.newest_updated_at] | 1 spot [c:holdings#id-17-MT5-2.spot_rows]; 0 derivative [c:holdings#id-17-MT5-2.derivative_rows]; 0 with null P&L [c:holdings#id-17-MT5-2.null_pnl_rows]; asof 2026-12-20 [c:holdings#id-17-MT5-2.latest_asof] |

## Part B2 — Venue's last reading as stored, mark and anchor, per key

| Key | Venue's last reading as stored | Venue reading read time | Mark nav_usd (USD) | Mark read time | anchor_usd (USD) | Anchor read time | Anchor basis | Counted in curve | Agreement |
|---|---|---|---|---|---|---|---|---|---|
| id-17-MT5-2 | equity 0.00339403 BTC [c:holdings#id-17-MT5-2.mt5_equity]; balance 0.00339403 BTC [c:holdings#id-17-MT5-2.mt5_balance]; currency BTC [c:holdings#id-17-MT5-2.mt5_currency] | 2026-12-20T01:01:53Z [c:holdings#id-17-MT5-2.newest_updated_at] | $160 [c:marks#id-17-MT5-2.nav_usd]; native 0.00339403 BTC [c:marks#id-17-MT5-2.nav_native]; unit BTC [c:marks#id-17-MT5-2.native_unit]; price day 2026-12-19 [c:marks#id-17-MT5-2.price_day] | 2026-12-20T01:20:29Z [c:marks#id-17-MT5-2.latest_marked_at] | $160 [c:anchors#id-17-MT5-2.anchor_usd] | 2026-12-20T01:20:29Z [c:anchors#id-17-MT5-2.anchor_asof] | arm 1 [d:map [c:anchors#id-17-MT5-2.anchor_asof] [c:anchors#id-17-MT5-2.nav_mark_marked_at] [c:anchors#id-17-MT5-2.nav_mark_mark_day] [c:curve#id-17.inputs_anchor_asof] [c:anchors#id-17-MT5-2.anchor_null_reason]] | yes [d:compare [c:anchors#id-17-MT5-2.anchor_usd] [c:curve#id-17.unpriced_native_keys] [c:curve#id-17.no_capital_exited_keys] [c:curve#id-17.failing_key_exits]] | circular [d:compare [c:anchors#id-17-MT5-2.anchor_usd] [c:anchors#id-17-MT5-2.nav_mark_nav_usd]] |

## Part C — Per book

| Book | Descriptor | equity_curve computed_at | Trust verdict | Curve last point (USD) | Counted keys | Σ anchor_usd, counted (USD) | Curve minus Σ anchors (USD) | Allocation equity (USD) | Approximation notes |
|---|---|---|---|---|---|---|---|---|---|

## Part D — Screen book, per surface

| Surface · cell | Screen text | Screen read time | Bound source column | Source read time | Stored value |
|---|---|---|---|---|---|
| Key list · id-17-MT5-2 | Balance 0.003394 BTC · ≈ $160 at Dec 19, 2026 close [c:scr-exchanges#id-17-MT5-2.balance_text] | 2026-12-20T04:16:10Z [c:scr-exchanges#id-17-MT5-2.read_at] | api_keys.account_balance_usdt, account_balance_native, account_balance_usdt_close_date | not dated | $160 [c:roster#id-17-MT5-2.account_balance_usdt]; 0.00339403 BTC [c:roster#id-17-MT5-2.account_balance_native]; 2026-12-19 [c:roster#id-17-MT5-2.account_balance_usdt_close_date] |
