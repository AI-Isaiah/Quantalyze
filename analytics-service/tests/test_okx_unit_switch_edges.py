"""Phase 261 UNITSWITCHEDGES: derive-level edges of the OKX unit switch.

This plan (261-04) adds R3-02. The coordinator's decision of 2026-12-01 (CONTEXT ``### R3-02``,
option A of three), quoted verbatim: "the record gains an ``account_binding`` beside the existing
``key_binding``. It is an HMAC-SHA256 of (the record's scope + the key's ``api_keys.venue_account_id``,
the OKX ``account/config`` uid) under an existing server-side secret, never the uid itself and never
a plain hash ... A stored record is accepted when EITHER binding matches the current key; every
derive rewrites both. A key with no stamped ``venue_account_id``, or a worker with no secret, writes
and matches the key binding only (today's behaviour). No migration."

Plan 261-06 adds R3-07 and R3-04 at the derive, and the key-mode arms. Founder ruling 2026-12-01
("Estimate from holdings"), CONTEXT ``### R3-07``, quoted: the estimate "fails closed: any skipped
spot row in the mixed span counts as a missing day (all or nothing applies)"; and the coordinator's
option A for the fallback: "all or nothing per run ... its mixed days are withheld by name (the
Phase 256 behaviour) and the row carries a DQ warning ``mixed_days_unvalued``". The key-mode
fallback is RE-RULED (CONTEXT 2026-12-01, option A): "in the no-estimate fallback, key mode stays
exactly as Phase 256 left it. The withheld days are NOT added to ``key_inputs.unpriced_days``".

Plan 07 appends R3-05 and SF3-01 below. R3-05 (CONTEXT ``### R3-05``), quoted: "By the same rule as
apply_marks: the amount placed_flow_instants moves into first_mark counts as a flow ON first_mark in
the early run and is left out of first_mark + 1, so the early run and the apply agree; the first
mark's read_at and the derive's flow instants reach the builder as inputs (the builder stays pure)".
SF3-01 (CONTEXT ``### SF3-01``), quoted: "The record persists mixed_from_day (an ISO day, additive
field in unit_segments v1 and in the key_inputs record); the derive uses the earlier of the census
first day and the stored day, and the stored one when the census has no coin bill".

Synthetic amounts and a synthetic 17-digit uid only (the R3-01 lesson: a uid of that shape is
brute-forceable from a plain hash, which is why the binding is keyed).

PROOF-01 (each neuter restored from a byte backup, ``cmp`` silent, then GREEN; the verbatim output
is in the plan SUMMARY):

| neuter | what it does | arms it turns RED |
|---|---|---|
| N1 | the read loses its account-binding arm | ``repoint_inside``, ``repoint_beyond`` |
| N2 | the write omits ``account_binding`` | ``repoint_inside``, ``repoint_beyond``, the uid-leak arm (x2), ``repoint_key_mode`` |
| N3 | the read accepts any record carrying an ``account_binding``, without comparing | ``repoint_to_another_account``, ``repoint_with_an_unstamped_key`` |
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import re
from datetime import datetime, time as dtime, timezone
from typing import Any

import pandas as pd
import pytest

from services.allocator_equity_compose import compose_allocator_equity, read_native_key_inputs
from services.allocator_equity_derive import read_dropped_day_pnl, read_realized_terminal
from services.job_worker import DispatchOutcome
from services.nav_marks import StoredMark
from services.unit_switch import SplitPnl, UnitSwitch, split_daily_pnl_at_switch
from services.unit_switch_series import SwitchedSeries, build_switched_series
from tests.fixtures.okx_unit_switch_derive_harness import (
    EQUITY_USD,
    Calendar,
    SwitchedDeriveCapture,
    bill,
    founder_bills,
    founder_closes,
    run_switched_derive,
)
from tests.test_okx_unit_switch_derive import (
    _mixed_holdings_rows,
    _mixed_holdings_rows_missing_one_day,
)

UID = "12345678901234567"
OTHER_UID = "76543210987654321"
REFUSAL_FLAG = "daily_pnl_non_usd_okx"


def _new_key_holdings(cal: Calendar) -> list[dict[str, Any]]:
    """What a replacement key has stored: a short history of the all-coin account (spot BTC and
    USDT, asof days -5 to -1), none of the USDT days the old key held before the switch."""
    rows: list[dict[str, Any]] = []
    for back in range(5, 0, -1):
        rows.append(
            {"symbol": "BTC", "value_usd": "99700", "asof": cal.day(back), "holding_type": "spot"}
        )
        rows.append(
            {"symbol": "USDT", "value_usd": "300", "asof": cal.day(back), "holding_type": "spot"}
        )
    return rows


def _aged_bills(cal: Calendar) -> list[dict[str, str]]:
    """The founder-shaped bills plus two USDT days inside a 5-day bills window (days -3 and -2):
    with ``OKX_BILLS_REACH_DAYS`` cut to 5, every coin bill is outside the window."""
    return [
        *founder_bills(cal),
        bill(20, cal, 3, "USDT", "5", "-1"),
        bill(21, cal, 2, "USDT", "4", "-0.5"),
    ]


def _assert_refused_ambiguous(run: SwitchedDeriveCapture) -> None:
    """The permanent ``ambiguous_boundary`` refusal: what a re-pointed key got before R3-02, and
    still gets whenever the record cannot be bound to it."""
    result = run.result
    assert result is not None and result.outcome == DispatchOutcome.FAILED, result
    assert result.error_message == (
        f"derive_broker_dailies: realized read incomplete ({REFUSAL_FLAG}; unit switch: ambiguous_boundary)"
    )
    assert result.error_kind == "permanent"
    assert "unit_segments" not in run.prestamp or run.prestamp.get("unit_segments") is None


async def _first_derive_and_record(cal: Calendar) -> dict[str, Any]:
    """The founder-shaped account derived on its first key; returns the stored record."""
    first = await run_switched_derive(cal=cal, key_id="key-old", venue_account_id=UID)
    assert first.result is not None and first.result.outcome == DispatchOutcome.DONE, first.result
    record: dict[str, Any] = first.prestamp["unit_segments"]
    return record


class TestARepointedKeyOnTheSameAccountKeepsItsSwitch:
    """R3-02. OKX has no in-place key rotation, so the realistic re-point adds a replacement key on
    the same account. The stored record is evidence about the ACCOUNT, so it is kept."""

    async def test_repoint_inside_the_bills_window_keeps_the_switch(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from services import job_worker

        monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")
        cal = Calendar.now()
        first = await run_switched_derive(cal=cal, key_id="key-old", venue_account_id=UID)
        assert first.result is not None and first.result.outcome == DispatchOutcome.DONE, first.result
        stored = first.prestamp["unit_segments"]

        run = await run_switched_derive(
            cal=cal,
            key_id="key-new",
            venue_account_id=UID,
            holdings_rows=_new_key_holdings(cal),
            stored_analytics_row={"unit_segments": stored},
        )

        # Outcome first, so a failure names the permanent ``ambiguous_boundary`` refusal.
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        assert run.prestamp["data_quality_flags"]["unit_switch"] == {
            "coin": "BTC",
            "last_usd_day": cal.day(14),
            "first_coin_return_day": cal.day(13),
        }
        record = run.prestamp["unit_segments"]
        assert record["key_binding"] == job_worker._key_binding("key-new", "strat-sw")
        assert record["account_binding"] == stored["account_binding"]

    async def test_repoint_beyond_the_bills_window_keeps_the_switch(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Beyond the bills window the coin bills have aged out, so the stored record is the only
        evidence of the switch. Before R3-02 a re-point dropped it silently: DONE with
        ``unit_segments`` null and no ``unit_switch`` flag."""
        import services.exchange as ex

        monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")
        cal = Calendar.now()
        stored = await _first_derive_and_record(cal)

        monkeypatch.setattr(ex, "OKX_BILLS_REACH_DAYS", 5)
        run = await run_switched_derive(
            cal=cal,
            key_id="key-new",
            venue_account_id=UID,
            bills=_aged_bills(cal),
            holdings_rows=_new_key_holdings(cal),
            stored_analytics_row={"unit_segments": stored},
        )

        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        # The silent loss is a DONE derive with a null record, so assert the record first.
        assert run.prestamp["unit_segments"] is not None, "the stored switch was silently lost"
        assert run.prestamp["data_quality_flags"].get("unit_switch") == {
            "coin": "BTC",
            "last_usd_day": cal.day(14),
            "first_coin_return_day": cal.day(13),
        }
        usd_seg, _coin_seg = run.prestamp["unit_segments"]["segments"]
        assert usd_seg["returns"] == stored["segments"][0]["returns"]


