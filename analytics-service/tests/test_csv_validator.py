"""
Phase 15 / CSV-01..CSV-02: tests for the pandera-backed CSV validator.

11 tests covering:
- 6 CSV-02 rules (monotonic_dates, nav_non_zero, daily_return_lower_bound,
  daily_sharpe_sentinel, daily_returns_constant — the D-24 tests below
  (`test_d24_*`: a constant positive series rejected at every length and from
  a compounding-NAV yield under its own rule key since round-1 WR-01, one
  message, the constant-zero control); currency_usd_or_blank,
  qty_price_positive)
- empty bytes early-return
- happy-path daily_returns success envelope
- ValueError on unsupported fmt
- correlation_id None slot present on every return path
- weekend dates pass (regression — `_check_trading_window` was DROPPED 2026-04-30)
- PII redaction in preview rows (cross-AI revision 2026-04-30)
"""
from __future__ import annotations

import re

import pandas as pd
import pytest

from services.csv_validator import validate_csv


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _csv_bytes(df: pd.DataFrame) -> bytes:
    """Render a DataFrame to CSV bytes for validate_csv()."""
    return df.to_csv(index=False).encode("utf-8")


# A varied default series. D-24 (Phase 166.1): an exactly constant positive
# daily-returns CSV is REJECTED at every length, so a constant default would
# turn every "valid" fixture built from this helper into a rejection.
_VARIED_DAILY_RETURNS = (0.001, 0.002, -0.001, 0.003, -0.002)


def _daily_returns_df(
    n: int = 5,
    start: str = "2024-01-02",  # Tuesday — weekday baseline
    daily_return: float | None = None,
) -> pd.DataFrame:
    """Fabricate a monotonic, valid daily_returns CSV body.

    With no ``daily_return`` the series cycles ``_VARIED_DAILY_RETURNS``; a
    float still builds a constant series (D-24 rejects a positive one)."""
    if daily_return is None:
        values = [_VARIED_DAILY_RETURNS[i % len(_VARIED_DAILY_RETURNS)] for i in range(n)]
    else:
        values = [daily_return] * n
    return pd.DataFrame({
        "date": pd.date_range(start, periods=n, freq="D").strftime("%Y-%m-%d"),
        "daily_return": values,
    })


def _daily_nav_df(n: int = 5, start: str = "2024-01-02") -> pd.DataFrame:
    return pd.DataFrame({
        "date": pd.date_range(start, periods=n, freq="D").strftime("%Y-%m-%d"),
        "nav": [100.0 + i for i in range(n)],
    })


def _trades_df(n: int = 5, start: str = "2024-01-02") -> pd.DataFrame:
    return pd.DataFrame({
        "date": pd.date_range(start, periods=n, freq="D").strftime("%Y-%m-%d"),
        "side": ["buy"] * n,
        "qty": [1.0] * n,
        "price": [100.0] * n,
        "symbol": ["BTC-USD"] * n,
        "currency": ["USD"] * n,
    })


# ---------------------------------------------------------------------------
# Test 1 — empty bytes → ok=False with errors[0].rule == 'empty'
# ---------------------------------------------------------------------------

def test_empty_bytes_returns_empty_rule():
    result = validate_csv(b"", "daily_returns")
    assert result["ok"] is False
    assert result["errors"]
    assert result["errors"][0]["rule"] == "empty"
    assert result["correlation_id"] is None


# ---------------------------------------------------------------------------
# Test 2 — valid daily_returns CSV with 5 monotonic dates → ok=True
# ---------------------------------------------------------------------------

def test_valid_daily_returns_passes():
    df = _daily_returns_df(n=5)
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is True, f"Expected ok=True, got errors: {result.get('errors')}"
    assert result["preview"] is not None
    assert result["preview"]["row_count"] == 5
    # date_range is [first, last] non-empty strings
    assert result["preview"]["date_range"][0]
    assert result["preview"]["date_range"][1]
    assert result["correlation_id"] is None


# ---------------------------------------------------------------------------
# D-24 (Phase 166.1, founder decision 2026-09-26) — an exactly constant
# POSITIVE daily-returns CSV is REJECTED at every length, with ONE message.
#
# Before D-24 the verdict was decided by float summation: a short constant
# series has a standard deviation of exactly 0 and skipped the Sharpe
# sentinel (ACCEPTED), while a longer one leaves float residue, reached plan
# 01's D-04 residue branch and was REJECTED. A flat series carries no real
# returns data, so its length must not decide the verdict. The message names
# no number (D-04). A constant ZERO series is out of D-24's scope and keeps
# its accepted verdict.
# ---------------------------------------------------------------------------

_D24_LENGTHS = [2, 3, 5, 20, 120, 365]


def _sentinel_errors(result: dict) -> list[dict]:
    """The constant-series rejection. Since round-1 WR-01 it has its own rule
    key, `daily_returns_constant`: the Sharpe sentinel's label claims a Sharpe
    was measured, and a series that never changes has none."""
    return [e for e in result["errors"] if e["rule"] == "daily_returns_constant"]


