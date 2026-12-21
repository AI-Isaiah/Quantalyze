# Phase 271: BALCHG — the OKX archive transfer amount unit is measured against a real transfer bill - Context

**Gathered:** 2026-12-21
**Status:** Waiting on a transfer bill. No transfer bill is in the 93-day reach. VROB-05 stays open.

<domain>
## Phase Boundary

`ARCHIVE_BALCHG_IS_CCY_AMOUNT = True` (`analytics-service/services/okx_transfer_flows.py`) is measured against a live OKX funding-to-trading transfer bill (type 1, subType 11 or 12) that `GET /api/v5/account/bills-archive` serves, through a read-only path. The verdict is recorded with its date. If the constant is false, the transfer amounts are corrected at their root, with a test that fails first on today's code (ROADMAP Phase 271 criteria 1-3, VROB-05).

The constant is read only for a **non-stable coin row served by the archive**. Stable rows (`is_stable_value`) are valued at par and never read it, and a row the 7-day `/account/bills` endpoint served is "established" by that endpoint's wording. The dedupe in `services/exchange.py` (`_okx_transfers_kept`) keeps the 7-day copy when both endpoints serve one `billId`. So the constant matters only from the 8th day after a coin transfer, once the 7-day endpoint has stopped serving it.

Out of scope: the funding-account side (`/api/v5/asset/bills`), the L1 limit (deposits that land directly in the trading account), and any other OKX work.

</domain>

<decisions>
## Implementation Decisions

### Measured at discuss time (PROD and Railway, 2026-12-21; re-measure before acting)

All reads were read-only. PROD was read through the Supabase MCP, one query per call, after the marker query (the database comment names PRODUCTION). Railway was read through RailQL logs (30-day retention). Keys are named by 8-character labels only.

- **Every OKX key is covered.** PROD holds five OKX `api_keys` rows (`5bc9e1c6`, `5ece5214`, `6258ec71`, `7df15171`, `dd0876fa`), all active, none linked to a strategy (`strategy_keys` count 0 each). So each derives in key mode only, and each has one `key_inputs:<key>` row. Per 264-07, four of them reach one exchange account and `5bc9e1c6` is an empty key with no bills and no anchor.
- **The 2026-12-21 nightly read the whole reach.** The `derive_broker_dailies` jobs created 2026-12-21 00:40Z were all `done` on attempt 1 (finished 01:11Z to 01:46Z). The worker log reads `OKX total: 1003 bills (1003 after dedup)` for each of the four funded keys and `0 bills` for `5bc9e1c6`. There is no `read deadline` or `page cap hit` warning in the 30 days of logs, and no OKX key has any `allocator_equity_derived` row other than `key_inputs` and one `nav_mark_refusal` (`dust`, on the empty key). So the typed `type=1` pass covered every window of the 93-day reach (about 2026-09-19 to 2026-12-21).
- **That read held no transfer bill with a non-zero amount, on any key.**
  - Each `key_inputs.flows` is `[]`, and every epilogue log line reads `n_flows=0`. Held switch-coin rows join `key_inputs.flows` (`job_worker.py`, `_book_switched_series`, the `_held_rows` block that rebinds `external_flows`), so `n_flows=0` rules out stable rows AND switch-coin rows, from either endpoint.
  - Over the 30 days of Railway logs: 145 OKX epilogue lines all read `n_flows=0 ` and none reads otherwise. There are 0 lines naming `ARCHIVE_BALCHG` (the review-264 M3 count line), 0 `okx transfer bill refused`, 0 `okx_transfer_non_usd` and 0 `okx_transfer_bill_unreadable`. As a control, the same query form matched 380 `OKX total` lines.
- **Reading, 2026-12-21: no transfer in reach yet.** The derive's typed read held no type-1 bill on any OKX key. VROB-05 stays open (criterion 1: a "no transfer in reach yet" reading does not close it).
- **Stated limit.** The `type=1` pass has never returned a row on live data. So this reading is "the derive's typed read held none", not a fact about the venue proven against a positive control. The first real transfer will also serve as that control.
- **Unit-switch state.** The four funded keys are switched OKX accounts. Their `unit_segments` hold a USD segment through 2026-11-20 and a BTC segment from 2026-11-21 (switch coin BTC; worker log `OKX unit switch read: coin=BTC`). `5bc9e1c6` has no segments.