class TestARepointKeepsOnlyWhatTheBindingProves:
    """The locked fallbacks: what a re-point still does when the account cannot be proven the same."""

    async def test_repoint_to_another_account_derives_from_scratch(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """R2-05 stands: a DIFFERENT account must not inherit the old account's switch (T-261-10)."""
        monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")
        cal = Calendar.now()
        stored = await _first_derive_and_record(cal)
        usdt_only = [
            {"symbol": "USDT", "value_usd": "100000", "asof": cal.day(back), "holding_type": "spot"}
            for back in range(20, 0, -1)
        ]
        run = await run_switched_derive(
            cal=cal,
            key_id="key-new",
            venue_account_id=OTHER_UID,
            bills=[bill(1, cal, 18, "USDT", "10", "-1"), bill(2, cal, 16, "USDT", "4", "-0.5")],
            holdings_rows=usdt_only,
            balance_details=[{"ccy": "USDT", "eq": "200000", "eqUsd": "200000"}],
            stored_analytics_row={"unit_segments": stored},
        )
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        assert "unit_switch" not in run.prestamp["data_quality_flags"]
        assert run.prestamp["unit_segments"] is None

    async def test_repoint_with_an_unstamped_key_matches_the_key_binding_only(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A replacement key not yet stamped with its account uid cannot be proven to be on the
        same account, so the record is not bound to it: today's behaviour, the locked fallback."""
        monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")
        cal = Calendar.now()
        stored = await _first_derive_and_record(cal)
        run = await run_switched_derive(
            cal=cal,
            key_id="key-new",
            venue_account_id=None,
            holdings_rows=_new_key_holdings(cal),
            stored_analytics_row={"unit_segments": stored},
        )
        _assert_refused_ambiguous(run)

    async def test_repoint_with_no_secret_matches_the_key_binding_only(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A worker with no ``INTERNAL_API_TOKEN`` cannot compute the account binding: it writes
        the key binding only and matches on it only."""
        monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")
        cal = Calendar.now()
        stored = await _first_derive_and_record(cal)
        monkeypatch.delenv("INTERNAL_API_TOKEN", raising=False)

        run = await run_switched_derive(
            cal=cal,
            key_id="key-new",
            venue_account_id=UID,
            holdings_rows=_new_key_holdings(cal),
            stored_analytics_row={"unit_segments": stored},
        )
        _assert_refused_ambiguous(run)

        # And what it writes carries no account binding (present-only).
        unsecured = await run_switched_derive(cal=cal, key_id="key-old", venue_account_id=UID)
        assert unsecured.result is not None and unsecured.result.outcome == DispatchOutcome.DONE
        assert "account_binding" not in unsecured.prestamp["unit_segments"]
        assert "key_binding" in unsecured.prestamp["unit_segments"]

    async def test_repoint_key_mode_writes_both_bindings(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Key mode writes both bindings from the one payload function. It is inert there: the
        key-mode record is read by key id (``key_inputs:<key>``), so a re-pointed key has no record
        and derives from scratch, a recorded limit."""
        from services import job_worker

        monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")
        run = await run_switched_derive(key_mode=True, venue_account_id=UID)
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        (row,) = [
            payload
            for name, payload, _c in run.upserts
            if name == "allocator_equity_derived" and str(payload["kind"]).startswith("key_inputs:")
        ]
        record = row["payload"]["unit_segments"]
        assert record["key_binding"] == job_worker._key_binding("key-sw", "user-sw")
        assert record.get("account_binding") == job_worker._account_binding(UID, "user-sw")


_JOB_WORKER_LOGGER = "quantalyze.analytics.job_worker"


def _key_inputs_record(run: SwitchedDeriveCapture) -> dict[str, Any]:
    (row,) = [
        payload
        for name, payload, _c in run.upserts
        if name == "allocator_equity_derived" and str(payload["kind"]).startswith("key_inputs:")
    ]
    record: dict[str, Any] = row["payload"]["unit_segments"]
    return record


class TestTheAccountBindingNeverLeaksTheUidAndTheWarningNamesNoId:
    """T-261-08, T-261-09, T-261-12: the record is anon-readable for a published strategy and logs
    leave the database's trust boundary."""

    @pytest.mark.parametrize(("key_mode", "scope"), [(False, "strat-sw"), (True, "user-sw")])
    async def test_repoint_record_never_carries_the_uid_or_an_unkeyed_digest_of_it(
        self, monkeypatch: pytest.MonkeyPatch, key_mode: bool, scope: str
    ) -> None:
        monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")
        run = await run_switched_derive(key_mode=key_mode, venue_account_id=UID)
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        record = _key_inputs_record(run) if key_mode else run.prestamp["unit_segments"]
        dumped = json.dumps(record)
        assert UID not in dumped
        assert "key-sw" not in dumped
        binding = record.get("account_binding")
        assert isinstance(binding, str), "the record carries no account binding"
        assert re.fullmatch(r"[0-9a-f]{64}", binding)
        # Neither a bare nor a scope-salted UNKEYED digest of the uid: both are brute-forceable
        # over ~17 digits, which is the whole reason the binding is keyed.
        assert binding != hashlib.sha256(UID.encode()).hexdigest()
        assert binding != hashlib.sha256(f"{scope}:{UID}".encode()).hexdigest()
        # The exact construction of a digest that is costly to change (CONTEXT: costly), recomputed
        # independently of the production helper.
        assert binding == hmac.new(
            b"test-secret",
            f"unit_segments.account_binding.v1:{scope}:{UID}".encode(),
            hashlib.sha256,
        ).hexdigest()

    def test_repoint_account_binding_differs_per_scope_per_uid_and_per_secret(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from services import job_worker

        monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")
        base = job_worker._account_binding(UID, "strat-a")
        assert base is not None
        assert base == job_worker._account_binding(UID, "strat-a")
        # The column cannot show that two strategies share an account.
        assert base != job_worker._account_binding(UID, "strat-b")
        assert base != job_worker._account_binding(OTHER_UID, "strat-a")
        monkeypatch.setenv("INTERNAL_API_TOKEN", "another-secret")
        assert base != job_worker._account_binding(UID, "strat-a")

        # No binding (the key binding only) whenever it cannot be computed or the uid is unusable.
        monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")
        for unusable in (None, "", "   ", 12345678901234567):
            assert job_worker._account_binding(unusable, "strat-a") is None, unusable
        monkeypatch.setenv("INTERNAL_API_TOKEN", "")
        assert job_worker._account_binding(UID, "strat-a") is None
        monkeypatch.delenv("INTERNAL_API_TOKEN", raising=False)
        assert job_worker._account_binding(UID, "strat-a") is None

    async def test_repoint_unbound_record_logs_a_named_warning_without_ids(
        self, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
    ) -> None:
        from services import job_worker, logging_config

        monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")
        cal = Calendar.now()
        stored = await _first_derive_and_record(cal)
        # CR-01: assert on the line production emits. main_worker runs configure_logging(), whose
        # LogRecord factory redacts the value after a `token` key, and a full-suite collection
        # installs it before this test runs. Install it explicitly (and restore it) so the test
        # does not depend on collection order.
        previous_factory = logging.getLogRecordFactory()
        logging.setLogRecordFactory(logging_config._redact_log_record_factory)
        try:
            with caplog.at_level(logging.WARNING, logger=_JOB_WORKER_LOGGER):
                run = await run_switched_derive(
                    cal=cal,
                    key_id="key-new",
                    venue_account_id=None,
                    holdings_rows=_new_key_holdings(cal),
                    stored_analytics_row={"unit_segments": stored},
                )
            _assert_refused_ambiguous(run)
            (line,) = [
                r.getMessage() for r in caplog.records if "unit_segments_unbound" in r.getMessage()
            ]
            assert "reason=unit_segments_unbound" in line
            assert "[REDACTED]" not in line

            # Key mode: the funding label IS the api key id, so the line carries no label at all.
            caplog.clear()
            first = await run_switched_derive(key_mode=True)
            foreign = dict(_key_inputs_record(first))
            foreign["key_binding"] = job_worker._key_binding("key-other", "user-sw")
            with caplog.at_level(logging.WARNING, logger=_JOB_WORKER_LOGGER):
                await run_switched_derive(
                    key_mode=True, stored_key_inputs={"unit_segments": foreign}
                )
            (key_line,) = [
                r.getMessage() for r in caplog.records if "unit_segments_unbound" in r.getMessage()
            ]
        finally:
            logging.setLogRecordFactory(previous_factory)
        assert "mode=strategy" in line
        assert "strat-sw" in line
        for forbidden in ("key-old", "key-new", UID, stored["key_binding"], stored["account_binding"]):
            assert forbidden not in line
        assert "reason=unit_segments_unbound" in key_line
        assert "[REDACTED]" not in key_line
        assert "mode=key" in key_line
        assert "key-sw" not in key_line
        assert foreign["key_binding"] not in key_line


# --- R3-07 / R3-04 / key mode (plan 261-06) ---------------------------------------------------------


def _stored_rows(run: SwitchedDeriveCapture) -> dict[str, float]:
    return {r["date"]: r["daily_return"] for r in run.csv_rows}


def _assert_done(run: SwitchedDeriveCapture) -> None:
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result


def _mixed_days(cal: Calendar) -> list[str]:
    """Days -13..-8: after the first coin bill (day -14) through S (day -8), the span the estimate
    covers on the mixed fixture."""
    return [cal.day(back) for back in range(13, 7, -1)]


def _holdings_literals_by_eod(cal: Calendar) -> dict[str, float]:
    """The BTC value at the END of each day of ``_mixed_holdings_rows``, from the fixture's own
    literals: 0.0 through day -15 (USDT-only days are present, the coin is a zero holding), 75000
    for days -14..-9, 99700 from day -8."""
    values: dict[str, float] = {}
    for back in range(20, 0, -1):
        values[cal.day(back)] = 0.0 if back >= 15 else (75_000.0 if back >= 9 else 99_700.0)
    return values


def _pure_estimated_headline(cal: Calendar) -> SwitchedSeries:
    """The pure builder over the founder-shaped bills (USDT P&L on days -18 and -16, BTC fees on day
    -14 and S = day -8), the default closes and live anchor, no marks, and the holdings literals. The
    money-math oracle for the estimate itself is plan 261-05's; this proves the derive hands the
    builder the right values."""
    switch = UnitSwitch("BTC", cal.day(8), cal.day(7))
    closes = founder_closes(cal)
    by_day = {ts.date().isoformat(): float(v) for ts, v in closes.items()}
    split = split_daily_pnl_at_switch(
        {cal.day(18): 9.0, cal.day(16): 3.5},
        {cal.day(14): -0.0012, cal.day(8): -0.0009},
        switch,
        by_day,
    )
    assert isinstance(split, SplitPnl)
    built = build_switched_series(
        switch=switch,
        split=split,
        funding_rows=[],
        external_flows=[],
        anchor_usd=EQUITY_USD,
        coin_held=199_400.0 / 119_500.0,
        coin_change_by_day={cal.day(8): -0.0009},
        anchor_price=float(closes.iloc[-1]),
        open_unrealized_usd=0.0,
        closes=closes,
        latest_close_day=cal.day(1),
        usd_full_history=True,
        span_unpriced_days=True,
        mixed_from_day=cal.day(14),
        coin_value_by_eod=_holdings_literals_by_eod(cal),
    )
    assert isinstance(built, SwitchedSeries)
    return built


class TestAKeyWithNoMarkBeforeTheCoinIsEstimatedFromHoldings:
    """R3-07 at the derive (founder ruling 2026-12-01, "Estimate from holdings"). The holdings the
    resolver already reads reach the builder, so a no-mark mixed strategy writes estimated returns
    for its mixed days and names them; with a holdings day missing it is withheld and flagged."""

    async def test_estimate_no_marks_the_mixed_days_are_estimated_and_named(self) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(cal=cal, holdings_rows=_mixed_holdings_rows(cal))
        _assert_done(run)
        record = run.prestamp["unit_segments"]
        assert record.get("estimated_days") == _mixed_days(cal), record
        assert record["withheld_days"] == []
        rows = _stored_rows(run)
        for day in _mixed_days(cal):
            assert day in rows, f"the estimated day {day} is not a stored row"
        assert "mixed_days_unvalued" not in run.prestamp["data_quality_flags"]
        expected = _pure_estimated_headline(cal)
        want = {ts.date().isoformat(): float(v) for ts, v in expected.headline.items() if v == v}
        assert set(rows) == set(want)
        for day, value in want.items():
            assert rows[day] == pytest.approx(value, abs=1e-12), day

    async def test_estimate_one_missing_holdings_day_withholds_the_run_and_flags_mixed_days_unvalued(
        self,
    ) -> None:
        """All or nothing (CONTEXT, option A): one holdings day the span needs is absent, so no day
        is estimated; the span is withheld by name and the strategy carries the warning flag."""
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal, holdings_rows=_mixed_holdings_rows_missing_one_day(cal)
        )
        _assert_done(run)
        _assert_withheld_and_flagged(run, cal)

    async def test_estimate_an_unparseable_spot_row_in_the_span_fails_closed(self) -> None:
        """CONTEXT R3-07: "any skipped spot row in the mixed span counts as a missing day". Without
        the rule the end of day -12 would read BTC as 0.0 and the day would be estimated."""
        cal = Calendar.now()
        rows = [dict(row) for row in _mixed_holdings_rows(cal)]
        (btc,) = [r for r in rows if r["symbol"] == "BTC" and r["asof"] == cal.day(11)]
        btc["value_usd"] = "not-a-number"
        run = await run_switched_derive(cal=cal, holdings_rows=rows)
        _assert_done(run)
        _assert_withheld_and_flagged(run, cal)

    async def test_estimate_an_unparseable_spot_row_outside_the_span_does_not_block_it(self) -> None:
        cal = Calendar.now()
        rows = [
            *_mixed_holdings_rows(cal),
            {"symbol": "BTC", "value_usd": "not-a-number", "asof": cal.day(19), "holding_type": "spot"},
        ]
        run = await run_switched_derive(cal=cal, holdings_rows=rows)
        _assert_done(run)
        assert run.prestamp["unit_segments"].get("estimated_days") == _mixed_days(cal)
        assert "mixed_days_unvalued" not in run.prestamp["data_quality_flags"]

    async def test_estimate_an_undatable_spot_row_blocks_the_estimate(self) -> None:
        """A skipped spot row whose ``asof`` does not parse cannot be placed on any day, so it may
        belong to the span: the estimate gets no holdings at all."""
        cal = Calendar.now()
        rows = [
            *_mixed_holdings_rows(cal),
            {"symbol": "BTC", "value_usd": "75000", "asof": "not-a-day", "holding_type": "spot"},
        ]
        run = await run_switched_derive(cal=cal, holdings_rows=rows)
        _assert_done(run)
        _assert_withheld_and_flagged(run, cal)

    async def test_estimate_days_are_never_withheld_days(self) -> None:
        cal = Calendar.now()
        estimated = await run_switched_derive(cal=cal, holdings_rows=_mixed_holdings_rows(cal))
        fallback = await run_switched_derive(
            cal=cal, holdings_rows=_mixed_holdings_rows_missing_one_day(cal)
        )
        for run in (estimated, fallback):
            record = run.prestamp["unit_segments"]
            assert set(record.get("estimated_days", [])) & set(record["withheld_days"]) == set()
        assert estimated.prestamp["unit_segments"].get("estimated_days")
        assert fallback.prestamp["unit_segments"]["withheld_days"]

    async def test_estimate_days_older_than_the_bills_window_are_carried_from_the_record(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """T-261-19: the estimated days sit before S, and a later derive's bills window no longer
        reaches them. The record carries them as it carries the withheld days, so the disclosure
        does not forget days whose stored figure is still an estimate."""
        import services.exchange as ex

        cal = Calendar.now()
        rows = _mixed_holdings_rows(cal)
        first = await run_switched_derive(cal=cal, holdings_rows=rows)
        stored = first.prestamp["unit_segments"]
        assert stored.get("estimated_days") == _mixed_days(cal), stored

        monkeypatch.setattr(ex, "OKX_BILLS_REACH_DAYS", 5)
        run = await run_switched_derive(
            cal=cal,
            bills=_aged_bills(cal),
            holdings_rows=rows,
            stored_analytics_row={"unit_segments": stored},
        )
        _assert_done(run)
        record = run.prestamp["unit_segments"]
        assert record.get("estimated_days") == _mixed_days(cal), record
        assert set(record["estimated_days"]) & set(record["withheld_days"]) == set()


def _with_btc_row_on_end_of_day_12(cal: Calendar, **overrides: Any) -> list[dict[str, Any]]:
    """``_mixed_holdings_rows`` with the BTC row of the end of day -12 (``asof`` day -11) updated."""
    rows = [dict(row) for row in _mixed_holdings_rows(cal)]
    (btc,) = [r for r in rows if r["symbol"] == "BTC" and r["asof"] == cal.day(11)]
    btc.update(overrides)
    return rows


# The poller's own encoding of a held coin whose ticker gave no usable price
# (``fetch_allocator_holdings``, MARKSOURCE D-02): a NAMED gap, never a measured zero holding.
_POLLER_GAP = {
    "value_usd": 0.0,
    "mark_price": 0.0,
    "raw_payload": {"asset": "BTC", "total": 0.75, "mark_price": 0.0, "price_gap": True},
}


class TestAPriceGapHoldingsRowIsAMissingDayNeverAZeroHolding:
    """CR-02 (review round 1). The poller writes a price gap as ``value_usd`` 0.0, ``mark_price`` 0.0 and
    ``raw_payload.price_gap``. Read as a real zero holding it booked a 0 % coin move on the next day and
    published it as "estimated", with no flag."""

    @pytest.mark.parametrize(
        "gap",
        [
            pytest.param(_POLLER_GAP, id="poller-encoding"),
            pytest.param({"value_usd": 0.0, "mark_price": 0.0}, id="non-positive-mark-price"),
            pytest.param({"value_usd": 0.0, "mark_price": -1.0}, id="negative-mark-price"),
            pytest.param(
                {"value_usd": 0.0, "raw_payload": {"price_gap": True}}, id="price-gap-flag-alone"
            ),
        ],
    )
    async def test_a_gap_row_in_the_span_withholds_and_flags_never_estimates(
        self, gap: dict[str, Any]
    ) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal, holdings_rows=_with_btc_row_on_end_of_day_12(cal, **gap)
        )
        _assert_done(run)
        _assert_withheld_and_flagged(run, cal)

    async def test_a_priced_row_with_a_mark_price_is_still_estimated(self) -> None:
        """The control: the gap rule keys on a non-positive or flagged price, not on a present
        ``mark_price``, so a priced row (and a harness row with none) stays an estimate."""
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal,
            holdings_rows=_with_btc_row_on_end_of_day_12(
                cal, mark_price=100_000.0, raw_payload={"mark_price": 100_000.0}
            ),
        )
        _assert_done(run)
        assert run.prestamp["unit_segments"].get("estimated_days") == _mixed_days(cal)
        assert "mixed_days_unvalued" not in run.prestamp["data_quality_flags"]

    async def test_a_gap_row_outside_the_span_does_not_block_it(self) -> None:
        cal = Calendar.now()
        rows = [
            *_mixed_holdings_rows(cal),
            {"symbol": "ETH", "asof": cal.day(19), "holding_type": "spot", **_POLLER_GAP},
        ]
        run = await run_switched_derive(cal=cal, holdings_rows=rows)
        _assert_done(run)
        assert run.prestamp["unit_segments"].get("estimated_days") == _mixed_days(cal)


class TestALateSnapshotHoldingsRowIsAMissingDayForTheEstimate:
    """WR-01 (review round 1, coordinator ruling 2026-12-01: fail closed). A later same-day poll (a
    manual sync, a retry, the first poll at connect) overwrites the asof-day row with a later
    snapshot, outside the approximation the estimate accepts. A coin holdings row written at 06:00Z
    or later on its own asof day, or with no readable ``updated_at``, counts as missing."""

    @pytest.mark.parametrize(
        "written",
        [
            pytest.param("06:00:00+00:00", id="exactly-0600Z"),
            pytest.param("15:20:00+00:00", id="afternoon-sync"),
            pytest.param("06:00:00Z", id="Z-suffix"),
        ],
    )
    async def test_a_coin_row_written_at_or_after_0600z_on_its_asof_day_withholds_and_flags(
        self, written: str
    ) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal,
            holdings_rows=_with_btc_row_on_end_of_day_12(
                cal, updated_at=f"{cal.day(11)}T{written}"
            ),
        )
        _assert_done(run)
        _assert_withheld_and_flagged(run, cal)

    async def test_a_coin_row_overwritten_on_a_later_day_withholds_and_flags(self) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal,
            holdings_rows=_with_btc_row_on_end_of_day_12(
                cal, updated_at=f"{cal.day(10)}T01:00:00+00:00"
            ),
        )
        _assert_done(run)
        _assert_withheld_and_flagged(run, cal)

    @pytest.mark.parametrize(
        "unreadable",
        [
            pytest.param(None, id="null"),
            pytest.param("not-a-time", id="unparseable"),
            pytest.param(1_700_000_000_000, id="number"),
        ],
    )
    async def test_a_coin_row_with_no_readable_updated_at_fails_closed(
        self, unreadable: object
    ) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal, holdings_rows=_with_btc_row_on_end_of_day_12(cal, updated_at=unreadable)
        )
        _assert_done(run)
        _assert_withheld_and_flagged(run, cal)

    async def test_a_coin_row_written_just_before_0600z_is_still_estimated(self) -> None:
        """The control: the normal cron window (01:00Z plus up to about 4.3 h) stays an estimate."""
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal,
            holdings_rows=_with_btc_row_on_end_of_day_12(
                cal, updated_at=f"{cal.day(11)}T05:59:59+00:00"
            ),
        )
        _assert_done(run)
        assert run.prestamp["unit_segments"].get("estimated_days") == _mixed_days(cal)
        assert "mixed_days_unvalued" not in run.prestamp["data_quality_flags"]

    async def test_a_late_row_outside_the_span_or_a_late_stable_row_does_not_block_it(self) -> None:
        cal = Calendar.now()
        rows = [dict(row) for row in _mixed_holdings_rows(cal)]
        (usdt,) = [r for r in rows if r["symbol"] == "USDT" and r["asof"] == cal.day(11)]
        usdt["updated_at"] = f"{cal.day(11)}T15:00:00+00:00"
        rows.append(
            {
                "symbol": "BTC", "value_usd": "75000", "asof": cal.day(19), "holding_type": "spot",
                "updated_at": f"{cal.day(19)}T15:00:00+00:00",
            }
        )
        run = await run_switched_derive(cal=cal, holdings_rows=rows)
        _assert_done(run)
        assert run.prestamp["unit_segments"].get("estimated_days") == _mixed_days(cal)
        assert "mixed_days_unvalued" not in run.prestamp["data_quality_flags"]