def _d24_compounding_nav_yield_df() -> pd.DataFrame:
    """A constant yield taken the way the platform takes returns: pct_change
    over an exactly compounding NAV (residue std ~1e-16, never exactly 0)."""
    nav = pd.Series([100 * 1.0001 ** i for i in range(121)])
    returns = nav.pct_change().dropna().reset_index(drop=True)
    return pd.DataFrame({
        "date": pd.date_range("2024-01-02", periods=len(returns), freq="D").strftime(
            "%Y-%m-%d",
        ),
        "daily_return": list(returns),
    })


@pytest.mark.parametrize("n", _D24_LENGTHS)
def test_d24_constant_positive_daily_returns_rejected_at_every_length(n):
    df = _daily_returns_df(n=n, daily_return=0.001)
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is False, f"n={n}: a constant positive CSV was accepted"
    assert len(_sentinel_errors(result)) == 1, result["errors"]


def test_d24_pinned_five_row_constant_fixture_is_rejected():
    """D-24 flipped this fixture. The 5-row constant 0.001 frame was the
    happy-path fixture of `test_valid_daily_returns_passes` and was ACCEPTED
    before D-24 (its std is exactly 0, so the sentinel never ran). It is now
    REJECTED; the happy path moved to a varied series."""
    df = _daily_returns_df(n=5, daily_return=0.001)
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is False
    assert [e["rule"] for e in result["errors"]] == ["daily_returns_constant"]
    assert result["errors"][0]["row"] == 0, "a dataset-level rule has no row"


def test_d24_one_message_for_every_constant_positive_series_names_no_number():
    frames = [_daily_returns_df(n=n, daily_return=0.001) for n in _D24_LENGTHS]
    frames.append(_d24_compounding_nav_yield_df())
    messages = set()
    for df in frames:
        errors = _sentinel_errors(validate_csv(_csv_bytes(df), "daily_returns"))
        assert len(errors) == 1, f"{len(df)} rows: {errors}"
        messages.add(errors[0]["message"])
    assert len(messages) == 1, messages
    (message,) = messages
    assert not re.search(r"\d{7,}", message), message
    assert "e+" not in message.lower(), message


@pytest.mark.parametrize("n", [5, 120])
def test_d24_constant_zero_series_keeps_its_verdict(n):
    """Control: a constant 0.0 has no excess over the risk-free rate, so D-24
    leaves it out of scope and it stays ACCEPTED."""
    df = _daily_returns_df(n=n, daily_return=0.0)
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert _sentinel_errors(result) == []
    assert result["ok"] is True, result["errors"]


# ---------------------------------------------------------------------------
# Test 3 — date going backward at row 5 → monotonic_dates rule
# ---------------------------------------------------------------------------

def test_monotonic_dates_violation():
    df = pd.DataFrame({
        "date": [
            "2024-01-02",
            "2024-01-03",
            "2024-01-04",
            "2024-01-05",
            "2024-01-03",  # backward at row 5 (1-based)
        ],
        "daily_return": [0.001] * 5,
    })
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is False
    rules = {e["rule"] for e in result["errors"]}
    assert "monotonic_dates" in rules


# ---------------------------------------------------------------------------
# Test 4 — NAV=0 at row 3 → nav_non_zero rule
# ---------------------------------------------------------------------------

def test_nav_non_zero_violation():
    df = _daily_nav_df(n=5)
    df.loc[2, "nav"] = 0.0  # row 3 (0-based index 2)
    result = validate_csv(_csv_bytes(df), "daily_nav")
    assert result["ok"] is False
    rules = {e["rule"] for e in result["errors"]}
    assert "nav_non_zero" in rules


# ---------------------------------------------------------------------------
# Test 5 — daily_return=-1.5 at row 2 → daily_return_lower_bound rule
# ---------------------------------------------------------------------------

def test_daily_return_lower_bound_violation():
    # Bound is -100.0 (see csv_validator.py — widened 2026-05-07 to admit
    # percent-form CSVs and leveraged decimal returns). Use -150.0 so the
    # check still fires; this is sentinel-class garbage, not real data.
    df = _daily_returns_df(n=5)
    df.loc[1, "daily_return"] = -150.0
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is False
    rules = {e["rule"] for e in result["errors"]}
    assert "daily_return_lower_bound" in rules


def test_daily_return_accepts_negative_below_minus_one():
    # Regression: a -1.5 daily return must validate cleanly under the
    # widened bound. Pre-2026-05-07 this would have failed
    # daily_return_lower_bound; founder UAT (IQSF QuantumAlpha) blocked
    # because of it.
    df = _daily_returns_df(n=5)
    df.loc[1, "daily_return"] = -1.5
    result = validate_csv(_csv_bytes(df), "daily_returns", "decimal")
    rules = {e["rule"] for e in result["errors"]}
    assert "daily_return_lower_bound" not in rules
    assert -1.5 in [row["daily_return"] for row in result["daily_returns_series"] or []]


