---
phase: "301"
slug: "utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-20"
---

# Phase 301 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Plan 01 (the probe) rows first; the fix plans 02 to 06 (planned 2026-12-20 from `301-PROBE-RESULT.md`; plan 04 split at plan check round 1 into 04, the wiring and close wait, and 05, the marker; 06 is the post-deploy PROD read) follow. Plan 02 deletes the probe and its test, so the plan 01 rows and commands are historical after plan 02.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (`asyncio_mode = auto`), `analytics-service/pytest.ini` |
| **Config file** | `analytics-service/pytest.ini` |
| **Quick run command** | `cd analytics-service && <main-venv-python> -m pytest tests/test_utamark_probe.py -q -p no:cacheprovider` |
| **Full suite command** | `cd analytics-service && <main-venv-python> -m pytest tests/test_utamark_probe.py tests/test_bybit_upnl_probe.py tests/test_bybitreads_probe.py tests/test_derivegaps_probe.py tests/test_ccxt_implicit_contract.py -q -p no:cacheprovider --deselect tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin` (that one test is red locally only: venv ccxt 4.5.85 against the 4.5.89 pin) |
| **Type check** | `cd analytics-service && <main-venv-python> -m mypy --strict --follow-imports=silent --config-file=pyproject.toml scripts/utamark_probe.py` (CI's mypy surface does not include `scripts/`; run locally for parity) |
| **Estimated runtime** | ~30 seconds |

`<main-venv-python>` is the main checkout's analytics-service `.venv/bin/python`, run with the cwd at the worktree's `analytics-service/`.

---

## Sampling Rate

- **After every task commit:** Run the quick run command
- **After every plan wave:** Run the full suite command plus the type check
- **Before `/gsd-verify-work`:** Full suite must be green
- **Max feedback latency:** 60 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 301-01-G1 | 01 | 1 | PROOF-01 | redaction | a planted amount (float, rounded float, int, hostile message) never reaches stdout or stderr | unit | quick run, `-k planted_amount` | ❌ W0 | ⬜ pending |
| 301-01-G2 | 01 | 1 | PROOF-01 | read-only | no write method resolves on the view; the source names none | unit | quick run, `-k "write"` | ❌ W0 | ⬜ pending |
| 301-01-G3 | 01 | 1 | PROOF-01 | — | each synthetic response yields its own verdict token | unit | quick run, `-k verdict` | ❌ W0 | ⬜ pending |
| 301-01-G4 | 01 | 1 | PROOF-01 | — | our wallet prices the non-stable coin; an unpriced coin never yields a comparison | unit | quick run, `-k "prices or unpriced"` | ❌ W0 | ⬜ pending |
| 301-01-G5 | 01 | 1 | PROOF-01 | — | each venue read goes out once; the gate replay reads the same snapshot | unit | quick run, `-k "once or replay"` | ❌ W0 | ⬜ pending |
| 301-01-G6 | 01 | 1 | PROOF-01 | wrong code on worker | the fingerprint is one line and moves with the vocabulary | unit | quick run, `-k fingerprint` | ❌ W0 | ⬜ pending |
| 301-02-G1 | 02 | 2 | PROOF-01 | T-301-10 | a haircut-shaped reply (totalWalletBalance collateral-weighted) no longer refuses | unit | `tests/test_nav_marks_bybit_uta.py::test_a_haircut_totalwalletbalance_no_longer_refuses` | ✅ | ⬜ pending |
| 301-02-G2 | 02 | 2 | PROOF-01 | T-301-10 | a real price disagreement still refuses `uta_wallet_mismatch`; the tolerance is not widened | unit | `tests/test_nav_marks_bybit_uta.py::test_a_real_price_disagreement_still_refuses_by_name` | ✅ | ⬜ pending |
| 301-02-G3 | 02 | 2 | PROOF-01 | T-301-11 | open profit equals the venue's totalPerpUPL, not totalPerpUPL plus the haircut | unit | `tests/test_nav_marks_bybit_uta.py::test_open_profit_equals_total_perp_upl_not_the_haircut_gap` | ✅ | ⬜ pending |
| 301-02-G4 | 02 | 2 | PROOF-01 | T-301-09 | each coin-row guard fails closed as `uta_totals_unreadable` | unit | `tests/test_nav_marks_bybit_uta.py::test_a_coin_row_that_does_not_sum_to_total_equity_is_unreadable`, `::test_a_coin_with_wallet_and_an_undefined_price_is_unreadable`, `::test_a_worthless_coin_at_zero_usd_value_still_marks` (a zero price is a zero leg, so the HEAD dust path keeps marking); the negative-price guard on a reply whose usdValue sum holds (neuter G4 d) | ✅ | ⬜ pending |
| 301-02-P9 | 02 | 2 | PROOF-01 | T-301-09 | a BTC holding with no usable close refuses `wallet_unpriced` by name (P-9) | unit | `tests/test_nav_marks_bybit_uta.py::test_a_btc_holding_with_no_usable_close_refuses_wallet_unpriced` | ✅ | ⬜ pending |
| 301-02-P13 | 02 | 2 | PROOF-01 | T-301-12 | a Binance wallet holding BTC gives the same mark tuple with and without a close (P-13, mark side) | unit | `tests/test_nav_marks_bybit_uta.py::test_binance_never_reads_the_btc_close` | ✅ | ⬜ pending |
| 301-03-G5 | 03 | 3 | PROOF-01 | T-301-13 | the anchor counts BTC at the stored close and only BTC (ETH stays out, neuter G5 d); garbled BTC is unreadable; no close read without BTC | unit | `tests/test_upnl_venues.py::test_btc_counts_in_the_bybit_anchor_at_the_stored_close`, `::test_eth_stays_out_of_the_bybit_anchor` and their siblings | ✅ | ⬜ pending |
| 301-03-G6 | 03 | 3 | PROOF-01 | T-301-14 | D-04 compares one BTC price on both sides and marks through a BTC move; a material ETH balance still refuses `wallet_basis_mismatch` (neuter G6 b) | unit | `tests/test_nav_marks_bybit_uta.py::test_btc_priced_at_one_price_on_both_sides_marks_through_a_move`, `::test_a_material_eth_balance_still_refuses_wallet_basis_mismatch` | ✅ | ⬜ pending |
| 301-03-P13 | 03 | 3 | PROOF-01 | T-301-15 | OKX and Binance never await the close reader (P-13, anchor side) | unit | `tests/test_upnl_venues.py::test_okx_and_binance_never_await_the_close_reader`, `tests/test_nav_marks_bybit_uta.py::test_binance_with_btc_still_refuses_wallet_basis_mismatch` | ✅ | ⬜ pending |
| 301-04-G7 | 04 | 4 | PROOF-01 | T-301-16, T-301-17, T-301-26 | each close-wait outcome: landed, deferred with no mark venue read (key and strategy mode), completed with `wallet_unpriced`, never deferred on a marked day, transient FAILED on an unreadable store, empty store never reaches the writer; the strategy-mode anchor equals the key-mode one (W3) | derive | `tests/test_bybit_btc_anchor_derive.py` (node ids in the plan, neuters a to h) | ❌ W0 (plan 04 creates it) | ⬜ pending |
| 301-05-G8 | 05 | 5 | PROOF-01 | T-301-18 | a stored row that wins the race is never rewritten | derive | `tests/test_bybit_btc_anchor_derive.py::test_a_stored_row_that_wins_the_race_is_never_rewritten` | ❌ W0 | ⬜ pending |
| 301-05-G9 | 05 | 5 | PROOF-01 | T-301-19, T-301-20 | the basis-change row is written once and keeps its first day; a refused mark, a found stored mark (P-7) and a Binance mark write none | unit, derive | `tests/test_bybit_btc_anchor_derive.py::test_the_basis_change_row_is_written_once_and_keeps_its_first_day`, `::test_a_refused_mark_writes_no_marker`, `::test_a_found_stored_mark_writes_no_marker`, `::test_a_binance_mark_writes_no_marker` | ❌ W0 | ⬜ pending |
| 301-05-G10 | 05 | 5 | PROOF-01 | T-301-18 | the first mark holding BTC has nav - open equal to the unweighted wallet (Phase 300's freeze base) | derive | `tests/test_bybit_btc_anchor_derive.py::test_the_first_mark_holding_btc_freezes_its_base_at_the_unweighted_wallet` | ❌ W0 | ⬜ pending |
| 301-05-P13 | 05 | 5 | PROOF-01 | T-301-15 | a Binance wallet holding BTC is unchanged at derive level and never reads the close (P-13) | derive | `tests/test_bybit_btc_anchor_derive.py::test_binance_with_btc_is_unchanged_at_derive_level` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/scripts/utamark_probe.py`
- [ ] `analytics-service/tests/test_utamark_probe.py`

- [ ] `analytics-service/tests/fixtures/bybit_uta_rows.py` (plan 02; used by plans 03 to 05)
- [ ] `analytics-service/tests/test_bybit_btc_anchor_derive.py` (plan 04; extended by plan 05)

No framework install.

Fix-plan commands (cwd the worktree's `analytics-service/`, `PY` derived from `--git-common-dir` as each plan states): quick run `"$PY" -m pytest tests/test_nav_marks_bybit_uta.py tests/test_nav_marks_l4_read.py tests/test_upnl_venues.py tests/test_bybit_first_mark_freeze.py tests/test_price_rule.py -q -p no:cacheprovider` (HEAD 04afc32a3 with the refusal-record and option-value files: 305 passed over seven files); the per-plan wider runs and the CI mypy command are in each plan's `<verify>`.

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| The probe's one run on the Railway backfill worker | SC-1 | Keys decrypt only on the worker; the run is a founder-approved production step the main session performs | The plan's run step list: merge, fingerprint, temporary start-command wrapper, read records from the log, restore, paste into `301-PROBE-RESULT.md` |
| The first post-deploy nightly mark, refusal row, key_inputs, marker row (its day against the change day, W4), the strategy side (W3), equity_curve and holdings reads | SC-2 (PROD half), SC-3 | Only PROD holds the night's result; read-only, Supabase MCP, marker query first, one query per call | `301-06-PLAN.md` Task 1, into `301-POSTFIX-RESULT.md` (check prints `POSTFIX_OK`) |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