class TestAGapOrLateRowOfAnotherCoinDoesNotWithholdTheEstimate:
    """R2-WR-01 (review round 2). The estimate reads only the switch coin's value, and the round-1
    rulings word both rules about "a coin holdings row". A price-gap or late-snapshot row of a
    DIFFERENT non-stable coin (ETH here) inside the span leaves the BTC value of that day a valid
    on-time measurement, so the estimate stands. The BTC-row cases above stay withheld."""

    @pytest.mark.parametrize(
        "extra",
        [
            pytest.param(_POLLER_GAP, id="poller-gap-encoding"),
            pytest.param({"value_usd": "3000", "updated_at": "{asof}T15:00:00+00:00"}, id="late-1500Z"),
            pytest.param({"value_usd": "3000", "updated_at": None}, id="no-readable-updated-at"),
        ],
    )
    async def test_an_eth_gap_or_late_row_inside_the_span_keeps_the_estimate(
        self, extra: dict[str, Any]
    ) -> None:
        cal = Calendar.now()
        asof = cal.day(11)
        row: dict[str, Any] = {"symbol": "ETH", "asof": asof, "holding_type": "spot"}
        row.update(
            {k: v.format(asof=asof) if isinstance(v, str) else v for k, v in extra.items()}
        )
        run = await run_switched_derive(
            cal=cal, holdings_rows=[*_mixed_holdings_rows(cal), row]
        )
        _assert_done(run)
        record = run.prestamp["unit_segments"]
        assert record.get("estimated_days") == _mixed_days(cal), record
        assert not record.get("withheld_days"), record
        assert "mixed_days_unvalued" not in run.prestamp["data_quality_flags"]

    async def test_an_unparseable_eth_row_inside_the_span_still_withholds_the_whole_day(self) -> None:
        """The day-wide rule is unchanged: a row that does not parse names no symbol."""
        cal = Calendar.now()
        rows = [
            *_mixed_holdings_rows(cal),
            {"symbol": "ETH", "value_usd": "not-a-number", "asof": cal.day(11), "holding_type": "spot"},
        ]
        run = await run_switched_derive(cal=cal, holdings_rows=rows)
        _assert_done(run)
        _assert_withheld_and_flagged(run, cal)