# QA report 2026-05-21 ISSUE-008. A user uploaded a `pnl` column
# (renamed to `daily_return`) with raw dollar PnL values — typical row
# values around |3.0|, which sit between the -100.0 floor and infinity
# so no per-row rule fires. The dataset-level sentinel detects the
# whole series by its median absolute value and flags it so the user
# can fix the unit rather than have it slip into the analytics pipeline
# and produce nonsense CAGR / Sharpe / Max DD downstream.
def test_dollar_form_daily_return_caught_by_sentinel():
    # 2026-05-25 update — the original fixture used values like
    # -3.29 / +1.71 which a 2026-05-25 user explicitly classified as
    # "percent without the % sign" (1.53 means 1.53%, not $1.53). The
    # auto-normalizer now divides those by 100 and the file passes.
    # Genuine dollar-PnL uploads have account-scale magnitudes (max
    # |x| well over 100), which exceeds the PERCENT_FORM_AUTO_NORM_UPPER
    # ceiling — the auto-normalizer skips them and the dollar-form
    # sentinel still rejects.
    # Median(|x|) ~= 285 — well above the 0.5 threshold AND well
    # above the 100 ceiling so auto-normalize cannot eat this fixture.
    df = pd.DataFrame({
        "date": pd.date_range("2024-01-02", periods=20, freq="D").strftime(
            "%Y-%m-%d",
        ),
        "daily_return": [
            -329.0, 171.0, -240.0, 410.0, -195.0, 255.0, -310.0, 120.0,
            -265.0, 385.0, -150.0, 210.0, -345.0, 425.0, -185.0, 295.0,
            -320.0, 165.0, -285.0, 305.0,
        ],
    })
    result = validate_csv(_csv_bytes(df), "daily_returns")
    rules = {e["rule"] for e in result["errors"]}
    assert "daily_return_dollar_form_sentinel" in rules
    assert result["ok"] is False
    # The error message has to be actionable — tell the user this looks
    # like dollar PnL and how to convert it.
    msg = next(
        e["message"] for e in result["errors"]
        if e["rule"] == "daily_return_dollar_form_sentinel"
    )
    assert "decimal" in msg.lower() or "dollar" in msg.lower()
    # And no auto-normalize info-flag — the ceiling blocks it.
    info_flags = result.get("info_flags") or []
    flag_rules = {f["rule"] for f in info_flags}
    assert "auto_normalized_percent_form" not in flag_rules


def test_dollar_form_sentinel_lets_normal_decimal_returns_through():
    # Regression: a plain decimal-return series with daily moves around
    # |0.01| must validate cleanly (the median absolute value sits well
    # below the 0.5 threshold). The series VARIES around |0.01|: D-24 rejects
    # an exactly constant positive series, which would not validate cleanly.
    values = [0.01, -0.012, 0.008, 0.011, -0.009]
    df = pd.DataFrame({
        "date": pd.date_range("2024-01-02", periods=20, freq="D").strftime("%Y-%m-%d"),
        "daily_return": [values[i % len(values)] for i in range(20)],
    })
    result = validate_csv(_csv_bytes(df), "daily_returns")
    rules = {e["rule"] for e in result["errors"]}
    assert "daily_return_dollar_form_sentinel" not in rules
    assert result["ok"] is True, result["errors"]


def test_dollar_form_sentinel_lets_leveraged_decimal_returns_through():
    # Regression: a leveraged decimal-return series that occasionally
    # dips below -1.0 still passes the sentinel — the median absolute
    # value is what matters, not the extremes. This protects the
    # widening done on 2026-05-07 for leveraged strategies.
    df = pd.DataFrame({
        "date": pd.date_range("2024-01-02", periods=20, freq="D").strftime(
            "%Y-%m-%d",
        ),
        # Mostly small daily moves, two extreme leverage days.
        "daily_return": (
            [0.02, -0.01, 0.015, -0.025, 0.018, -0.02, 0.022, -0.014]
            + [-1.5, -1.2]  # two extreme leveraged days
            + [0.019, -0.013, 0.024, -0.021, 0.011, -0.017, 0.026, -0.012]
            + [0.029, -0.018]
        ),
    })
    result = validate_csv(_csv_bytes(df), "daily_returns")
    rules = {e["rule"] for e in result["errors"]}
    assert "daily_return_dollar_form_sentinel" not in rules


# ---------------------------------------------------------------------------
# Test 6 — currency='EUR' at row 4 (trades) → currency_usd_or_blank rule
# ---------------------------------------------------------------------------

def test_currency_usd_or_blank_violation():
    df = _trades_df(n=5)
    df.loc[3, "currency"] = "EUR"  # row 4
    result = validate_csv(_csv_bytes(df), "trades")
    assert result["ok"] is False
    rules = {e["rule"] for e in result["errors"]}
    assert "currency_usd_or_blank" in rules


# ---------------------------------------------------------------------------
# Test 7 — BOTH monotonic_dates AND nav_non_zero violations (lazy collection)
# ---------------------------------------------------------------------------