### OKX v5 docs (read 2026-12-21, https://www.okx.com/docs-v5/en/; unchanged from 264-03's reading)

- `/account/bills`, `balChg`: "Signed change in account balance for this event, in the currency specified by the `ccy` field." Reach: "the last 7 days".
- `/account/bills-archive`, `balChg`: "Change in balance amount at the account level". `bal`: "Balance at the account level". `posBalChg`: "Change in balance amount at the position level". `ccy`: "Account balance currency". Reach: "the last 3 months". The docs do not say outright that the archive also serves the last 7 days.
- `from` / `to`: "`6`: Funding account", "`18`: Trading account", "Only applicable to `transfer`". Bill type 1 "Transfer", subType 11 "Transfer in", subType 12 "Transfer out".
- The served page was cut off before the Funding Account section (`/asset/bills`, Funds transfer), so that section was not read. It is not needed for the readout below.

### How the verdict will be read once a transfer exists (no new code)

The existing nightly derive is the read-only path, and `key_inputs.flows` (`{usd_signed, utc_day_iso}`) is the readout.
1. On nights 1-7 after the transfer, the 7-day copy is booked. Record that day's `usd_signed` for the transfer day.
2. From night 8 on, only the archive serves the bill, so the archive copy is booked. The worker logs one `valuing N archive-served switch-coin transfer(s) on the unmeasured ARCHIVE_BALCHG_IS_CCY_AMOUNT assumption` line. Record `usd_signed` again.
3. **Verdict:** the constant is TRUE if the night-8 `usd_signed` equals the nights-1-7 value for the same day. The same day's close values both copies, so equal values mean the archive's `balChg` equals the 7-day `balChg`, which the docs state is in `ccy`. As a second check, `usd_signed` ÷ that day's stored BTC close should equal the BTC amount the founder noted. It is FALSE if the two values differ. A USD-valued `balChg` would make the archive copy about one BTC close larger per unit. In that case the root fix and its fails-first test are planned from the measured difference.
- The earliest verdict date is 8 UTC days after the transfer, at the following 00:40Z nightly.

### Assumptions taken by the phase agent (founder questions; recommended default, not asked)

- **A1 (the transfer).** Recommend one small **BTC** transfer, **funding → trading**, on the OKX account that the four funded keys reach. Note the exact BTC amount and the UTC time. BTC, because:
  - a stable transfer never reads the constant, and 1 USDT ≈ 1 USD cannot tell a ccy amount from a USD value;
  - any coin other than the switch coin refuses every nightly on that account with `okx_transfer_non_usd`, `permanent=True`, for as long as the bill stays in the 93-day reach (`job_worker.py`, the `coin_rows` branch).
  Moving the same amount back (trading → funding) later is optional and gives a second, outbound bill. Do not move it back inside the same UTC day, because two same-day amounts are summed into one `usd_signed`.
- **A2 (no probe script).** The readout above needs no new code. So the phase ships nothing until a transfer exists, and plan-phase and execute-phase are not run on a phase whose only task is a wait (writing a plan with no SUMMARY would leave a never-closing plan). Re-run `/gsd-autonomous --only 271` once the transfer is 8 days old.
- **A3 (no enqueue).** No derive was enqueued to get a fresher read, because that is a PROD write. The 00:40Z nightly is the read-only path.

</decisions>

<canonical_refs>
## Canonical References

- `analytics-service/services/okx_transfer_flows.py`: the constant, the `amount_established` and `amount_assumed` marks, and the module docstring's amount-basis argument.
- `analytics-service/services/exchange.py`: the typed `type=1` routes (`private_get_account_bills` for windows that end after the live floor, `private_get_account_bills_archive` for windows that start before it) and the `_okx_transfers_kept` dedupe.
- `analytics-service/services/job_worker.py`: the OKX flow block (`okx_transfer_flow_rows`, `okx_transfer_non_usd`), and `_book_switched_series` (the `okx_transfer_coin_amount_unestablished` refusal, the M3 count line, and the held rows joining `key_inputs.flows`).
- `.planning/milestones/v1.23-phases/264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys/264-03-SUMMARY.md` (amount basis), `264-07-SUMMARY.md` (first PROD measurement, no transfer in reach).

</canonical_refs>

<deferred>
## Deferred Ideas

None.

</deferred>