def _assert_withheld_and_flagged(run: SwitchedDeriveCapture, cal: Calendar) -> None:
    """The Phase 256 fallback: the mixed days are withheld by name, none is estimated or stored, and
    the strategy carries ``mixed_days_unvalued`` (plan 02 makes the runner promote it)."""
    record = run.prestamp["unit_segments"]
    assert record["withheld_days"] == _mixed_days(cal)
    assert "estimated_days" not in record
    assert run.prestamp["data_quality_flags"].get("mixed_days_unvalued") is True
    rows = _stored_rows(run)
    for day in _mixed_days(cal):
        assert day not in rows, f"the withheld day {day} is a stored row"


def _marks_from_day_11(cal: Calendar) -> list[StoredMark]:
    """Daily marks for days -11 to -8 (read at 05:30Z the next day): the first mark sits on a mixed
    day, inside the move."""
    return [
        StoredMark(
            mark_day=cal.day(back),
            marked_at=f"{cal.day(back - 1)}T05:30:00+00:00",
            venue="okx",
            nav_usd=200_000.0 + 100.0 * (11 - back),
            open_pnl_usd=0.0,
            nav_native=None,
            native_unit=None,
        )
        for back in range(11, 7, -1)
    ]


class TestAFirstMarkInsideTheMoveIsNeverReadAsZero:
    """R3-04 at the derive. Before the fix a first mark on a mixed day left that day stored as
    exactly 0.0 (a figure the account never had) with only the days before it withheld."""

    async def test_first_mark_on_a_mixed_day_estimated_names_the_days_through_the_mark(self) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal, holdings_rows=_mixed_holdings_rows(cal), marks=_marks_from_day_11(cal)
        )
        _assert_done(run)
        record = run.prestamp["unit_segments"]
        assert record.get("estimated_days") == [cal.day(13), cal.day(12), cal.day(11)], record
        assert record["withheld_days"] == []
        assert "mixed_days_unvalued" not in run.prestamp["data_quality_flags"]
        mark_day_return = _stored_rows(run)[cal.day(11)]
        assert pd.notna(mark_day_return) and mark_day_return != 0.0

    async def test_first_mark_on_a_mixed_day_not_estimated_withholds_the_mark_day_too(self) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal,
            holdings_rows=_mixed_holdings_rows_missing_one_day(cal),
            marks=_marks_from_day_11(cal),
        )
        _assert_done(run)
        record = run.prestamp["unit_segments"]
        withheld = [cal.day(13), cal.day(12), cal.day(11)]
        assert record["withheld_days"] == withheld, record
        assert "estimated_days" not in record
        assert run.prestamp["data_quality_flags"].get("mixed_days_unvalued") is True
        rows = _stored_rows(run)
        for day in withheld:
            assert day not in rows, f"the withheld day {day} is a stored row"
        assert cal.day(10) in rows, "the next mark chains: day -10 keeps its stored row"