def test_lazy_error_collection_returns_both_violations():
    df = _daily_nav_df(n=5)
    # Inject TWO violations:
    df.loc[2, "nav"] = 0.0  # nav_non_zero
    df.loc[4, "date"] = "2024-01-02"  # monotonic_dates (backward at last row)
    result = validate_csv(_csv_bytes(df), "daily_nav")
    assert result["ok"] is False
    rules = {e["rule"] for e in result["errors"]}
    assert "monotonic_dates" in rules
    assert "nav_non_zero" in rules


# ---------------------------------------------------------------------------
# Test 8 — invalid fmt raises ValueError
# ---------------------------------------------------------------------------

def test_invalid_fmt_raises_valueerror():
    with pytest.raises(ValueError):
        validate_csv(b"date,daily_return\n2024-01-02,0.001", "invalid_fmt")


# ---------------------------------------------------------------------------
# Test 9 — every envelope return path includes correlation_id=None
# ---------------------------------------------------------------------------

def test_correlation_id_slot_always_present():
    # success path (a varied series: D-24 rejects a constant positive one, and
    # asserting `ok` keeps this a real success rather than any envelope)
    ok_envelope = validate_csv(_csv_bytes(_daily_returns_df()), "daily_returns")
    assert ok_envelope["ok"] is True, ok_envelope["errors"]
    assert "correlation_id" in ok_envelope
    assert ok_envelope["correlation_id"] is None

    # empty path
    empty_envelope = validate_csv(b"", "daily_returns")
    assert "correlation_id" in empty_envelope
    assert empty_envelope["correlation_id"] is None

    # validation-fail path
    bad = _daily_returns_df(n=5)
    bad.loc[1, "daily_return"] = -1.5
    fail_envelope = validate_csv(_csv_bytes(bad), "daily_returns")
    assert "correlation_id" in fail_envelope
    assert fail_envelope["correlation_id"] is None


# ---------------------------------------------------------------------------
# Test 10 — weekend dates pass (regression: trading_window dropped 2026-04-30)
# ---------------------------------------------------------------------------

def test_weekend_dates_pass_regression():
    """A CSV with all weekend dates and otherwise valid daily_returns must pass.

    `_check_trading_window` was DROPPED 2026-04-30 because crypto trades 24/7.
    This test fails if the rule is ever re-added.
    """
    # 2024-01-06 (Sat), 07 (Sun), 13 (Sat), 14 (Sun), 20 (Sat) — all weekend
    df = pd.DataFrame({
        "date": [
            "2024-01-06",
            "2024-01-07",
            "2024-01-13",
            "2024-01-14",
            "2024-01-20",
        ],
        "daily_return": [0.001, 0.002, -0.001, 0.003, -0.002],
    })
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is True, (
        f"Weekend-only CSV must pass (trading_window rule dropped 2026-04-30). "
        f"Got errors: {result.get('errors')}"
    )
    rules = {e["rule"] for e in result["errors"]}
    assert "trading_window" not in rules


# ---------------------------------------------------------------------------
# Test 11 — PII redaction in preview.first_rows + preview.last_rows
# ---------------------------------------------------------------------------

def test_pii_undeclared_columns_dropped_from_preview():
    """Undeclared columns (potentially PII) must be DROPPED from the preview.

    Adversarial-review fix 2026-05-02: schema.strict='filter' drops undeclared
    columns from the validated DataFrame. Defense-in-depth: the preview
    projection is also restricted to declared schema columns so undeclared
    columns the redact regex does NOT match (e.g. 'ssn', 'phone_number') can
    never reach the UI either. The earlier behavior masked recognized PII
    column names in place but leaked unrecognized ones.

    Underlying validation still runs on the original DataFrame; only the
    preview serialization is filtered.
    """
    df = pd.DataFrame({
        "date": pd.date_range("2024-01-02", periods=5, freq="D").strftime("%Y-%m-%d"),
        # Varied: D-24 rejects an exactly constant positive series.
        "daily_return": [0.001, 0.002, -0.001, 0.003, -0.002],
        "account": ["acct-12345", "acct-67890", "acct-abcde", "acct-fghij", "acct-klmno"],
        "customer_email": ["a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com"],
        "wallet_address": ["0xabc", "0xdef", "0x111", "0x222", "0x333"],
        "ssn": ["111-22-3333"] * 5,  # NOT matched by PII regex; pre-fix would leak.
    })
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is True, f"Expected ok=True, got errors: {result.get('errors')}"

    preview = result["preview"]
    assert preview is not None

    # `columns_detected` and preview rows must contain ONLY declared columns.
    declared = {"date", "daily_return", "currency"}
    assert set(preview["columns_detected"]).issubset(declared), (
        f"Preview leaked undeclared columns: {preview['columns_detected']!r}"
    )
    for row in [*preview["first_rows"], *preview["last_rows"]]:
        assert "account" not in row, "account leaked into preview row"
        assert "customer_email" not in row, "customer_email leaked into preview row"
        assert "wallet_address" not in row, "wallet_address leaked into preview row"
        assert "ssn" not in row, "ssn leaked into preview row"
        # Declared columns pass through unchanged
        assert row["daily_return"] in {0.001, 0.002, -0.001, 0.003, -0.002}
        assert row["date"]  # non-empty