def _key_inputs_payload(run: SwitchedDeriveCapture) -> dict[str, Any]:
    (row,) = [
        payload
        for name, payload, _c in run.upserts
        if name == "allocator_equity_derived" and str(payload["kind"]).startswith("key_inputs:")
    ]
    return dict(row["payload"])


def _compose_key(run: SwitchedDeriveCapture, payload: dict[str, Any]) -> dict[str, Any]:
    """The REAL allocator compose over the key's stored return rows and key inputs, wired as the
    Phase 256 model test (``test_okx_unit_switch_key_mode``) wires it."""
    native = read_native_key_inputs(payload)
    terminal = read_realized_terminal(payload)
    assert terminal is not None
    series = pd.Series(_stored_rows(run))
    return compose_allocator_equity(
        {"K": series},
        {"K": []},
        {"K": payload["anchor_usd"]},
        realized_terminal_by_key={"K": terminal},
        dropped_day_pnl_by_key={"K": read_dropped_day_pnl(payload)},
        unpriced_days_by_key={"K": native.unpriced_days if native else ()},
        segment_terminals_by_key={"K": dict(native.segment_terminals) if native else {}},
    )


class TestKeyModeKeepsThePhase256Fallback:
    """RE-RULED 2026-12-01 (CONTEXT, coordinator option A, after research measured it), quoted: "in
    the no-estimate fallback, key mode stays exactly as Phase 256 left it. The withheld days are NOT
    added to ``key_inputs.unpriced_days``, and the key keeps the benign
    ``missing_return_inside_coverage`` flag ... A compose test pins this fallback shape. In the
    estimated regime nothing is withheld, so key mode is unaffected. ``U_d`` never enters key-mode
    ``day_pnl``, because an estimate is not booked P&L." """

    async def test_key_mode_fallback_names_no_unpriced_day_and_the_compose_does_not_block(self) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            key_mode=True, cal=cal, holdings_rows=_mixed_holdings_rows_missing_one_day(cal)
        )
        _assert_done(run)
        payload = _key_inputs_payload(run)
        assert payload["unit_segments"]["withheld_days"] == _mixed_days(cal)
        # The withheld days are in the payload's dropped-day P&L (the writer left them out), so the
        # compose reports them as the benign flag below, never as an unpriced hole.
        assert set(read_dropped_day_pnl(payload)) & set(_mixed_days(cal))
        composed = _compose_key(run, payload)
        # Adding the withheld days to ``unpriced_days`` (the superseded ruling) makes the compose
        # state a hole it cannot reconcile and block the whole book with ``key_inputs_mismatch``.
        assert "key_inputs_mismatch" not in composed["degrade_reasons"], composed["degrade_reasons"]
        assert "missing_return_inside_coverage" in composed["flags"], composed["flags"]
        assert payload["unpriced_days"] == []
        assert payload["segment_terminals"] == []

    async def test_key_mode_estimated_regime_states_no_unpriced_day(self) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            key_mode=True, cal=cal, holdings_rows=_mixed_holdings_rows(cal)
        )
        _assert_done(run)
        payload = _key_inputs_payload(run)
        assert payload["unit_segments"].get("estimated_days") == _mixed_days(cal)
        assert payload["unit_segments"]["withheld_days"] == []
        assert payload["unpriced_days"] == []
        composed = _compose_key(run, payload)
        assert composed["degrade_reasons"] == []
        # U_d is an estimate, not booked P&L: no dropped-day P&L row names an estimated day.
        named = set(read_dropped_day_pnl(payload))
        assert not named & set(_mixed_days(cal)), named


# --- R3-05 (plan 261-07) ----------------------------------------------------------------------------


def _marks_from_day_15(cal: Calendar, *, first_mark_nav: float, later_base: float) -> list[StoredMark]:
    """Daily marks for days -15 to -8, each read at 05:30Z on the next day. The first mark (day -15)
    holds ``first_mark_nav``; later marks rise by 10 a day from ``later_base``."""
    marks: list[StoredMark] = []
    for back in range(15, 7, -1):
        nav = first_mark_nav if back == 15 else later_base + 10.0 * (15 - back)
        marks.append(
            StoredMark(
                mark_day=cal.day(back),
                marked_at=f"{cal.day(back - 1)}T05:30:00+00:00",
                venue="okx",
                nav_usd=nav,
                open_pnl_usd=0.0,
                nav_native=None,
                native_unit=None,
            )
        )
    return marks


def _usdt_transfer_in(cal: Calendar, back: int, hour: int, amount: float) -> dict[str, str]:
    """Phase 264 plan 06: a type-1 subType 11 (Transfer in) USDT bill at the exact instant the
    deposit-history row it replaces carried (the replace rule retires the deposit-history read for
    OKX). Fed through ``bills=``, so the real walk's typed pass reads it."""
    from tests.test_okx_transfer_flows_derive import transfer_bill

    stamp = datetime.combine(
        datetime.fromisoformat(cal.day(back)).date(), dtime(hour, 0), tzinfo=timezone.utc
    )
    return transfer_bill(
        50 + back + hour, cal, back, str(amount), sub_type="11", ts=int(stamp.timestamp() * 1000)
    )