def test_redact_preview_masks_declared_pii_named_column():
    """If a declared schema column happens to match the PII regex, its values
    are still masked at the preview layer (defense in depth).

    The existing schema declares only date / daily_return / currency / nav /
    qty / price / symbol / side, none of which match the PII regex. This test
    exercises the `_redact_preview` helper directly to verify the masking
    contract has not regressed.
    """
    from services.csv_validator import _redact_preview

    rows = [{"date": "2024-01-02", "user_id": "u-123", "daily_return": 0.01}]
    masked = _redact_preview(rows)
    assert masked[0]["user_id"] == "***"
    assert masked[0]["date"] == "2024-01-02"
    assert masked[0]["daily_return"] == 0.01


# ---------------------------------------------------------------------------
# Test 13 — duplicate consecutive dates fail strict-monotonic check
# (regression for adversarial-review fix 2026-05-02; pandas
# `is_monotonic_increasing` accepts equal consecutive values which would
# silently double-count days downstream).
# ---------------------------------------------------------------------------

def test_strictly_increasing_rejects_duplicate_dates():
    df = pd.DataFrame({
        "date": ["2024-01-02", "2024-01-03", "2024-01-03", "2024-01-04"],
        "daily_return": [0.01, 0.02, 0.03, 0.04],
    })
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is False, "Duplicate dates must fail validation"
    rules = {e["rule"] for e in result["errors"]}
    assert "monotonic_dates" in rules, (
        f"Expected monotonic_dates violation, got rules: {rules}"
    )


# ---------------------------------------------------------------------------
# Phase 19.1 / CSV → analytics pipeline Task 4. validate_csv() envelope must
# include the full daily-return series for ok=True daily_returns and
# daily_nav uploads so the wizard can forward it to csv-finalize for
# persistence. Trades format omits the key entirely.
# Re-derived from PR #270 commit 8611ae1c.
# ---------------------------------------------------------------------------

def test_validate_envelope_includes_daily_returns_series_for_daily_returns():
    """Test 1 — daily_returns format: series is the validated rows verbatim,
    each entry shaped {"date": "YYYY-MM-DD", "daily_return": float}."""
    # Varied returns to stay below the 10.0 daily Sharpe sentinel.
    df = pd.DataFrame({
        "date": pd.date_range("2024-01-02", periods=10, freq="D").strftime("%Y-%m-%d"),
        "daily_return": [0.001, 0.002, 0.003, 0.001, 0.002,
                         0.003, 0.001, 0.002, 0.003, 0.001],
    })
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is True
    assert "daily_returns_series" in result
    series = result["daily_returns_series"]
    assert len(series) == 10
    for row in series:
        assert "date" in row
        assert "daily_return" in row
        assert isinstance(row["daily_return"], float)


def test_validate_envelope_includes_daily_returns_series_for_daily_nav():
    """Test 2 — daily_nav format: series equals pct_change().dropna() of NAV,
    so an N-row NAV input produces an N-1 row return series."""
    df = _daily_nav_df(n=5)
    result = validate_csv(_csv_bytes(df), "daily_nav")
    assert result["ok"] is True
    assert "daily_returns_series" in result
    series = result["daily_returns_series"]
    assert len(series) == 4  # 5 NAV rows - 1 (first pct_change is NaN, dropped)
    # First derived return: (101 - 100) / 100 = 0.01
    assert abs(series[0]["daily_return"] - 0.01) < 1e-9


def test_validate_envelope_omits_daily_returns_series_for_trades():
    """Test 3 — trades format: key absent from envelope (not present, not None)."""
    df = _trades_df(n=5)
    result = validate_csv(_csv_bytes(df), "trades")
    # trades format produces no daily-return series — Phase 19.1 reserves
    # the new pipeline for daily_returns + daily_nav uploads only.
    assert "daily_returns_series" not in result


def test_validate_envelope_daily_returns_series_handles_sparse_calendar():
    """Test 4 — a series that skips weekends round-trips through
    daily_returns_series without raising. compute_all_metrics downstream
    must accept gappy daily series, which means the envelope must too."""
    # 5 weekday-only rows over 7 calendar days (Mon-Fri).
    dates = ["2024-01-08", "2024-01-09", "2024-01-10", "2024-01-11", "2024-01-12"]
    df = pd.DataFrame({
        "date": dates,
        "daily_return": [0.001, 0.002, -0.001, 0.003, 0.002],
    })
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is True, f"Expected ok=True, errors: {result.get('errors')}"
    assert "daily_returns_series" in result
    series = result["daily_returns_series"]
    assert len(series) == 5
    # All five dates must be present in the envelope verbatim.
    series_dates = {row["date"] for row in series}
    assert series_dates == set(dates)