class TestADepositBeforeTheFirstMarksReadIsCountedInIt:
    """R3-05 at the derive. The first mark (day -15) is read at 05:30Z on day -14. A deposit made on
    day -14 BEFORE that read is already inside the mark's level, so rule 10 moves it into the mark
    and the early run must count it on the mark day, or every earlier return is rolled back by a
    deposit the mark already holds."""

    async def test_deposit_before_first_mark_leaves_the_early_days_true(self) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal,
            holdings_rows=_mixed_holdings_rows(cal),
            marks=_marks_from_day_15(cal, first_mark_nav=100_500.0, later_base=100_500.0),
            bills=[*founder_bills(cal), _usdt_transfer_in(cal, 14, 3, 500.0)],
        )
        _assert_done(run)
        rows = _stored_rows(run)
        # The true level at the end of day -15 before the deposit is 100,000 (the literal oracle of
        # test_marks_before_the_coin_give_the_early_days_their_true_return).
        assert rows[cal.day(16)] == pytest.approx(3.5 / (100_000.0 - 3.5), rel=1e-9)
        assert rows[cal.day(18)] == pytest.approx(9.0 / (100_000.0 - 3.5 - 9.0), rel=1e-9)

    async def test_deposit_before_first_mark_after_the_read_stays_on_its_own_day(self) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            cal=cal,
            holdings_rows=_mixed_holdings_rows(cal),
            marks=_marks_from_day_15(cal, first_mark_nav=100_000.0, later_base=100_500.0),
            bills=[*founder_bills(cal), _usdt_transfer_in(cal, 14, 12, 500.0)],
        )
        _assert_done(run)
        rows = _stored_rows(run)
        assert rows[cal.day(16)] == pytest.approx(3.5 / (100_000.0 - 3.5), rel=1e-9)
        assert rows[cal.day(18)] == pytest.approx(9.0 / (100_000.0 - 3.5 - 9.0), rel=1e-9)


# --- SF3-01 (plan 261-07) ---------------------------------------------------------------------------


def _sf301_bills(cal: Calendar) -> list[dict[str, str]]:
    """The founder-shaped bills plus USDT bills on days -10 and -9: with the bills window cut to 10
    days the oldest coin bill (day -14) is outside it and the first coin bill left is on S (day -8)."""
    return [
        *founder_bills(cal),
        bill(30, cal, 10, "USDT", "5", "-1"),
        bill(31, cal, 9, "USDT", "4", "-0.5"),
    ]


def _sf301_bills_no_coin_on_s(cal: Calendar) -> list[dict[str, str]]:
    """``_sf301_bills`` without the day -8 BTC bill: the only coin bills are on day -14, so a window
    of 10 days leaves the census with no coin bill at all."""
    return [b for b in _sf301_bills(cal) if b["billId"] != "5"]


def _holdings_missing_end_of_day_10(cal: Calendar) -> list[dict[str, Any]]:
    """``_mixed_holdings_rows`` minus every row stamped ``asof == day -9`` (the end of day -10): a
    holdings day inside the mixed span is absent, so the estimate cannot run."""
    gone = cal.day(9)
    return [row for row in _mixed_holdings_rows(cal) if row["asof"] != gone]


def _record_of(run: SwitchedDeriveCapture, key_mode: bool) -> dict[str, Any]:
    return dict(_key_inputs_payload(run)["unit_segments"]) if key_mode else dict(run.prestamp["unit_segments"])