def test_validate_envelope_daily_returns_series_stringifies_dates():
    """Test 5 — when the validated DataFrame holds the date column as
    pd.Timestamp / datetime.date objects (which pandera coerces it to),
    daily_returns_series[i]["date"] must be the YYYY-MM-DD string form,
    not the typed object. Downstream JSON serialization depends on this."""
    df = pd.DataFrame({
        "date": pd.date_range("2024-01-02", periods=3, freq="D").strftime("%Y-%m-%d"),
        "daily_return": [0.001, 0.002, 0.003],
    })
    result = validate_csv(_csv_bytes(df), "daily_returns")
    assert result["ok"] is True
    assert "daily_returns_series" in result
    for row in result["daily_returns_series"]:
        assert isinstance(row["date"], str), (
            f"date must be str, got {type(row['date']).__name__}: {row['date']!r}"
        )
        # Must match YYYY-MM-DD pattern exactly.
        import re
        assert re.match(r"^\d{4}-\d{2}-\d{2}$", row["date"]), (
            f"date {row['date']!r} not in YYYY-MM-DD form"
        )


# ---------------------------------------------------------------------------
# 161-03 / WIZERR-13 — the per-row breakdown's DATA half must not leak the
# literal not-a-number string, and must not echo untrusted cell contents.
#
# ⚠️ MEASURED FIRST, NOT REASONED. Driving a daily_returns upload that is
# missing its `daily_return` column through `validate_csv` at pre-fix HEAD
# produced, verbatim:
#
#     Column 'nan' failed rule 'column_in_dataframe' at row 0.
#
# `column_in_dataframe` is a DATAFRAME-level pandera check: there is no column
# to name, so `failure_cases.column` comes back as a float NaN and the
# f-string rendered its `str()`. The wizard prints that sentence unchanged —
# `formatColumnInDataframeMessage`'s narrow regex expects "Column 'x' failed:
# y" (a shape this producer has never emitted) and falls through to the raw
# message. So the user is told a column called `nan` failed.
#
# The fix omits the column clause when there is no column, rather than
# inventing a name for it.
# ---------------------------------------------------------------------------

def _daily_returns_df_missing_the_return_column() -> pd.DataFrame:
    """A well-formed daily_returns file whose value column is misnamed.

    Drives the DATAFRAME-level `column_in_dataframe` check — the real loop,
    not a hand-built failure_cases frame, so what is tested is the wiring.
    """
    return pd.DataFrame({
        "date": pd.date_range("2024-01-02", periods=3, freq="D").strftime("%Y-%m-%d"),
        # The schema wants `daily_return`; this file calls it something else.
        "return_pct": [0.001, 0.002, 0.003],
    })


def test_dataframe_level_failure_never_renders_the_literal_nan():
    """WIZERR-13 — the not-a-number literal must not reach user copy."""
    result = validate_csv(
        _csv_bytes(_daily_returns_df_missing_the_return_column()), "daily_returns"
    )
    assert result["ok"] is False
    errors = result["errors"]
    assert errors, "the fixture produced no errors — it is not exercising the loop"
    for err in errors:
        message = err["message"]
        # GUARD BEFORE THE SUBSTRING ASSERTION. `"" in anything` is True in
        # Python, so a blanked message would satisfy `not in` vacuously and a
        # blanked needle would satisfy `in` vacuously. Pin both ends.
        assert isinstance(message, str) and len(message) > 20, (
            f"message is too short to be a sentence: {message!r}"
        )
        assert "nan" not in message.lower(), (
            "the per-row breakdown named a column called 'nan' — the float "
            f"NaN pandera reports for a dataframe-level check: {message!r}"
        )


def test_dataframe_level_failure_omits_the_column_clause_entirely():
    """WIZERR-13 — no column, no column clause (and no dangling separator).

    ⚠️ 161-REVIEW / CR-02 RE-POINTED THIS ORACLE, and the reason is recorded
    rather than the number quietly bumped. It used to expect
    ``Failed rule 'column_in_dataframe' at row 0.`` — i.e. it PINNED the
    fabricated row number 161-03 left behind while removing the fabricated
    column name. A dataframe-level check has no row for exactly the reason it
    has no column (pandera reports ``index`` as NaN alongside ``column``), and
    rows in this sentence are 1-based, so there is no row 0 to name.
    """
    result = validate_csv(
        _csv_bytes(_daily_returns_df_missing_the_return_column()), "daily_returns"
    )
    dataframe_level = [
        e for e in result["errors"] if e["rule"] == "column_in_dataframe"
    ]
    assert dataframe_level, (
        "the fixture did not drive a dataframe-level check — rules seen: "
        f"{sorted({e['rule'] for e in result['errors']})}"
    )
    # Hand-typed oracle: the SENTENCE, not the producer's own f-string.
    # 170.1-01 / D-10 RE-POINTED THIS ORACLE: the generic "Failed rule
    # 'column_in_dataframe'." told a founder nothing; the producer now names the
    # SCHEMA's expected column in plain words and carries it as `column`.
    assert (
        dataframe_level[0]["message"] == "Your file has no daily_return column."
    ), dataframe_level[0]["message"]
    assert dataframe_level[0]["column"] == "daily_return", dataframe_level[0]