class TestTheMixedFromDaySurvivesTheBillsWindow:
    """SF3-01. The census first day moves LATER as the oldest coin bills leave the bills window, long
    before the census empties, so a census-only day would shrink the estimated or withheld span night
    by night. The record persists the day and the derive keeps the earlier of the two."""

    @pytest.mark.parametrize("key_mode", [False, True], ids=["strategy", "key"])
    async def test_mixed_from_day_is_persisted_in_the_record(self, key_mode: bool) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(
            key_mode=key_mode, cal=cal, holdings_rows=_mixed_holdings_rows(cal)
        )
        _assert_done(run)
        assert _record_of(run, key_mode).get("mixed_from_day") == cal.day(14)

    async def test_mixed_from_day_survives_the_oldest_coin_bill_leaving_the_window(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        import services.exchange as ex

        cal = Calendar.now()
        rows = _mixed_holdings_rows(cal)
        first = await run_switched_derive(cal=cal, bills=_sf301_bills(cal), holdings_rows=rows)
        _assert_done(first)
        stored = first.prestamp["unit_segments"]
        assert stored.get("mixed_from_day") == cal.day(14), stored

        monkeypatch.setattr(ex, "OKX_BILLS_REACH_DAYS", 10)
        run = await run_switched_derive(
            cal=cal,
            bills=_sf301_bills(cal),
            holdings_rows=rows,
            stored_analytics_row={"unit_segments": stored},
        )
        _assert_done(run)
        record = run.prestamp["unit_segments"]
        # The census first day is now day -8, the stored one is day -14: the earlier one wins.
        assert record.get("mixed_from_day") == cal.day(14), record
        assert record.get("estimated_days") == _mixed_days(cal), record
        stored_rows = _stored_rows(run)
        for back in (10, 9, 8):
            assert cal.day(back) in stored_rows, f"day -{back} is not a stored row"

    async def test_mixed_from_day_from_the_record_when_the_census_is_empty(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        import services.exchange as ex

        cal = Calendar.now()
        first = await run_switched_derive(
            cal=cal, bills=_sf301_bills_no_coin_on_s(cal), holdings_rows=_mixed_holdings_rows(cal)
        )
        _assert_done(first)
        stored = first.prestamp["unit_segments"]
        assert stored.get("mixed_from_day") == cal.day(14), stored

        monkeypatch.setattr(ex, "OKX_BILLS_REACH_DAYS", 10)
        run = await run_switched_derive(
            cal=cal,
            bills=_sf301_bills_no_coin_on_s(cal),
            holdings_rows=_holdings_missing_end_of_day_10(cal),
            stored_analytics_row={"unit_segments": stored},
        )
        _assert_done(run)
        record = run.prestamp["unit_segments"]
        for back in (10, 9, 8):
            assert cal.day(back) in record["withheld_days"], record
            assert cal.day(back) not in _stored_rows(run), f"withheld day -{back} is a stored row"
        assert run.prestamp["data_quality_flags"].get("mixed_days_unvalued") is True
        assert record.get("mixed_from_day") == cal.day(14), record

    @pytest.mark.parametrize("bad", ["2026-13-45", 7, "x", "2999-01-01"], ids=["not_a_day", "int", "text", "after_s"])
    async def test_mixed_from_day_malformed_in_the_record_reads_as_none(
        self, monkeypatch: pytest.MonkeyPatch, bad: object
    ) -> None:
        import copy

        import services.exchange as ex

        cal = Calendar.now()
        rows = _mixed_holdings_rows(cal)
        first = await run_switched_derive(
            cal=cal, bills=_sf301_bills_no_coin_on_s(cal), holdings_rows=rows
        )
        _assert_done(first)
        stored = copy.deepcopy(first.prestamp["unit_segments"])
        stored["mixed_from_day"] = bad

        monkeypatch.setattr(ex, "OKX_BILLS_REACH_DAYS", 10)
        run = await run_switched_derive(
            cal=cal,
            bills=_sf301_bills_no_coin_on_s(cal),
            holdings_rows=rows,
            stored_analytics_row={"unit_segments": stored},
        )
        _assert_done(run)  # never a refusal: an additive field does not void a record
        record = run.prestamp["unit_segments"]
        named = {*record.get("withheld_days", []), *record.get("estimated_days", [])}
        for back in (10, 9, 8):
            assert cal.day(back) not in named, f"day -{back} was named from a bad stored day"
        assert "mixed_from_day" not in record, record


class TestMixedDaysUnvaluedSurvivesTheBillsWindow:
    """SF1-01 (review round 1). The builder raises ``mixed_days_unvalued`` only while this derive's own
    USD index holds the mixed span. Once the bills window ages past it, the next derive carries the
    withheld days in the record and used to drop the flag, so the strategy read ``complete`` over a
    history whose older USD returns are not adjusted for the coin held during the move. The record
    persists the flag (present-only) and a later derive re-asserts it while the carried withheld days
    are still in the record."""

    @staticmethod
    async def _aged_derive(
        monkeypatch: pytest.MonkeyPatch,
        cal: Calendar,
        stored: dict[str, Any],
        *,
        key_mode: bool,
    ) -> SwitchedDeriveCapture:
        import services.exchange as ex

        monkeypatch.setattr(ex, "OKX_BILLS_REACH_DAYS", 5)
        run = await run_switched_derive(
            key_mode=key_mode,
            cal=cal,
            bills=_aged_bills(cal),
            holdings_rows=_mixed_holdings_rows_missing_one_day(cal),
            **(
                {"stored_key_inputs": {"unit_segments": stored}}
                if key_mode
                else {"stored_analytics_row": {"unit_segments": stored}}
            ),
        )
        _assert_done(run)
        return run

    @pytest.mark.parametrize("key_mode", [False, True], ids=["strategy", "key"])
    async def test_the_record_carries_the_flag_only_when_the_build_raised_it(
        self, key_mode: bool
    ) -> None:
        cal = Calendar.now()
        withheld = await run_switched_derive(
            key_mode=key_mode, cal=cal, holdings_rows=_mixed_holdings_rows_missing_one_day(cal)
        )
        _assert_done(withheld)
        assert _record_of(withheld, key_mode).get("mixed_days_unvalued") is True
        estimated = await run_switched_derive(
            key_mode=key_mode, cal=cal, holdings_rows=_mixed_holdings_rows(cal)
        )
        _assert_done(estimated)
        assert "mixed_days_unvalued" not in _record_of(estimated, key_mode)

    @pytest.mark.parametrize("key_mode", [False, True], ids=["strategy", "key"])
    async def test_a_later_derive_keeps_the_flag_while_the_carried_days_are_withheld(
        self, monkeypatch: pytest.MonkeyPatch, key_mode: bool
    ) -> None:
        cal = Calendar.now()
        first = await run_switched_derive(
            key_mode=key_mode, cal=cal, holdings_rows=_mixed_holdings_rows_missing_one_day(cal)
        )
        _assert_done(first)
        stored = _record_of(first, key_mode)
        assert stored["withheld_days"] == _mixed_days(cal), stored

        second = await self._aged_derive(monkeypatch, cal, stored, key_mode=key_mode)
        record = _record_of(second, key_mode)
        assert record["withheld_days"] == _mixed_days(cal), record
        assert record.get("mixed_days_unvalued") is True, record
        if not key_mode:
            assert second.prestamp["data_quality_flags"].get("mixed_days_unvalued") is True

        # And it keeps being carried on the derive after that.
        third = await self._aged_derive(monkeypatch, cal, record, key_mode=key_mode)
        assert _record_of(third, key_mode).get("mixed_days_unvalued") is True
        if not key_mode:
            assert third.prestamp["data_quality_flags"].get("mixed_days_unvalued") is True

    async def test_a_stale_flag_with_no_carried_withheld_day_is_not_re_asserted(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        import copy

        cal = Calendar.now()
        first = await run_switched_derive(
            cal=cal, holdings_rows=_mixed_holdings_rows_missing_one_day(cal)
        )
        _assert_done(first)
        stored = copy.deepcopy(first.prestamp["unit_segments"])
        stored["withheld_days"] = []

        run = await self._aged_derive(monkeypatch, cal, stored, key_mode=False)
        assert "mixed_days_unvalued" not in run.prestamp["unit_segments"]
        assert "mixed_days_unvalued" not in run.prestamp["data_quality_flags"]

    async def test_an_estimated_run_carries_no_flag_across_derives(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        import services.exchange as ex

        cal = Calendar.now()
        rows = _mixed_holdings_rows(cal)
        first = await run_switched_derive(cal=cal, holdings_rows=rows)
        _assert_done(first)
        monkeypatch.setattr(ex, "OKX_BILLS_REACH_DAYS", 5)
        run = await run_switched_derive(
            cal=cal,
            bills=_aged_bills(cal),
            holdings_rows=rows,
            stored_analytics_row={"unit_segments": first.prestamp["unit_segments"]},
        )
        _assert_done(run)
        assert "mixed_days_unvalued" not in run.prestamp["unit_segments"]
        assert "mixed_days_unvalued" not in run.prestamp["data_quality_flags"]