def test_dataframe_level_failure_names_no_row_number_at_all():
    """161-REVIEW / CR-02 — the SENTENCE carries no row, in any wording.

    The equality above is the exact oracle; this is the CLASS pin, so a future
    rewording cannot re-introduce a fabricated index under a different phrase
    ("on row 0", "line 0", "at index 0"). Every needle is checked against a
    haystack that is asserted to be a real sentence first — ``"" in anything``
    is ``True`` in Python, so an emptied message would satisfy every ``not in``
    below while asserting nothing.
    """
    result = validate_csv(
        _csv_bytes(_daily_returns_df_missing_the_return_column()), "daily_returns"
    )
    dataframe_level = [
        e for e in result["errors"] if e["rule"] == "column_in_dataframe"
    ]
    assert dataframe_level, "the fixture did not drive a dataframe-level check"
    err = dataframe_level[0]
    message = err["message"]
    assert isinstance(message, str) and len(message) > 20, (
        f"message is too short to be a sentence: {message!r}"
    )
    # No digit anywhere in the sentence — the strongest available form of "this
    # copy names no number", and true of this arm because neither the rule name
    # nor the template carries one.
    assert not any(ch.isdigit() for ch in message), (
        "the per-row breakdown printed a number for a failure that has no row: "
        f"{message!r}"
    )
    for phrase in ("at row", "row 0", "line 0", "index 0"):
        assert len(phrase) > 4
        assert phrase not in message.lower(), (
            f"the sentence names a row it does not have ({phrase!r}): {message!r}"
        )
    # ⭐ AND THE WIRE SENTINEL SURVIVES. `0` stays on the `row` field — the
    # typed shape is an int and `_forwarded_pandera_rows` projects it — so the
    # fix is "do not INTERPOLATE the sentinel", never "drop the field". The
    # renderer is what reads it and suppresses its own `Row N:` prefix.
    assert err["row"] == 0, err


def test_a_real_column_still_gets_its_column_clause():
    """POSITIVE COUNTERPART — without this, "omit the clause" is satisfied by
    dropping it for every error, which would delete the panel's most useful
    field on every column-level rule."""
    df = _daily_returns_df(n=5)
    df.loc[1, "daily_return"] = -150.0  # daily_return_lower_bound, row 2
    result = validate_csv(_csv_bytes(df), "daily_returns")
    bounded = [
        e for e in result["errors"] if e["rule"] == "daily_return_lower_bound"
    ]
    assert bounded, "fixture did not fire daily_return_lower_bound"
    assert (
        bounded[0]["message"]
        == "Column 'daily_return' failed rule 'daily_return_lower_bound' at row 2."
    ), bounded[0]["message"]


def test_no_produced_error_carries_the_raw_failing_cell():
    """T-161-07 — the wire shape is exactly {rule, row, message}.

    `failure_case` is untrusted CSV content (it can carry PII) and this
    envelope is persisted into strategy_verifications metadata. A row that
    grew a fourth key would carry it there silently.
    """
    df = _trades_df(n=5)
    df.loc[3, "currency"] = "EUR"
    result = validate_csv(_csv_bytes(df), "trades")
    assert result["errors"], "fixture produced no errors"
    for err in result["errors"]:
        # 170.1-01 / D-10: `column` (the SCHEMA key, never a cell) may ride
        # along; nothing else may. The cell-bearing `failure_case` stays out.
        assert set(err.keys()) in (
            {"rule", "row", "message"},
            {"rule", "row", "message", "column"},
        ), sorted(err.keys())
        assert "failure_case" not in err
    # `column` is present exactly when the producer had a schema column to name.
    currency_errors = [e for e in result["errors"] if e["rule"] == "currency_usd_or_blank"]
    assert currency_errors, [e["rule"] for e in result["errors"]]
    assert all(e.get("column") == "currency" for e in currency_errors), currency_errors


def test_the_failing_cell_value_is_not_echoed_into_the_message():
    """T-161-07, the value half of the same discipline — a distinctive cell
    value must not appear anywhere in the produced copy."""
    # A currency token that could not be produced by the templated sentence.
    marker = "ZZPIILEAK"
    df = _trades_df(n=5)
    df.loc[3, "currency"] = marker
    result = validate_csv(_csv_bytes(df), "trades")
    assert result["errors"], "fixture produced no errors"
    for err in result["errors"]:
        assert len(marker) > 4  # the needle is real, not blank
        assert marker not in err["message"], err["message"]


# ---------------------------------------------------------------------------
# 170.1-01 / D-10 — the founder's routed specimen: a `date,daily_return` file
# validated as `trades` printed the generic failed-rule sentence five times.
# ---------------------------------------------------------------------------

def test_routed_specimen_names_each_missing_trades_column():
    """A daily-returns shaped file under fmt "trades" is missing exactly five
    columns, and each one is named in plain words with a first-class field."""
    raw = b"date,daily_return\n2024-01-02,0.001\n2024-01-03,0.002\n"
    result = validate_csv(raw, "trades")
    missing = [e for e in result["errors"] if e["rule"] == "column_in_dataframe"]
    assert len(missing) == 5, [e["message"] for e in result["errors"]]
    assert {e["column"] for e in missing} == {
        "side", "qty", "price", "symbol", "currency",
    }
    for e in missing:
        assert e["message"] == f"Your file has no {e['column']} column.", e
        assert e["row"] == 0, e


# ---------------------------------------------------------------------------
# 170.1-01 / D-10, R-3 — `column` on every other pandera row comes from the
# SCHEMA key only, `failure_case` is read for column_in_dataframe alone, and
# bespoke producer messages are untouched.
# ---------------------------------------------------------------------------

def test_blank_cell_row_carries_its_schema_column_and_keeps_its_message():
    df = _daily_returns_df(n=5)
    df.loc[2, "daily_return"] = None
    result = validate_csv(_csv_bytes(df), "daily_returns")
    nulls = [e for e in result["errors"] if e["rule"] == "not_nullable"]
    assert nulls, [e["rule"] for e in result["errors"]]
    assert nulls[0]["column"] == "daily_return", nulls[0]
    # The renderer (170.1-02) keys off this substring; it must survive.
    assert "failed rule '" in nulls[0]["message"], nulls[0]["message"]
    assert nulls[0]["message"] == (
        "Column 'daily_return' failed rule 'not_nullable' at row 3."
    ), nulls[0]["message"]


def test_neither_a_header_nor_a_cell_marker_reaches_any_message_or_column():
    """T-170.1-09 / T-170.1-11 — a distinctive HEADER and a distinctive CELL
    VALUE, both in one file, appear nowhere in the produced errors."""
    header_marker = "ZZHDRLEAKCOL"
    cell_marker = "ZZCELLLEAKVAL"
    df = _trades_df(n=5)
    # `qty` is now absent (column_in_dataframe fires) and the file carries a
    # header the schema never heard of.
    df = df.rename(columns={"qty": header_marker})
    df.loc[3, "currency"] = cell_marker
    result = validate_csv(_csv_bytes(df), "trades")
    rules = {e["rule"] for e in result["errors"]}
    assert "column_in_dataframe" in rules, rules
    assert "currency_usd_or_blank" in rules, rules
    # A rule whose pandera `failure_case` IS the raw cell (a bound check on a
    # numeric column): the string-cell marker above cannot prove this arm, so a
    # distinctive out-of-bounds number rides in a second file.
    numeric_marker = "-987654.321"
    bounded = validate_csv(
        _csv_bytes(pd.DataFrame({
            "date": ["2024-01-02", "2024-01-03", "2024-01-04"],
            "daily_return": [0.01, float(numeric_marker), 0.02],
        })),
        "daily_returns",
    )
    assert any(
        e["rule"] == "daily_return_lower_bound" for e in bounded["errors"]
    ), bounded["errors"]
    produced = result["errors"] + bounded["errors"]
    for needle in (header_marker, cell_marker, numeric_marker):
        assert len(needle) > 4  # the needle is real, not blank
        for err in produced:
            assert needle not in err["message"], err
            assert needle not in str(err.get("column", "")), err
    missing = [e for e in result["errors"] if e["rule"] == "column_in_dataframe"]
    assert [e["column"] for e in missing] == ["qty"], missing


def test_bespoke_producer_messages_are_byte_unchanged():
    """R-3 — too_many_rows and date_format_ambiguous keep their exact wording
    and gain no `column`."""
    import datetime as _dt

    from services.csv_validator import MAX_INGEST_ROWS

    base = _dt.date(2000, 1, 1)
    lines = ["date,daily_return"] + [
        f"{(base + _dt.timedelta(days=i)).isoformat()},0.001"
        for i in range(MAX_INGEST_ROWS + 5)
    ]
    big = validate_csv("\n".join(lines).encode("utf-8"), "daily_returns")
    assert big["errors"] == [{
        "rule": "too_many_rows",
        "row": 0,
        "message": (
            f"CSV exceeds the {MAX_INGEST_ROWS}-row limit "
            f"(got {MAX_INGEST_ROWS + 5} rows)."
        ),
    }], big["errors"]

    ambiguous = validate_csv(
        b"date,daily_return\n01/02/2023,0.01\n02/02/2023,0.02\n03/02/2023,-0.01\n",
        "daily_returns",
    )
    amb = [e for e in ambiguous["errors"] if e["rule"] == "date_format_ambiguous"]
    assert amb == [{
        "rule": "date_format_ambiguous",
        "row": 0,
        "message": (
            "Could not determine the date format — these dates are "
            "ambiguous (each could be DD/MM/YYYY or MM/DD/YYYY). Please "
            "re-upload with ISO dates in YYYY-MM-DD format."
        ),
    }], ambiguous["errors"]
