"""Tests for analytics-service/services/position_reconstruction.py.

Exercises FIFO position matching from raw fills: single long/short,
multiple positions, partial fills, weighted average entry, ROI
calculations, empty fills, idempotency, and zero-entry guard.

All tests mock supabase via MagicMock — no real DB calls.
"""
from __future__ import annotations

import asyncio
from unittest.mock import MagicMock, patch

import pytest

# H-0811: all imports from the module under test are hoisted to the top
# (PEP-8) so test ordering / module splits can't surface a confusing
# mid-file ImportError. `compute_exposure_metrics` / `_compute_turnover_series`
# were previously imported mid-file as a TDD ("RED tests") artifact.
# Audit-2026-05-07 H-0739: `compute_turnover_series` was renamed to
# `_compute_turnover_series` — convention-only signal that the only
# legitimate callers are in-package tests/regen fixtures (the public
# `compute_turnover_series_with_flags` still carries the same plain-
# dicts signature, so the underscore alone is NOT an info-disclosure
# defence — see the rename note in services/position_reconstruction.py).
from services.position_reconstruction import (
    _compute_turnover_series,
    _match_positions_fifo,
    compute_exposure_metrics,
    reconstruct_positions,
)


# `_RECONSTRUCT_LOCKS` is module-level state; pytest-asyncio gives each
# test a fresh event loop, so a parked waiter under loop A would leak
# into loop B (audit-2026-05-07 P1101 red-team F1).

@pytest.fixture(autouse=True)
def _reset_reconstruct_locks():
    import services.position_reconstruction as pr_mod
    pr_mod._RECONSTRUCT_LOCKS.clear()
    yield
    pr_mod._RECONSTRUCT_LOCKS.clear()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _make_fill(
    symbol: str = "BTCUSDT",
    side: str = "buy",
    price: float = 100.0,
    quantity: float = 1.0,
    fee: float = 0.0,
    timestamp: str = "2024-01-01T00:00:00+00:00",
    raw_data: dict | None = None,
) -> dict:
    """Create a fill dict matching the trades table schema."""
    return {
        "symbol": symbol,
        "side": side,
        "price": price,
        "quantity": quantity,
        "fee": fee,
        "timestamp": timestamp,
        "raw_data": raw_data or {},
        "is_fill": True,
    }


def _make_mock_supabase(fills: list[dict]) -> MagicMock:
    """Create a mock supabase client that returns the given fills on
    select and routes persistence EXCLUSIVELY through the atomic-rebuild
    RPC (audit-2026-05-07 G12.C.1/C.2).

    Records every `supabase.rpc(name, payload)` call into
    ``mock.rpc_calls`` (a list of (name, payload) tuples) so tests can
    assert the new atomic-rebuild contract.

    Audit H-0810 / M-0750: the legacy ``positions.delete().eq().execute()``
    and ``positions.insert().execute()`` PostgREST chains are stubbed to
    RAISE ``AssertionError`` on the terminal ``.execute()`` rather than
    silently succeeding. Previously the tolerant (success-returning) stubs
    meant only the single negative test
    (``test_reconstruct_does_not_use_legacy_delete_path``) could catch a
    regression that re-introduced the non-atomic DELETE-then-INSERT path —
    every OTHER test using this helper would sail through a partial revert.
    Failing loud here makes ANY test that drives the legacy path blow up,
    so the migration's "atomic RPC owns DELETE+INSERT" invariant is enforced
    file-wide. The ``.delete``/``.insert`` attributes remain MagicMocks so
    the negative test's ``.called`` assertions still work; only the terminal
    execute() is poisoned, and it is never reached when the production code
    correctly uses the RPC.
    """
    mock = MagicMock()

    # trades.select().eq().eq().order().execute() → fills
    mock_table_trades = MagicMock()
    mock_select = MagicMock()
    mock_eq1 = MagicMock()
    mock_eq2 = MagicMock()
    mock_order = MagicMock()
    # 277: `paginated_select` calls order() once per key, then range(start, end),
    # then execute(). Every order() answers the same builder; range() serves its slice.
    mock_order.order.return_value = mock_order
    mock_order.range.side_effect = lambda s, e, _rows=fills: MagicMock(
        execute=lambda: MagicMock(data=_rows[s : e + 1])
    )
    mock_eq2.order.return_value = mock_order
    mock_eq1.eq.return_value = mock_eq2
    mock_select.eq.return_value = mock_eq1
    mock_table_trades.select.return_value = mock_select

    # positions.delete().eq().execute() → LOUD FAILURE. The atomic-rebuild
    # RPC is the only sanctioned persistence path; reaching this terminal
    # means the legacy non-transactional DELETE was re-introduced (H-0810).
    mock_table_positions = MagicMock()
    mock_delete = MagicMock()
    mock_delete_eq = MagicMock()
    mock_delete_eq.execute.side_effect = AssertionError(
        "legacy positions.delete().eq().execute() path invoked — persistence "
        "must flow through the reconstruct_positions_atomic RPC (G12.C.1)"
    )
    mock_delete.eq.return_value = mock_delete_eq
    mock_table_positions.delete.return_value = mock_delete

    # positions.insert().execute() → LOUD FAILURE, same rationale.
    mock_insert = MagicMock()
    mock_insert.execute.side_effect = AssertionError(
        "legacy positions.insert().execute() path invoked — persistence must "
        "flow through the reconstruct_positions_atomic RPC (G12.C.1)"
    )
    mock_table_positions.insert.return_value = mock_insert

    def _table(name: str):
        if name == "trades":
            return mock_table_trades
        if name == "positions":
            return mock_table_positions
        return MagicMock()

    mock.table = _table
    mock.table_positions = mock_table_positions

    # supabase.rpc(name, payload).execute() — capture all calls for
    # contract assertions (G12.C.1/C.2 atomic rebuild).
    rpc_calls: list[tuple[str, dict]] = []
    mock.rpc_calls = rpc_calls

    def _rpc(name: str, payload: dict | None = None):
        rpc_calls.append((name, payload))
        rpc_handle = MagicMock()
        rpc_handle.execute.return_value = MagicMock(data=[])
        return rpc_handle

    mock.rpc = _rpc
    return mock


# ---------------------------------------------------------------------------
# FIFO matching: _match_positions_fifo (pure function, no DB)
# ---------------------------------------------------------------------------

class TestMatchPositionsFIFO:
    """Tests for _match_positions_fifo — the pure FIFO matching function."""

    def test_single_long_position(self) -> None:
        """buy 1 BTC -> sell 1 BTC -> 1 closed position."""
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0, timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=1.0, timestamp="2024-01-02T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")

        assert len(positions) == 1
        pos = positions[0]
        assert pos["side"] == "long"
        assert pos["status"] == "closed"
        assert pos["entry_price_avg"] == 100.0
        assert pos["exit_price_avg"] == 110.0
        assert pos["size_base"] == 1.0
        assert pos["roi"] > 0  # (110-100)/100 = 0.1

    def test_single_short_position(self) -> None:
        """sell 1 BTC -> buy 1 BTC -> 1 closed position, ROI = (entry-exit)/entry."""
        fills = [
            _make_fill(side="sell", price=110.0, quantity=1.0, timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="buy", price=100.0, quantity=1.0, timestamp="2024-01-02T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")

        assert len(positions) == 1
        pos = positions[0]
        assert pos["side"] == "short"
        assert pos["status"] == "closed"
        # ROI for short: (entry - exit) / entry = (110 - 100) / 110
        expected_roi = round((110.0 - 100.0) / 110.0, 6)
        assert pos["roi"] == expected_roi

    def test_unknown_side_fill_dropped_not_phantom_long(self) -> None:
        """NEW-C01-09 (FIFO half): a persisted fill whose side is not in
        TRADE_SIDES is DROPPED, not opened as a phantom long.

        Ingest (exchange._make_fill_dict) flags-but-persists an unrecognized
        side, so `trades` can hold one. Without the matcher guard, the open
        branch `"short" if side == "sell" else "long"` books a phantom LONG
        for ANY non-sell side ("", "long", garbage) — corrupting
        win_rate/expectancy with no signal. Assert the fill is dropped and
        surfaced via the drop-and-count channel."""
        dropped: dict = {}
        fills = [
            _make_fill(side="LONG", price=100.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo(
            "BTCUSDT", fills, "strat-1", dropped_flags=dropped
        )
        assert positions == []  # no phantom position opened
        assert dropped.get("unknown_side_dropped") == 1

    def test_unknown_side_fill_does_not_corrupt_real_position(self) -> None:
        """A garbage-side fill interleaved with a real buy→sell round trip is
        dropped (counted), leaving exactly one clean closed long — it neither
        opens a phantom position nor is silently consumed as a close."""
        dropped: dict = {}
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="garbage", price=105.0, quantity=1.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=1.0,
                       timestamp="2024-01-03T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo(
            "BTCUSDT", fills, "strat-1", dropped_flags=dropped
        )
        closed = [p for p in positions if p["status"] == "closed"]
        assert len(closed) == 1
        assert closed[0]["side"] == "long"
        assert closed[0]["exit_price_avg"] == 110.0
        assert dropped.get("unknown_side_dropped") == 1

    def test_multiple_positions(self) -> None:
        """buy -> sell -> buy -> sell -> 2 closed positions."""
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0, timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=1.0, timestamp="2024-01-02T00:00:00+00:00"),
            _make_fill(side="buy", price=105.0, quantity=1.0, timestamp="2024-01-03T00:00:00+00:00"),
            _make_fill(side="sell", price=115.0, quantity=1.0, timestamp="2024-01-04T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")

        assert len(positions) == 2
        assert all(p["status"] == "closed" for p in positions)
        assert positions[0]["entry_price_avg"] == 100.0
        assert positions[1]["entry_price_avg"] == 105.0

    def test_partial_fills(self) -> None:
        """3 buys, 2 sells (total sell qty < total buy qty) -> position still open."""
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0, timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="buy", price=105.0, quantity=1.0, timestamp="2024-01-02T00:00:00+00:00"),
            _make_fill(side="buy", price=110.0, quantity=1.0, timestamp="2024-01-03T00:00:00+00:00"),
            _make_fill(side="sell", price=115.0, quantity=1.0, timestamp="2024-01-04T00:00:00+00:00"),
            _make_fill(side="sell", price=120.0, quantity=1.0, timestamp="2024-01-05T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")

        # net_qty = 3 - 2 = 1 remaining, so still open
        open_pos = [p for p in positions if p["status"] == "open"]
        assert len(open_pos) >= 1

    def test_partial_fills_exact_position_counts(self) -> None:
        """Audit closure M-0753: the prior test_partial_fills asserts only
        `len(open_pos) >= 1`, a one-sided check that ALSO passes if the
        reconstructor emits phantom positions (the P1100 case it is meant to
        guard). Pin the EXACT counts: 3 buys + 2 sells of 1 unit each, all on
        the same long side, must reconstruct to a SINGLE position that stays
        open (FIFO tracks NET quantity; the two reducing sells never cross the
        long through zero, so no close fires and no flip leg is created).

        Hand-derived from the FIFO net-tracking contract in
        _match_positions_fifo: buy→net=1→2→3, sell→net=2→1; net never reaches
        0, so exactly one open position and zero closed positions.
        """
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0, timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="buy", price=105.0, quantity=1.0, timestamp="2024-01-02T00:00:00+00:00"),
            _make_fill(side="buy", price=110.0, quantity=1.0, timestamp="2024-01-03T00:00:00+00:00"),
            _make_fill(side="sell", price=115.0, quantity=1.0, timestamp="2024-01-04T00:00:00+00:00"),
            _make_fill(side="sell", price=120.0, quantity=1.0, timestamp="2024-01-05T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")

        open_pos = [p for p in positions if p["status"] == "open"]
        closed_pos = [p for p in positions if p["status"] == "closed"]
        # Exactly one position total — no phantom flip legs (catches "too many").
        assert len(positions) == 1, (
            f"expected exactly 1 position, got {len(positions)}: "
            f"{[(p['status'], p.get('size_base')) for p in positions]}"
        )
        assert len(open_pos) == 1
        assert len(closed_pos) == 0
        assert open_pos[0]["side"] == "long"

    def test_weighted_average_entry(self) -> None:
        """buy 1@100, buy 2@200 -> avg entry = (100 + 400) / 3 = 166.67."""
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0, timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="buy", price=200.0, quantity=2.0, timestamp="2024-01-02T00:00:00+00:00"),
            _make_fill(side="sell", price=250.0, quantity=3.0, timestamp="2024-01-03T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")

        assert len(positions) == 1
        pos = positions[0]
        assert pos["status"] == "closed"
        # Weighted avg: (1*100 + 2*200) / 3 = 500/3 = 166.666...
        assert abs(pos["entry_price_avg"] - 166.66666667) < 0.01

    def test_roi_long_positive(self) -> None:
        """Long position: ROI = (exit - entry) / entry."""
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0, timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=120.0, quantity=1.0, timestamp="2024-01-02T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")

        assert len(positions) == 1
        pos = positions[0]
        expected_roi = round((120.0 - 100.0) / 100.0, 6)
        assert pos["roi"] == expected_roi  # 0.2

    def test_roi_short_positive(self) -> None:
        """Short position: ROI = (entry - exit) / entry."""
        fills = [
            _make_fill(side="sell", price=120.0, quantity=1.0, timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="buy", price=100.0, quantity=1.0, timestamp="2024-01-02T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")

        assert len(positions) == 1
        pos = positions[0]
        expected_roi = round((120.0 - 100.0) / 120.0, 6)
        assert pos["roi"] == expected_roi

    def test_empty_fills(self) -> None:
        """No fills -> no positions."""
        positions = _match_positions_fifo("BTCUSDT", [], "strat-1")
        assert positions == []

    def test_zero_entry_guard(self) -> None:
        """Fill with price=0 must not raise (ZeroDivisionError) AND must not be
        recorded as a trade. A zero-entry position is corrupt input that is now
        dropped (H-0812) rather than kept with a fabricated roi=0 that would
        pollute win_rate / avg_roi / expectancy."""
        fills = [
            _make_fill(side="buy", price=0.0, quantity=1.0, timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=100.0, quantity=1.0, timestamp="2024-01-02T00:00:00+00:00"),
        ]
        # Should not raise; the corrupt zero-entry position is dropped.
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        assert len(positions) == 0

    def test_zero_entry_price_position_is_dropped(self) -> None:
        """CORRECT contract (H-0812): a price=0 entry fill is nonsensical
        input (exchange/parser corruption). The position must be DROPPED —
        not recorded with a fabricated roi=0 that pollutes downstream
        win_rate / avg_roi / expectancy as if it were a real flat trade.

        A clean buy 0->100 then a normal buy 100->110 trade. Only the
        normal trade should survive; the zero-entry one must not appear."""
        fills = [
            # Corrupted zero-entry position (buy@0 closed by sell@100).
            _make_fill(side="buy", price=0.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=100.0, quantity=1.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
            # A real, well-formed trade after it.
            _make_fill(side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-03T00:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=1.0,
                       timestamp="2024-01-04T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        # Only the well-formed trade should survive; the corrupted
        # zero-entry one must be dropped (so no fabricated roi=0 leaks
        # into win_rate / avg_roi).
        assert len(positions) == 1
        assert positions[0]["entry_price_avg"] == 100.0
        assert positions[0]["exit_price_avg"] == 110.0

    def test_zero_entry_price_position_sets_data_quality_flag(self) -> None:
        """CORRECT contract (M-0751, resolved alongside H-0812): the corrupt
        zero-entry position is DROPPED from the returned trades (so its
        fabricated roi=0 cannot pollute win_rate / avg_roi / expectancy), and
        the drop is surfaced — not silent — via a strategy-level
        `zero_entry_price_dropped` counter accumulated in `dropped_flags`
        (the same drop-and-count channel used for fills_dropped_no_symbol)."""
        fills = [
            _make_fill(side="buy", price=0.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=100.0, quantity=1.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
        ]
        dropped_flags: dict[str, object] = {}
        positions = _match_positions_fifo(
            "BTCUSDT", fills, "strat-1", dropped_flags=dropped_flags
        )
        # Corrupt position dropped, not recorded as a trade...
        assert len(positions) == 0
        # ...but surfaced via the strategy-level counter.
        assert dropped_flags.get("zero_entry_price_dropped") == 1, (
            f"zero-entry drop must be surfaced via dropped_flags; got "
            f"{dropped_flags!r}"
        )

    def test_zero_entry_price_open_position_is_dropped(self) -> None:
        """review-5: an OPEN position with a zero entry price (a single buy@0
        that never closes) is corrupt input on the OPEN path too. It must be
        dropped — not persisted with entry_price_avg=0, which would feed a
        fabricated unrealized_pnl (mark*qty) to the equity reconstructor — and
        counted via dropped_flags, the same as the closed path."""
        fills = [
            _make_fill(side="buy", price=0.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
        ]
        dropped_flags: dict[str, object] = {}
        positions = _match_positions_fifo(
            "BTCUSDT", fills, "strat-1", dropped_flags=dropped_flags
        )
        assert len(positions) == 0
        assert dropped_flags.get("zero_entry_price_dropped") == 1

    def test_malformed_monetary_field_is_surfaced_not_silently_dropped(self) -> None:
        """Specialist follow-up (pr-test-analyzer / silent-failure-hunter):
        the Decimal parse (M-0717) replaced `float(fill[...] or 0)` — which
        RAISED on a present-but-non-numeric value (e.g. quantity="abc") — with
        `_decimal_or_none(...) or Decimal(0)`, which coerces to 0. A corrupt
        monetary field would then silently drop the fill from the FIFO
        reconstruction with no signal, contradicting the batch's own fail-loud
        thesis. The drop must be SURFACED via the `malformed_fill_field_dropped`
        counter (the same drop-and-count channel as `zero_entry_price_dropped`),
        not swallowed."""
        good = _make_fill(side="buy", price=100.0, quantity=1.0,
                          timestamp="2024-01-01T00:00:00+00:00")
        # quantity present but non-numeric (connector/parse corruption). The
        # old float("GARBAGE") path crashed here; the Decimal path must count
        # it, not silently coerce qty->0 and vanish the fill.
        corrupt_qty = _make_fill(side="buy", price=100.0, quantity=1.0,
                                 timestamp="2024-01-02T00:00:00+00:00")
        corrupt_qty["quantity"] = "GARBAGE"
        # price stored as a non-finite sentinel string ('NaN').
        corrupt_price = _make_fill(side="sell", price=100.0, quantity=1.0,
                                   timestamp="2024-01-03T00:00:00+00:00")
        corrupt_price["price"] = "NaN"
        dropped_flags: dict[str, object] = {}
        # Must not raise (the old float("GARBAGE") raised ValueError).
        _match_positions_fifo(
            "BTCUSDT", [good, corrupt_qty, corrupt_price], "strat-1",
            dropped_flags=dropped_flags,
        )
        # Two present-but-unparseable monetary fields -> surfaced, not silent.
        assert dropped_flags.get("malformed_fill_field_dropped") == 2, (
            f"malformed monetary input must be surfaced via dropped_flags; "
            f"got {dropped_flags!r}"
        )

    def test_absent_optional_field_not_counted_as_malformed(self) -> None:
        """False-positive guard for the malformed-field counter: a legitimately
        ABSENT field (e.g. no `fee` key — common for many connectors) is not
        corruption and must NOT increment `malformed_fill_field_dropped`. Only
        PRESENT-but-unparseable values count."""
        f_buy = _make_fill(side="buy", price=100.0, quantity=1.0,
                           timestamp="2024-01-01T00:00:00+00:00")
        f_sell = _make_fill(side="sell", price=110.0, quantity=1.0,
                            timestamp="2024-01-02T00:00:00+00:00")
        f_buy.pop("fee", None)
        f_sell.pop("fee", None)
        dropped_flags: dict[str, object] = {}
        positions = _match_positions_fifo(
            "BTCUSDT", [f_buy, f_sell], "strat-1", dropped_flags=dropped_flags
        )
        assert len(positions) == 1  # well-formed trade survives
        assert "malformed_fill_field_dropped" not in dropped_flags

    def test_large_magnitude_field_does_not_crash_reconstruction(self) -> None:
        """Red-team 2026-05-27: the float->Decimal conversion serialized output
        via `float(round(Decimal, n))`. `round(Decimal, 8)` quantizes within the
        28-digit decimal context and raises InvalidOperation once the value
        needs more digits (>=1e20 rounded to 8dp). The matcher runs in a bare
        per-symbol loop, so that uncaught crash would take down the WHOLE
        strategy reconstruction on corrupt large-magnitude input — which the
        prior float path tolerated. A huge (corrupt) size must be handled by the
        boundary serializer, not raise."""
        # quantity 1e22 -> size_base 1e22: finite (passes _decimal_or_none and
        # the is_finite() guard), then hits the boundary round() that crashed.
        fills = [
            _make_fill(side="buy", price=1.0, quantity=1e22,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=2.0, quantity=1e22,
                       timestamp="2024-01-02T00:00:00+00:00"),
        ]
        # Must not raise decimal.InvalidOperation.
        positions = _match_positions_fifo("DOGE", fills, "strat-1")
        assert len(positions) == 1
        # Value preserved, serialized as a finite float (no crash).
        assert positions[0]["size_base"] == 1e22
        # realized_pnl = (2 - 1) * 1e22 - 0 fees, serialized without raising.
        assert positions[0]["realized_pnl"] == 1e22

    def test_roi_net_of_fees_classifies_fee_only_loser_as_loser(self) -> None:
        """KPI-17 follow-up regression. The prior ROI formula was
        `(exit-entry)/entry` (gross price change), which classified a
        flat-price + fees-eat-everything position as a winner because
        ROI=0 and the winner test was `roi > 0`. The new formula is
        `realized_pnl / notional` (net return), so the same position
        registers ROI < 0 and is correctly bucketed as a loser. Confirmed
        in production against OKX strategy 07c14340 where 2 closed
        positions had price exit==entry but realized_pnl=-fees."""
        fills = [
            _make_fill(side="buy", price=1991.69, quantity=1.0, fee=11.16,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=1991.69, quantity=1.0, fee=0.0,
                       timestamp="2024-01-01T00:00:01+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        assert len(positions) == 1
        pos = positions[0]
        assert pos["realized_pnl"] < 0
        # ROI is now NET of fees -> negative for fee-only-loser position
        assert pos["roi"] < 0

    def test_duration_days_fractional_for_sub_day_holds(self) -> None:
        """KPI-17 follow-up: positions held for hours within a single day
        produce fractional duration_days (round to 4 decimals) instead of
        int-truncating to 0. Migration 092 widened the column from
        INTEGER to NUMERIC."""
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-01T08:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=1.0,
                       timestamp="2024-01-01T18:00:00+00:00"),  # 10h later
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        assert len(positions) == 1
        # 10 hours of 24 = 0.4167 days
        assert abs(positions[0]["duration_days"] - 10 / 24) < 0.001


class TestFIFOPhantomPositionScenarios:
    """H-0808 / P1100: the 'phantom positions' bug class reproduces when
    fills arrive with timestamp ambiguity (duplicate timestamps), out of
    order, or re-imported with a colliding timestamp from an overlapping
    backfill window. A phantom is a spurious zero-size or zero-duration
    position whose entry/exit collapse to a single fill price and that
    never reflects a real open exposure. These tests pin the absence of
    phantoms across the under-covered scenarios.

    All numeric expectations are hand-computed from the fills, not echoed
    from any mock return value.
    """

    def test_duplicate_timestamp_buy_then_sell_one_clean_position(self) -> None:
        """Two fills carrying the SAME timestamp (tie-break ambiguity) must
        still match into ONE closed position — no phantom open leg. buy 1@100
        and sell 1@110 at identical ts → 1 closed long, duration 0 (same ts),
        no second 'shadow' position."""
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        assert len(positions) == 1, (
            f"duplicate-timestamp pair must close to exactly 1 position, "
            f"got {len(positions)} (phantom shadow position?)"
        )
        pos = positions[0]
        assert pos["status"] == "closed"
        assert pos["side"] == "long"
        assert pos["entry_price_avg"] == 100.0
        assert pos["exit_price_avg"] == 110.0
        # Same timestamp → zero duration, NOT a negative or phantom value.
        assert pos["duration_days"] == 0.0
        assert pos["duration_seconds"] == 0

    @pytest.mark.asyncio
    async def test_out_of_order_arrival_sorted_before_matching(self) -> None:
        """Fills supplied out of timestamp order (sell row first, buy row
        second) must be sorted by timestamp inside reconstruct_positions so
        FIFO sees buy→sell. A regression dropping the per-symbol sort would
        treat the sell as opening a short and the buy as opening a long,
        producing two phantom opens instead of one closed long."""
        # Provided sell-first, but timestamps say buy (Jan 1) precedes
        # sell (Jan 2).
        fills = [
            _make_fill(side="sell", price=110.0, quantity=1.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
            _make_fill(side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
        ]
        mock_supabase = _make_mock_supabase(fills=fills)
        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            await reconstruct_positions("strat-1", mock_supabase)

        rows = mock_supabase.rpc_calls[0][1]["p_positions"]
        assert len(rows) == 1, (
            f"out-of-order fills must sort to one closed position, got "
            f"{len(rows)} (sort regressed → phantom opens?)"
        )
        pos = rows[0]
        assert pos["status"] == "closed"
        assert pos["side"] == "long", (
            "sorted FIFO must see buy(Jan1)→sell(Jan2): a long, not a short"
        )
        assert pos["entry_price_avg"] == 100.0
        assert pos["exit_price_avg"] == 110.0

    def test_reimported_overlapping_buy_same_timestamp_aggregates_not_phantom(
        self,
    ) -> None:
        """An overlapping backfill re-import delivers a SECOND buy with a
        timestamp identical to the original buy. FIFO must aggregate them
        into one weighted-average long of size 2 (entry 100), then close
        cleanly against a sell of 2 — NOT spawn a zero-duration phantom
        whose opened_at == closed_at."""
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            # Re-imported colliding-timestamp buy.
            _make_fill(side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=2.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        assert len(positions) == 1, (
            f"overlapping re-import must aggregate to 1 position, got "
            f"{len(positions)} (phantom from colliding timestamp?)"
        )
        pos = positions[0]
        assert pos["status"] == "closed"
        assert pos["side"] == "long"
        assert pos["size_base"] == 2.0
        assert pos["entry_price_avg"] == 100.0
        assert pos["exit_price_avg"] == 110.0
        # No phantom: opened_at strictly precedes closed_at.
        assert pos["opened_at"] != pos["closed_at"]
        assert pos["duration_seconds"] > 0


# ---------------------------------------------------------------------------
# reconstruct_positions (async, requires DB mocking)
# ---------------------------------------------------------------------------

class TestReconstructPositions:
    """Tests for reconstruct_positions — the async entry point that queries
    fills from DB, runs FIFO matching, and persists positions."""

    @pytest.mark.asyncio
    async def test_empty_fills_returns_empty_metrics(self) -> None:
        """No fills in DB -> returns empty dict, trade_metrics all zeros."""
        mock_supabase = _make_mock_supabase(fills=[])

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            result = await reconstruct_positions("strat-1", mock_supabase)

        assert result == {}

    @pytest.mark.asyncio
    async def test_single_position_metrics(self) -> None:
        """Single closed long position produces expected trade_metrics."""
        fills = [
            {
                "symbol": "BTCUSDT",
                "side": "buy",
                "price": 100.0,
                "quantity": 1.0,
                "fee": 0.1,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {},
                "is_fill": True,
            },
            {
                "symbol": "BTCUSDT",
                "side": "sell",
                "price": 110.0,
                "quantity": 1.0,
                "fee": 0.1,
                "timestamp": "2024-01-02T00:00:00+00:00",
                "raw_data": {},
                "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            result = await reconstruct_positions("strat-1", mock_supabase)

        assert result["total_positions"] == 1
        assert result["closed_positions"] == 1
        assert result["open_positions"] == 0
        assert result["win_rate"] == 1.0
        assert result["long_count"] == 1
        assert result["short_count"] == 0

    @pytest.mark.asyncio
    async def test_delete_and_reinsert_idempotent(self) -> None:
        """Run twice with same fills — result should be identical (idempotency)."""
        fills = [
            {
                "symbol": "BTCUSDT",
                "side": "buy",
                "price": 100.0,
                "quantity": 1.0,
                "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {},
                "is_fill": True,
            },
            {
                "symbol": "BTCUSDT",
                "side": "sell",
                "price": 110.0,
                "quantity": 1.0,
                "fee": 0.0,
                "timestamp": "2024-01-02T00:00:00+00:00",
                "raw_data": {},
                "is_fill": True,
            },
        ]

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            mock1 = _make_mock_supabase(fills=fills)
            result1 = await reconstruct_positions("strat-1", mock1)

            mock2 = _make_mock_supabase(fills=fills)
            result2 = await reconstruct_positions("strat-1", mock2)

        assert result1 == result2

    @pytest.mark.asyncio
    async def test_return_pins_position_trade_metrics_contract_h0638(self) -> None:
        """H-0638 regression: the producer must emit every key the consumer
        (`analytics_runner._compute_derived_trade_metrics`) reads via `.get()`.

        Pre-fix the return was an untyped `dict[str, Any]`; a renamed/typo'd
        producer key silently yielded None downstream and corrupted JSONB.
        PositionTradeMetrics(TypedDict) is annotation-only, so this asserts the
        RUNTIME shape so a dropped/renamed key (the failure mode the typing
        guards) is caught even though TypedDict is erased at runtime.
        """
        fills = [
            {
                "symbol": "BTCUSDT", "side": "buy", "price": 100.0,
                "quantity": 1.0, "fee": 0.1,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "sell", "price": 110.0,
                "quantity": 1.0, "fee": 0.1,
                "timestamp": "2024-01-02T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)
        with patch(
            "services.position_reconstruction.db_execute", side_effect=_run_sync
        ):
            result = await reconstruct_positions("strat-1", mock_supabase)

        # Every key the consumer reads must be present (data_quality_flags is
        # total=False — only present when non-empty, so excluded here).
        required = {
            "total_positions", "open_positions", "closed_positions",
            "win_rate", "avg_roi", "capital_weighted_roi", "avg_duration_days",
            "long_count", "short_count", "best_trade_roi", "worst_trade_roi",
            "avg_winning_trade", "avg_losing_trade", "winners_count",
            "losers_count", "realized_pnl_per_trade",
        }
        assert required.issubset(result.keys()), (
            f"producer dropped keys: {required - set(result.keys())}"
        )
        # H-0639: each realized_pnl_per_trade entry pins the RealizedTrade
        # (RealizedPnLRecord) element shape: side (long/short/None) + realized_pnl.
        for rec in result["realized_pnl_per_trade"]:
            assert set(rec.keys()) == {"side", "realized_pnl"}
            assert rec["side"] in ("long", "short", None)
            assert rec["realized_pnl"] is None or isinstance(
                rec["realized_pnl"], float
            )


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


async def _run_sync(fn):
    """Run a synchronous function in a thread, matching db_execute's contract."""
    return await asyncio.to_thread(fn)


# ---------------------------------------------------------------------------
# Phase 12 / Plan 04 — METRICS-05, METRICS-06
# ---------------------------------------------------------------------------
# METRICS-05: compute_exposure_metrics persists per-date exposure_series
#             alongside aggregates (refactor lines 461-487 — was discarded).
# METRICS-06: _compute_turnover_series with explicit Pitfall #19 docstring
#             contract (turnover = abs(Δposition × price) / nav).
# (H-0811: imports hoisted to the top of the module.)


def _make_exposure_snapshots_mock(snapshots: list[dict]) -> MagicMock:
    """Mock supabase whose position_snapshots select chain returns `snapshots`.

    Mirrors _make_snapshots_mock in test_position_reconstruction_edges.py.
    """
    mock = MagicMock()
    mock_table = MagicMock()
    m_sel = MagicMock()
    m_eq = MagicMock()
    m_order = MagicMock()
    # 277: `paginated_select` calls order() once per key, then range(start, end),
    # then execute(). Every order() answers the same builder; range() serves its slice.
    m_order.order.return_value = m_order
    m_order.range.side_effect = lambda s, e, _rows=snapshots: MagicMock(
        execute=lambda: MagicMock(data=_rows[s : e + 1])
    )
    m_eq.order.return_value = m_order
    m_sel.eq.return_value = m_eq
    mock_table.select.return_value = m_sel
    mock.table.return_value = mock_table
    return mock


@pytest.mark.asyncio
async def test_exposure_metrics_includes_series() -> None:
    """METRICS-05: per-date exposure arrays now persist as exposure_series
    alongside aggregates (was previously discarded after aggregation)."""
    snaps = [
        {"snapshot_date": "2024-01-01", "side": "long", "size_usd": 500.0},
        {"snapshot_date": "2024-01-01", "side": "short", "size_usd": 300.0},
        {"snapshot_date": "2024-01-02", "side": "long", "size_usd": 600.0},
        {"snapshot_date": "2024-01-02", "side": "short", "size_usd": 400.0},
    ]
    mock = _make_exposure_snapshots_mock(snaps)
    with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
        result = await compute_exposure_metrics("strat-1", mock)
    # Existing aggregates still present (no caller breakage)
    assert "mean_gross_exposure" in result
    assert "max_gross_exposure" in result
    # NEW: exposure_series with per-date entries
    assert "exposure_series" in result
    assert isinstance(result["exposure_series"], list)
    assert len(result["exposure_series"]) == 2
    for point in result["exposure_series"]:
        assert "date" in point
        assert "gross" in point
        assert "net" in point
    # Day 1: gross 800, net +200. Day 2: gross 1000, net +200.
    by_date = {p["date"]: p for p in result["exposure_series"]}
    assert by_date["2024-01-01"]["gross"] == 800.0
    assert by_date["2024-01-01"]["net"] == 200.0
    assert by_date["2024-01-02"]["gross"] == 1000.0
    assert by_date["2024-01-02"]["net"] == 200.0


@pytest.mark.asyncio
async def test_exposure_metrics_empty_when_no_snapshots() -> None:
    """Audit H-0747: empty position_snapshots must NOT return a bare {} —
    that was the silent-failure pin VolumeExposureTab rendered as $0
    across all exposure cards. The contract is now: return a
    data_quality_flags marker so dashboards can render an explicit
    'no data' state. Aggregate keys are NOT populated (no spurious zeros)."""
    mock = _make_exposure_snapshots_mock([])
    with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
        result = await compute_exposure_metrics("strat-1", mock)
    # Must not regress to bare {} (silent fail) and must not invent
    # zero aggregates.
    assert result.get("data_quality_flags", {}).get(
        "exposure_metrics_no_snapshots"
    ) is True
    assert "mean_gross_exposure" not in result
    assert "exposure_series" not in result




def test_turnover_series_contract() -> None:
    """METRICS-06 / Pitfall 19: turnover = abs(Δposition × price) / NAV per docstring contract."""
    # Synthetic: position changes by 1.0 unit, price=100, nav=10000 → turnover = 0.01
    positions_by_date = {
        "2025-01-01": {"BTC": 0.0},
        "2025-01-02": {"BTC": 1.0},
        "2025-01-03": {"BTC": 1.0},
    }
    prices_by_date = {
        "2025-01-01": {"BTC": 100.0},
        "2025-01-02": {"BTC": 100.0},
        "2025-01-03": {"BTC": 100.0},
    }
    nav_by_date = {
        "2025-01-01": 10000.0,
        "2025-01-02": 10000.0,
        "2025-01-03": 10000.0,
    }
    series = _compute_turnover_series(positions_by_date, prices_by_date, nav_by_date)
    assert isinstance(series, list)
    days = {p["date"]: p["turnover"] for p in series}
    # Day 1: no prior position → turnover = 0
    assert abs(days.get("2025-01-01", 999.0) - 0.0) < 1e-9
    # Day 2: Δ = 1.0, price = 100, nav = 10000 → 0.01
    assert "2025-01-02" in days
    assert abs(days["2025-01-02"] - 0.01) < 1e-9
    # Day 3: Δ = 0 → turnover = 0
    assert abs(days.get("2025-01-03", 0.0) - 0.0) < 1e-9


def test_turnover_series_empty_input() -> None:
    """METRICS-06: empty input returns empty list (graceful)."""
    assert _compute_turnover_series({}, {}, {}) == []


def test_turnover_series_zero_nav_short_circuit() -> None:
    """METRICS-06 / T-12-04-02 mitigation: zero or negative NAV → turnover=0."""
    positions_by_date = {
        "2025-01-01": {"BTC": 0.0},
        "2025-01-02": {"BTC": 1.0},
    }
    prices_by_date = {
        "2025-01-01": {"BTC": 100.0},
        "2025-01-02": {"BTC": 100.0},
    }
    nav_by_date = {
        "2025-01-01": 10000.0,
        "2025-01-02": 0.0,  # zero NAV → must short-circuit, not raise ZeroDivisionError
    }
    series = _compute_turnover_series(positions_by_date, prices_by_date, nav_by_date)
    days = {p["date"]: p["turnover"] for p in series}
    assert days["2025-01-02"] == 0.0


def test_turnover_series_multi_symbol() -> None:
    """METRICS-06: turnover sums abs(Δ × price) across all symbols, divided by NAV."""
    positions_by_date = {
        "2025-01-01": {"BTC": 0.0, "ETH": 0.0},
        "2025-01-02": {"BTC": 1.0, "ETH": 5.0},
    }
    prices_by_date = {
        "2025-01-01": {"BTC": 100.0, "ETH": 50.0},
        "2025-01-02": {"BTC": 100.0, "ETH": 50.0},
    }
    nav_by_date = {
        "2025-01-01": 10000.0,
        "2025-01-02": 10000.0,
    }
    series = _compute_turnover_series(positions_by_date, prices_by_date, nav_by_date)
    days = {p["date"]: p["turnover"] for p in series}
    # Δ_BTC × P_BTC + Δ_ETH × P_ETH = 1*100 + 5*50 = 350; nav=10000 → 0.035
    assert abs(days["2025-01-02"] - 0.035) < 1e-9


# ---------------------------------------------------------------------------
# Audit-2026-05-07 G12.C.* — regression tests
# ---------------------------------------------------------------------------
# Each test below pins one finding in the FIX-LIST so a future regression
# fails the suite at the expected point.


class TestAtomicRebuildRPC:
    """G12.C.1 / G12.C.2: persistence flips from
    ``positions.delete().insert()`` (PostgREST, no transaction) to a
    SECURITY DEFINER RPC `reconstruct_positions_atomic(uuid, jsonb)`
    (migration 113) that does DELETE+INSERT atomically per-strategy
    under an advisory xact lock."""

    @pytest.mark.asyncio
    async def test_reconstruct_calls_atomic_rebuild_rpc_with_payload(self) -> None:
        fills = [
            {
                "symbol": "BTCUSDT",
                "side": "buy",
                "price": 100.0,
                "quantity": 1.0,
                "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {},
                "is_fill": True,
            },
            {
                "symbol": "BTCUSDT",
                "side": "sell",
                "price": 110.0,
                "quantity": 1.0,
                "fee": 0.0,
                "timestamp": "2024-01-02T00:00:00+00:00",
                "raw_data": {},
                "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            await reconstruct_positions("strat-1", mock_supabase)

        # Exactly one RPC invocation, with the expected name and payload shape.
        assert len(mock_supabase.rpc_calls) == 1
        name, payload = mock_supabase.rpc_calls[0]
        assert name == "reconstruct_positions_atomic"
        assert payload is not None
        assert payload["p_strategy_id"] == "strat-1"
        assert isinstance(payload["p_positions"], list)
        assert len(payload["p_positions"]) == 1
        # Payload row carries every column the legacy INSERT wrote.
        row = payload["p_positions"][0]
        for col in (
            "strategy_id", "symbol", "side", "status",
            "entry_price_avg", "exit_price_avg", "size_base", "size_peak",
            "realized_pnl", "fee_total", "roi", "duration_days",
            "opened_at", "closed_at", "fill_count", "funding_pnl",
        ):
            assert col in row, f"missing column {col} in atomic-rebuild payload"

    @pytest.mark.asyncio
    async def test_reconstruct_does_not_use_legacy_delete_path(self) -> None:
        """Audit G12.C.1: the legacy ``positions.delete()`` PostgREST
        path is NOT called. All persistence must flow through the RPC."""
        fills = [
            {
                "symbol": "BTCUSDT",
                "side": "buy",
                "price": 100.0,
                "quantity": 1.0,
                "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {},
                "is_fill": True,
            },
            {
                "symbol": "BTCUSDT",
                "side": "sell",
                "price": 110.0,
                "quantity": 1.0,
                "fee": 0.0,
                "timestamp": "2024-01-02T00:00:00+00:00",
                "raw_data": {},
                "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            await reconstruct_positions("strat-1", mock_supabase)

        # Old path: supabase.table('positions').delete() — must not be called.
        assert not mock_supabase.table_positions.delete.called, (
            "regression: legacy positions.delete() PostgREST path was invoked; "
            "atomic-rebuild RPC must own DELETE+INSERT (G12.C.1)"
        )
        # And no direct positions.insert() either.
        assert not mock_supabase.table_positions.insert.called, (
            "regression: legacy positions.insert() PostgREST path was invoked"
        )

    @pytest.mark.asyncio
    async def test_concurrent_same_strategy_reconstructs_are_serialized(
        self,
    ) -> None:
        """H-0807 (Python caller layer / P1101): two concurrent
        ``reconstruct_positions(strategy_id=X)`` callers must NOT both run
        their atomic-rebuild RPC in parallel. The per-strategy in-memory
        ``_RECONSTRUCT_LOCKS`` asyncio.Lock serializes them — one waits for
        the other. We widen the RPC critical section with a real sleep and
        track the max observed in-flight count; serialized → max == 1.

        NOTE: this exercises the in-memory caller-side serialization only.
        The SQL-side ``pg_advisory_xact_lock`` inside migration 113's RPC
        body is a cross-process defense that cannot be exercised with a
        mocked supabase client — see the FLAGGED note in the batch report.
        """
        import threading
        import time

        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=1.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
        ]

        in_flight = 0
        max_in_flight = 0
        counter_lock = threading.Lock()

        def _make_serialization_tracking_supabase():
            mock = _make_mock_supabase(fills=fills)
            original_rpc = mock.rpc

            def _tracking_rpc(name, payload=None):
                nonlocal in_flight, max_in_flight
                handle = original_rpc(name, payload)
                if name == "reconstruct_positions_atomic":
                    # Runs inside db_execute's worker thread (_run_sync).
                    real_execute = handle.execute

                    def _execute_with_tracking():
                        nonlocal in_flight, max_in_flight
                        with counter_lock:
                            in_flight += 1
                            max_in_flight = max(max_in_flight, in_flight)
                        try:
                            # Widen the window so a parallel caller would
                            # overlap if the lock failed to serialize.
                            time.sleep(0.05)
                            return real_execute()
                        finally:
                            with counter_lock:
                                in_flight -= 1

                    handle.execute = _execute_with_tracking
                return handle

            mock.rpc = _tracking_rpc
            return mock

        mock_a = _make_serialization_tracking_supabase()
        mock_b = _make_serialization_tracking_supabase()

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            # SAME strategy_id for both callers — must serialize.
            await asyncio.gather(
                reconstruct_positions("strat-shared", mock_a),
                reconstruct_positions("strat-shared", mock_b),
            )

        assert max_in_flight == 1, (
            "concurrent same-strategy reconstructs overlapped in the "
            f"atomic-rebuild RPC (max_in_flight={max_in_flight}); the "
            "per-strategy lock failed to serialize — a parallel DELETE+INSERT "
            "race (P1101) is possible"
        )
        # Both still completed (the lock serialized, did not drop one).
        assert len(mock_a.rpc_calls) == 1
        assert len(mock_b.rpc_calls) == 1

    @pytest.mark.asyncio
    async def test_different_strategies_lock_independently(self) -> None:
        """H-0807: the serialization lock is keyed per-strategy. Two
        reconstructs for DIFFERENT strategies must each acquire their own
        ``_RECONSTRUCT_LOCKS`` entry — a single global lock would be a
        throughput regression and would mean the lock is not actually
        scoped to the racing entity (the strategy)."""
        import services.position_reconstruction as pr_mod

        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=1.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
        ]
        mock_a = _make_mock_supabase(fills=fills)
        mock_b = _make_mock_supabase(fills=fills)

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            await asyncio.gather(
                reconstruct_positions("strat-A", mock_a),
                reconstruct_positions("strat-B", mock_b),
            )

        # Distinct lock objects registered, one per strategy_id.
        assert "strat-A" in pr_mod._RECONSTRUCT_LOCKS
        assert "strat-B" in pr_mod._RECONSTRUCT_LOCKS
        assert (
            pr_mod._RECONSTRUCT_LOCKS["strat-A"]
            is not pr_mod._RECONSTRUCT_LOCKS["strat-B"]
        ), "per-strategy lock collapsed into a shared object"


class TestFlipFillFeeProration:
    """G12.C.3: a closing fill that overshoots and flips direction must
    prorate the fill's fee between the closed leg and the new opening
    leg by ``size_used / qty``. The previous code reset
    ``total_fees=0.0`` after recording the closed position, so the new
    leg started with fee_total=0 even though its opening fill paid a fee.
    """

    def test_flip_fill_fee_split_preserves_total(self) -> None:
        """fees(closed) + total_fees(seed of new leg) == fee on the
        flip-fill (prior fees cleanly attributed to the closed leg)."""
        # Open long 1 unit @100, then sell 2 units @110 (closes long,
        # opens short of 1 unit). The sell fee is 1.0 — half should
        # close the long (1/2 ratio), half should seed the short.
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0, fee=0.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=2.0, fee=1.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        # Two positions: closed long, then open short.
        assert len(positions) == 2
        closed = next(p for p in positions if p["status"] == "closed")
        opened = next(p for p in positions if p["status"] == "open")

        # G12.C.3: closing-fill fee (1.0) is split 50/50 because the
        # 2-unit sell closed 1 unit of long and opened 1 unit of short.
        assert abs(closed["fee_total"] - 0.5) < 1e-9, (
            f"expected closed fee 0.5, got {closed['fee_total']}"
        )
        assert abs(opened["fee_total"] - 0.5) < 1e-9, (
            f"expected opened-leg seed fee 0.5, got {opened['fee_total']}"
        )
        # And the total across both legs equals the original fee on the fill.
        assert abs(closed["fee_total"] + opened["fee_total"] - 1.0) < 1e-9


class TestPosSideAdversarialInjection:
    """G12.C.4: posSide from raw_data is treated as a HINT only — when
    it disagrees with the side-derived direction we PREFER side and
    flag the mismatch. Previously a hostile exchange response could
    flip the published position direction unconditionally."""

    def test_pos_side_conflicts_with_side_prefers_side_and_flags(self) -> None:
        # A 'buy' fill with posSide='short' — pre-fix this opened a
        # short. Post-fix it opens a long and flags the mismatch.
        fills = [
            _make_fill(
                side="buy", price=100.0, quantity=1.0,
                timestamp="2024-01-01T00:00:00+00:00",
                raw_data={"posSide": "short"},
            ),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        assert len(positions) == 1
        pos = positions[0]
        assert pos["side"] == "long", (
            "side-derived direction must win over hostile posSide"
        )
        assert pos.get("data_quality_flags", {}).get("posSide_side_mismatch") is True

    def test_pos_side_garbage_value_is_ignored(self) -> None:
        """G12.C.4: posSide values outside the whitelist are dropped to
        empty so they cannot influence direction at all."""
        fills = [
            _make_fill(
                side="buy", price=100.0, quantity=1.0,
                timestamp="2024-01-01T00:00:00+00:00",
                raw_data={"posSide": "<script>"},
            ),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        assert len(positions) == 1
        # No mismatch flag — posSide was sanitized BEFORE direction
        # determination, so there is no conflict to report.
        assert positions[0]["side"] == "long"
        flags = positions[0].get("data_quality_flags", {}) or {}
        assert flags.get("posSide_side_mismatch") is not True


class TestExitVWAPAcrossClosingFills:
    """G12.C.5: exit_avg must be VWAP across ALL closing fills, not the
    last fill's price. Multi-leg exits (sell 0.3 @99, sell 0.3 @101,
    sell 0.4 @103) must roll up to ~101.2."""

    def test_multi_fill_exit_uses_vwap(self) -> None:
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0, fee=0.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=99.0, quantity=0.3, fee=0.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
            _make_fill(side="sell", price=101.0, quantity=0.3, fee=0.0,
                       timestamp="2024-01-03T00:00:00+00:00"),
            _make_fill(side="sell", price=103.0, quantity=0.4, fee=0.0,
                       timestamp="2024-01-04T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        assert len(positions) == 1
        pos = positions[0]
        # VWAP = (99*0.3 + 101*0.3 + 103*0.4) / 1.0 = 29.7 + 30.3 + 41.2 = 101.2
        assert abs(pos["exit_price_avg"] - 101.2) < 1e-6, (
            f"expected VWAP 101.2, got {pos['exit_price_avg']}"
        )
        # And realized_pnl uses VWAP, not last-fill price (103).
        # entry=100, exit_vwap=101.2, qty=1 → realized_pnl=1.2
        assert abs(pos["realized_pnl"] - 1.2) < 1e-6


class TestDecimalMoneyArithmetic:
    """Audit-2026-05-07 M-0717 / M-0718 / H-0735 / H-0740.

    WHY these matter: the FIFO matcher accumulates `total_entry_cost`,
    `total_entry_qty`, fees and `net_qty` over potentially thousands of
    fills. The trades table columns are NUMERIC; the prior code parsed them
    as Python `float`, so `qty += 0.23` repeated thousands of times drifted
    below the 8-decimal rounding boundary and persisted a `size_base` that
    was *wrong* (e.g. 6899.99999999 instead of 6900.0). Funding, meanwhile,
    was already computed in `Decimal` — so `realized_pnl` (float) and
    `funding_pnl` (Decimal→float) lived in different numeric domains and
    could not be summed without silent FP drift (H-0740). Running ALL money
    math in `Decimal` and serializing to float only at the output boundary
    makes the stored value exact and puts both halves in the same domain.

    These tests assert EXACT equality (no tolerance): on the old float path
    the accumulated value carried a sub-ULP error that survived the round to
    8 places; with Decimal it is exactly the analytic value. A regression to
    float `+=` re-introduces the drift and fails the `== exact` assertions.
    """

    def test_quantity_accumulation_is_exact_over_thousands_of_fills(self) -> None:
        """M-0717: 30 000 buy fills of qty=0.23 accumulate to EXACTLY 6900.0.

        Float `0.23` is not representable, so `sum(0.23 for _ in range(30000))`
        == 6899.999999999... which `round(.,8)` pins to 6899.99999999 — a
        wrong, drifted `size_base`. Decimal accumulation yields exactly 6900,
        so the persisted `size_base` is 6900.0. Fails on the pre-fix float
        matcher (would assert-fail at 6899.99999999 != 6900.0)."""
        fills = [
            _make_fill(side="buy", price=100.0, quantity=0.23,
                       timestamp=f"2024-01-01T00:{(i // 60) % 60:02d}:{i % 60:02d}+00:00")
            for i in range(30_000)
        ]
        # Close the entire 6900-base long in one sell so a single position
        # carries the full accumulated size.
        fills.append(_make_fill(side="sell", price=110.0, quantity=6900.0,
                                 timestamp="2024-06-01T00:00:00+00:00"))
        fills.sort(key=lambda f: f["timestamp"])
        positions = _match_positions_fifo("PEPEUSDT", fills, "strat-1")
        assert len(positions) == 1, f"expected one clean position, got {len(positions)}"
        pos = positions[0]
        # EXACT — not approx. Float drift would make this 6899.99999999.
        assert pos["size_base"] == 6900.0, (
            f"size_base must be exact 6900.0 (Decimal); float drift gives "
            f"6899.99999999. Got {pos['size_base']!r}"
        )
        # entry VWAP is exactly the single fill price; realized_pnl exact too.
        assert pos["entry_price_avg"] == 100.0
        assert pos["realized_pnl"] == 69000.0  # (110-100) * 6900

    def test_memecoin_scale_size_is_exact_not_float_drifted(self) -> None:
        """M-0718: a memecoin-scale position stores its EXACT base size.

        The finding cites `1000000.0 - 999999.9999999999` exceeding the old
        `1e-12` epsilon. Here two large fractional buys (99999999.99 +
        12345678.99) sum to EXACTLY 112345678.98 in Decimal, but in float
        accumulate to 112345678.97999999 — which `round(.,8)` does NOT
        repair (the drift is at the 2nd decimal of a 1e8-magnitude value).
        With Decimal the stored `size_base` is exact. Fails on the pre-fix
        float matcher at 112345678.97999999 != 112345678.98."""
        fills = [
            _make_fill(side="buy", price=0.0001, quantity=99999999.99,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="buy", price=0.0001, quantity=12345678.99,
                       timestamp="2024-01-02T00:00:00+00:00"),
            _make_fill(side="sell", price=0.00012, quantity=112345678.98,
                       timestamp="2024-02-01T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("MEMEUSDT", fills, "strat-1")
        # Exactly one closed position, no phantom flip leg from float residue.
        assert len(positions) == 1, (
            f"expected one clean close (no phantom flip), got {len(positions)}: "
            f"{[(p['status'], p['size_base']) for p in positions]}"
        )
        pos = positions[0]
        assert pos["status"] == "closed"
        assert pos["size_base"] == 112345678.98, (
            f"memecoin size must be exact 112345678.98 (Decimal); float drift "
            f"gives 112345678.97999999. Got {pos['size_base']!r}"
        )

    def test_realized_pnl_exact_decimal_at_persisted_precision(self) -> None:
        """H-0735 / H-0740: realized_pnl is Decimal-derived, exact at the
        persisted 4-decimal precision — same numeric domain as funding_pnl.

        WHY: realized_pnl and funding_pnl are the two halves of total P&L; a
        downstream consumer summing them must not accumulate cross-domain FP
        error (H-0740). Here a two-fill VWAP entry (135.62×4.8 + 20.3773×2.5)
        closed at 23.99 yields realized_pnl that the FLOAT path rounds to
        -526.7923, but the exact Decimal value rounds to -526.7922 — a
        difference at the 4th decimal, i.e. the *persisted* precision, not
        hidden noise. Funding is already Decimal; making realized_pnl Decimal
        too removes the drift that flipped borderline SQN / profit-factor
        signs. Fails on the pre-fix float matcher (-526.7923 != -526.7922)."""
        fills = [
            _make_fill(side="buy", price=135.62, quantity=4.8,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="buy", price=20.3773, quantity=2.5,
                       timestamp="2024-01-01T00:00:01+00:00"),
            _make_fill(side="sell", price=23.99, quantity=7.3,
                       timestamp="2024-01-02T00:00:00+00:00"),
        ]
        positions = _match_positions_fifo("ALTUSDT", fills, "strat-1")
        assert len(positions) == 1
        pos = positions[0]
        assert pos["size_base"] == 7.3, f"got {pos['size_base']!r}"
        # Exact at 4dp — the float path drifts to -526.7923 here.
        assert pos["realized_pnl"] == -526.7922, (
            f"realized_pnl must be the exact Decimal value -526.7922 at the "
            f"persisted 4dp precision; float gives -526.7923. Got "
            f"{pos['realized_pnl']!r}"
        )


class TestSymbolAndExchangeBucketing:
    """G12.C.6: bucket fills by (symbol, exchange) and DROP fills with
    no symbol (don't bucket under 'UNKNOWN')."""

    @pytest.mark.asyncio
    async def test_separate_lifecycles_for_same_symbol_different_exchange(self) -> None:
        """A Binance BTCUSDT trade and an OKX BTCUSDT-SWAP trade must
        produce two independent FIFO lifecycles (or here: two separate
        opens), not be merged into one bucket."""
        fills = [
            {
                "symbol": "BTCUSDT", "exchange": "binance", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT-SWAP", "exchange": "okx", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:01+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            await reconstruct_positions("strat-1", mock_supabase)

        # Two separate (open) positions in the persisted payload,
        # one per (symbol, exchange) bucket — proves we did NOT merge.
        assert len(mock_supabase.rpc_calls) == 1
        _, payload = mock_supabase.rpc_calls[0]
        rows = payload["p_positions"]
        assert len(rows) == 2, (
            f"expected 2 separate position lifecycles (one per "
            f"(symbol, exchange)), got {len(rows)}"
        )

    @pytest.mark.asyncio
    async def test_symbol_less_fills_dropped_and_flagged(self) -> None:
        """Fills with no `symbol` key are dropped from FIFO matching and
        a `fills_dropped_no_symbol` counter is exposed in the result's
        data_quality_flags so analytics_runner can persist it."""
        fills = [
            {
                "symbol": "", "exchange": "binance", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {"hint": "instId=missing"}, "is_fill": True,
            },
            {
                "symbol": None, "exchange": "binance", "side": "sell",
                "price": 110.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-02T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            result = await reconstruct_positions("strat-1", mock_supabase)

        flags = result.get("data_quality_flags") or {}
        assert flags.get("fills_dropped_no_symbol") == 2, (
            f"expected 2 dropped fills, got flags={flags}"
        )
        # Atomic rebuild was still called (idempotent — empty positions
        # rebuild just wipes any stale rows).
        assert len(mock_supabase.rpc_calls) == 1
        assert mock_supabase.rpc_calls[0][1]["p_positions"] == []


class TestExposureSharedApiKeyGuard:
    """G12.C.7: when two strategies share an api_key_id, position_snapshots
    contains account-level (not strategy-level) exposure. Computing
    exposure_metrics in that case mixes the strategies. The guard
    refuses to compute and surfaces a flag."""

    @pytest.mark.asyncio
    async def test_shared_api_key_skips_exposure_with_flag(self) -> None:
        # Build a mock that:
        #   strategies.select('api_key_id').eq('id', X).limit(1).execute()
        #     -> [{'api_key_id': 'shared-key'}]
        #   strategies.select('id').eq('api_key_id', 'shared-key').execute()
        #     -> [{'id': 'A'}, {'id': 'B'}]   ← shared
        mock = MagicMock()

        # First call (api_key_id lookup): chain ends in .limit(1).execute()
        first_chain_execute = MagicMock(return_value=MagicMock(
            data=[{"api_key_id": "shared-key"}]
        ))
        # Second call (sibling lookup): chain ends in .eq().execute()
        second_chain_execute = MagicMock(return_value=MagicMock(
            data=[{"id": "A"}, {"id": "B"}]
        ))

        # Build a shared select() handle whose .eq() can return either
        # branch depending on whether .limit() is then called.
        select_handle = MagicMock()
        eq_handle = MagicMock()
        # .limit(1).execute() goes to first_chain_execute
        limit_handle = MagicMock()
        limit_handle.execute = first_chain_execute
        eq_handle.limit.return_value = limit_handle
        # .execute() (no .limit) goes to second_chain_execute
        eq_handle.execute = second_chain_execute
        select_handle.eq.return_value = eq_handle

        strategies_table = MagicMock()
        strategies_table.select.return_value = select_handle

        def _table(name: str):
            if name == "strategies":
                return strategies_table
            return MagicMock()

        mock.table = _table

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            result = await compute_exposure_metrics("strat-A", mock)

        # When shared, computation is REFUSED — only the flag is returned.
        assert "mean_gross_exposure" not in result
        flags_out = result.get("data_quality_flags", {})
        assert flags_out.get("exposure_metrics_skipped_shared_api_key") is True
        # Audit-2026-05-07 M-0713: the contamination short-circuit returns
        # NO `exposure_series` key, so the sibling-table writer (kind=
        # exposure_series) needs an explicit "series skipped" signal alongside
        # the scalar-aggregates skip flag — otherwise the consumer cannot
        # distinguish "skipped intentionally" from "writer silently lost it".
        assert flags_out.get("exposure_series_skipped_shared_api_key") is True
        assert "exposure_series" not in result

    @pytest.mark.asyncio
    async def test_apikey_lookup_failure_flags_fail_open(self) -> None:
        """Audit H-0738: when the api_key_id lookup raises, the
        contamination guard cannot run. The pre-fix code silently
        swallowed the error and proceeded — collapsing 'safe
        publish' and 'unverified publish' into the same output shape.
        Post-fix the output must surface
        `exposure_metrics_apikey_lookup_failed=True` so security
        reviewers and downstream consumers can distinguish the trust
        states without having to re-derive them from worker logs."""

        mock = MagicMock()

        # strategies.select(...).eq(...).limit(1).execute() RAISES
        strategies_table = MagicMock()
        select_handle = MagicMock()
        eq_handle = MagicMock()
        limit_handle = MagicMock()
        limit_handle.execute.side_effect = RuntimeError(
            "transient DB error on strategies lookup"
        )
        eq_handle.limit.return_value = limit_handle
        select_handle.eq.return_value = eq_handle
        strategies_table.select.return_value = select_handle

        # position_snapshots returns one valid row so exposure is
        # ACTUALLY computed (the fail-open path) rather than
        # short-circuiting on no-snapshots.
        snapshots_table = MagicMock()
        sn_sel = MagicMock()
        sn_eq = MagicMock()
        sn_order = MagicMock()
        # 277: `paginated_select` calls order() once per key, then range(), then
        # execute(). Every order() answers the same builder; range() serves one page.
        sn_order.order.return_value = sn_order
        sn_order.range.return_value.execute.return_value = MagicMock(data=[
            {"snapshot_date": "2024-01-01", "side": "long", "size_usd": 500.0},
        ])
        sn_eq.order.return_value = sn_order
        sn_sel.eq.return_value = sn_eq
        snapshots_table.select.return_value = sn_sel

        def _table(name: str):
            if name == "strategies":
                return strategies_table
            if name == "position_snapshots":
                return snapshots_table
            return MagicMock()

        mock.table = _table

        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ):
            result = await compute_exposure_metrics("strat-A", mock)

        # Fail-open publish: aggregates ARE present.
        assert "mean_gross_exposure" in result
        # But the marker MUST be present so the trust state is
        # discriminable — this is the H-0738 contract.
        assert (
            result.get("data_quality_flags", {}).get(
                "exposure_metrics_apikey_lookup_failed"
            ) is True
        )


class TestDurationSecondsWritten:
    """G12.C.9 (paired with D.3): position duration_seconds is written
    alongside duration_days. A 23h59m position has duration_days=0
    (legacy INTEGER column) but duration_seconds=86340 — preserves
    sub-day granularity for downstream consumers."""

    def test_duration_seconds_for_sub_day_hold(self) -> None:
        # 23h59m hold (86340 seconds, 0 calendar days when truncated)
        fills = [
            _make_fill(side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(side="sell", price=110.0, quantity=1.0,
                       timestamp="2024-01-01T23:59:00+00:00"),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-1")
        assert len(positions) == 1
        pos = positions[0]
        # int-truncated days: floor(86340/86400) == 0
        assert int(pos["duration_days"]) == 0
        # but sub-day-aware seconds preserved
        assert pos["duration_seconds"] == 86340

    @pytest.mark.asyncio
    async def test_duration_seconds_in_atomic_rebuild_payload(self) -> None:
        """Persistence path also includes duration_seconds (column added
        by migration 114; the JSONB→column projection in the 113 RPC
        ignores keys not in its column list, so it's safe to write
        before 114 lands)."""
        fills = [
            {
                "symbol": "BTCUSDT", "exchange": "binance", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "exchange": "binance", "side": "sell",
                "price": 110.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T23:59:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)
        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            await reconstruct_positions("strat-1", mock_supabase)
        rows = mock_supabase.rpc_calls[0][1]["p_positions"]
        assert len(rows) == 1
        assert rows[0]["duration_seconds"] == 86340
        # And data_quality_flags is NOT in the DB payload (transient key
        # is stripped before sending to the RPC, since positions table
        # has no such column).
        assert "data_quality_flags" not in rows[0]


# ---------------------------------------------------------------------------
# Audit-2026-05-07 round-2 / Block A — P1994
# ---------------------------------------------------------------------------
# avg_winning_trade / avg_losing_trade contract change: bucket by sign of
# `realized_pnl` (dollars) instead of `roi` (ratio); sum dollars instead of
# ratios; surface breakeven positions and None-PnL closed positions in
# data_quality_flags rather than silently bucketing them as losers via the
# `roi or 0 <= 0` path. See PLAN-ROUND-2-CRITICAL.md Task A.1.


class TestAvgWinningLosingTradeDollars:
    """P1994: avg_winning_trade / avg_losing_trade must be DOLLAR sums of
    `realized_pnl`, not averages of `roi` ratios.

    Four compounding bugs in the prior code:
      1) Sums ratios where _compute_derived_trade_metrics expects dollars
         (R:R, expectancy, SQN all keyed off these values).
      2) `roi <= 0` lumped breakevens (roi=0) into the losers bucket.
      3) `(p.get("roi") or 0) > 0` / <= 0 coerced roi=None silently into
         the losers bucket instead of flagging the missing-data case.
      4) `realized_pnl_per_trade` used `float(p.get("realized_pnl") or 0.0)`,
         emitting phantom-zero breakeven rows whenever realized_pnl was None.
    """

    @pytest.mark.asyncio
    async def test_avg_winning_trade_is_dollar_sum_not_roi_ratio(self) -> None:
        """Two winners with realized_pnl=+$500 and +$200 → avg_winning_trade
        must be 350.0 (dollar mean), NOT a ratio like 0.45."""
        # First trade: buy 1@100, sell 1@600 → realized_pnl=+500, roi=5.0
        # Second trade: buy 1@100, sell 1@300 → realized_pnl=+200, roi=2.0
        # If avg_winning_trade averaged ROIs, we'd see ~3.5. If it sums
        # dollars and divides by count, we'd see 350.0.
        fills = [
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "sell",
                "price": 600.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-02T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-03T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "sell",
                "price": 300.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-04T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        with patch("services.position_reconstruction.db_execute", side_effect=_run_sync):
            result = await reconstruct_positions("strat-1", mock_supabase)

        assert result["winners_count"] == 2
        assert result["losers_count"] == 0
        # Dollar mean: (500 + 200) / 2 = 350.0. NOT a ratio mean (~3.5).
        assert abs(result["avg_winning_trade"] - 350.0) < 1e-4, (
            f"expected dollar mean 350.0, got {result['avg_winning_trade']} "
            f"(if ~3.5, you're still averaging ROI ratios)"
        )

    @pytest.mark.asyncio
    async def test_breakeven_position_excluded_from_winners_and_losers(self) -> None:
        """A position with realized_pnl=0.0 (exit==entry, no fees) is a
        BREAKEVEN — not a winner, not a loser. The pre-fix code's
        `roi <= 0` bucketing lumped breakevens into losers, polluting
        avg_losing_trade with zeros and depressing the average.

        Post-fix: breakevens are excluded from both buckets and counted
        in data_quality_flags['breakeven_positions'] for surfacing."""
        # One winner ($100), one breakeven (0), one loser (-$50).
        # Patch _match_positions_fifo to return crafted positions so we
        # can hit the bucketing logic deterministically without depending
        # on FIFO arithmetic.
        crafted_positions = [
            {
                "strategy_id": "strat-1", "symbol": "BTCUSDT",
                "side": "long", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": 200.0,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": 100.0, "fee_total": 0.0, "roi": 1.0,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
            {
                "strategy_id": "strat-1", "symbol": "ETHUSDT",
                "side": "long", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": 100.0,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": 0.0, "fee_total": 0.0, "roi": 0.0,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
            {
                "strategy_id": "strat-1", "symbol": "SOLUSDT",
                "side": "long", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": 50.0,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": -50.0, "fee_total": 0.0, "roi": -0.5,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
        ]
        # Supabase just needs SOMETHING in fills to enter the loop.
        fills = [
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ), patch(
            "services.position_reconstruction._match_positions_fifo",
            return_value=crafted_positions,
        ):
            result = await reconstruct_positions("strat-1", mock_supabase)

        assert result["winners_count"] == 1
        assert result["losers_count"] == 1
        # Win rate denominator excludes the breakeven (1 of 2, not 1 of 3).
        assert abs(result["win_rate"] - 0.5) < 1e-9, (
            f"expected win_rate 0.5 (1 winner / 2 decided), got {result['win_rate']}"
        )
        # avg_winning_trade = $100 (sum of winner dollars / 1).
        assert abs(result["avg_winning_trade"] - 100.0) < 1e-6
        # avg_losing_trade = -$50 (loser-only — breakeven NOT included).
        assert abs(result["avg_losing_trade"] - (-50.0)) < 1e-6
        flags = result.get("data_quality_flags") or {}
        assert flags.get("breakeven_positions") == 1, (
            f"breakeven position must surface in data_quality_flags, got {flags}"
        )

    @pytest.mark.asyncio
    async def test_closed_position_missing_realized_pnl_is_surfaced(self) -> None:
        """A closed position with realized_pnl=None / roi=None is a data
        integrity hole — surfacing it as `positions_missing_realized_pnl`
        is correct. The pre-fix `or 0` coalescing silently bucketed it
        into losers (because 0 <= 0) and added a phantom breakeven row
        to realized_pnl_per_trade."""
        crafted_positions = [
            # Real winner so the metrics dict has populated buckets too.
            {
                "strategy_id": "strat-1", "symbol": "BTCUSDT",
                "side": "long", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": 110.0,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": 10.0, "fee_total": 0.0, "roi": 0.1,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
            # Closed but missing realized_pnl / roi (a data integrity hole).
            {
                "strategy_id": "strat-1", "symbol": "ETHUSDT",
                "side": "long", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": None,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": None, "fee_total": 0.0, "roi": None,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
        ]
        fills = [
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ), patch(
            "services.position_reconstruction._match_positions_fifo",
            return_value=crafted_positions,
        ):
            result = await reconstruct_positions("strat-1", mock_supabase)

        # Missing-PnL row must NOT have been bucketed as a loser via `or 0`.
        assert result["winners_count"] == 1
        assert result["losers_count"] == 0
        flags = result.get("data_quality_flags") or {}
        assert flags.get("positions_missing_realized_pnl") == 1, (
            f"closed position with None realized_pnl must surface in "
            f"data_quality_flags['positions_missing_realized_pnl'], got {flags}"
        )
        # And realized_pnl_per_trade must NOT phantom-coerce the None to 0.0.
        rpt = result["realized_pnl_per_trade"]
        assert len(rpt) == 2
        # Find the ETHUSDT row (the missing one) — its realized_pnl must
        # be None, not 0.0 (which would be a phantom breakeven).
        # Note: realized_pnl_per_trade rows only contain `side` and
        # `realized_pnl`. The order matches `closed` (the BTC winner first,
        # ETH missing-pnl second).
        assert rpt[0]["realized_pnl"] == 10.0
        assert rpt[1]["realized_pnl"] is None, (
            f"missing-PnL position should emit None, not phantom 0.0; got "
            f"{rpt[1]['realized_pnl']}"
        )


# ---------------------------------------------------------------------------
# Audit-2026-05-07 round-2 / Block A — P1995
# ---------------------------------------------------------------------------
# _compute_turnover_series sparse-day fix:
#   1) First observed date must NOT emit a phantom turnover spike (pre-fix
#      it treated the opening position as a same-day rotation against
#      prev_positions={}).
#   2) When sorted dates skip more than one day (sparse calendar), the
#      post-gap row divides a multi-day position delta by a single-day NAV,
#      inflating turnover. The new `_with_flags` helper surfaces those
#      dates via `data_quality_flags['turnover_gap_dates']`.


class TestComputeTurnoverSeries:
    """P1995: first-day exclusion + sparse-gap flagging."""

    def test_first_day_phantom_excluded_when_opening_position(self) -> None:
        """Day 0 has a non-zero opening position; day 1 unchanged. Pre-fix
        day 0 emitted turnover = (position * price) / nav (phantom spike,
        because prev_positions={} treated the entire opening as a same-day
        rotation). Post-fix: day 0 is either absent OR turnover=0.0."""
        positions_by_date = {
            "2025-01-01": {"BTC": 10.0},
            "2025-01-02": {"BTC": 10.0},
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 1000.0},
            "2025-01-02": {"BTC": 1000.0},
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": 10000.0,
        }
        series = _compute_turnover_series(
            positions_by_date, prices_by_date, nav_by_date
        )
        days = {p["date"]: p["turnover"] for p in series}
        # Spec: first observed date EITHER absent OR turnover==0.0.
        first = days.get("2025-01-01")
        assert first is None or abs(first - 0.0) < 1e-9, (
            f"first-day phantom: expected absent or 0.0, got {first}. "
            f"Pre-fix this was 1.0 (10*1000/10000) — the entire opening "
            f"position treated as a same-day rotation against prev={{}}."
        )
        # Day 2 should still be 0 (no change between day 1 and day 2).
        assert "2025-01-02" in days
        assert abs(days["2025-01-02"] - 0.0) < 1e-9

    def test_sparse_calendar_gap_dates_surfaced_in_flags(self) -> None:
        """A 7-day skip from Mon 2025-01-06 to Mon 2025-01-13 with a
        position change in between must surface the post-gap date in
        `data_quality_flags['turnover_gap_dates']`. Pre-fix the 7-day
        delta was divided by single-day NAV with no warning."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-06": {"BTC": 1.0},  # Monday
            "2025-01-13": {"BTC": 2.0},  # following Monday — 7-day skip
        }
        prices_by_date = {
            "2025-01-06": {"BTC": 100.0},
            "2025-01-13": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-06": 10000.0,
            "2025-01-13": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        # The 7-day skip post-gap date must surface in flags.
        gap_dates = flags.get("turnover_gap_dates") or []
        assert "2025-01-13" in gap_dates, (
            f"expected 2025-01-13 (post-gap row) in turnover_gap_dates; "
            f"got flags={flags}"
        )
        # And the plain helper still returns a bare list (no flags) so
        # existing callers don't have to change.
        plain_series = _compute_turnover_series(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert isinstance(plain_series, list)
        assert all(isinstance(p, dict) for p in plain_series)


# ---------------------------------------------------------------------------
# Specialist review follow-ups (testing-specialist findings, round-2 / Block A)
# ---------------------------------------------------------------------------
# Pins the contracts the specialist flagged as inadequately covered:
#   - win_rate when decided == 0 (all breakevens, or all missing-PnL)
#   - avg_losing_trade dollar-vs-ratio at orders-of-magnitude divergence
#   - data_quality_flags key ABSENCE when counts are zero
#   - realized_pnl_per_trade `side` field preserved for missing-PnL rows
#   - turnover gap-detection boundary: consecutive vs exactly-2-day delta
#   - turnover single-day input: no spurious flags
#   - turnover unparseable date keys: math survives, no false-positive gap
#   - _compute_turnover_series wrapper === compute_turnover_series_with_flags[0]


class TestDecidedDenominatorEdgeCases:
    """Pin the `decided = winners + losers; win_rate = ... if decided > 0 else 0.0`
    guard against ZeroDivisionError when ALL closed positions fall outside the
    winner/loser buckets (all breakevens, or all missing realized_pnl)."""

    @pytest.mark.asyncio
    async def test_all_breakevens_win_rate_zero_no_divzero(self) -> None:
        """All closed positions are breakevens (realized_pnl=0.0). winners and
        losers are both empty → decided=0 → win_rate must be 0.0 and the
        breakeven counter must reflect every closed position."""
        crafted_positions = [
            {
                "strategy_id": "strat-1", "symbol": "BTCUSDT",
                "side": "long", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": 100.0,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": 0.0, "fee_total": 0.0, "roi": 0.0,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
            {
                "strategy_id": "strat-1", "symbol": "ETHUSDT",
                "side": "long", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": 100.0,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": 0.0, "fee_total": 0.0, "roi": 0.0,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
        ]
        fills = [
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)
        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ), patch(
            "services.position_reconstruction._match_positions_fifo",
            return_value=crafted_positions,
        ):
            result = await reconstruct_positions("strat-1", mock_supabase)

        assert result["winners_count"] == 0
        assert result["losers_count"] == 0
        # If the `else 0.0` guard regresses, this becomes ZeroDivisionError.
        assert result["win_rate"] == 0.0
        assert result["avg_winning_trade"] == 0.0
        assert result["avg_losing_trade"] == 0.0
        flags = result.get("data_quality_flags") or {}
        assert flags.get("breakeven_positions") == 2

    @pytest.mark.asyncio
    async def test_all_missing_pnl_win_rate_zero_no_divzero(self) -> None:
        """All closed positions have realized_pnl=None (data-integrity hole).
        winners and losers both empty → decided=0 → win_rate must be 0.0;
        positions_missing_realized_pnl must reflect every closed row."""
        crafted_positions = [
            {
                "strategy_id": "strat-1", "symbol": "BTCUSDT",
                "side": "long", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": None,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": None, "fee_total": 0.0, "roi": None,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
            {
                "strategy_id": "strat-1", "symbol": "ETHUSDT",
                "side": "long", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": None,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": None, "fee_total": 0.0, "roi": None,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
        ]
        fills = [
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)
        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ), patch(
            "services.position_reconstruction._match_positions_fifo",
            return_value=crafted_positions,
        ):
            result = await reconstruct_positions("strat-1", mock_supabase)

        assert result["winners_count"] == 0
        assert result["losers_count"] == 0
        assert result["win_rate"] == 0.0
        flags = result.get("data_quality_flags") or {}
        assert flags.get("positions_missing_realized_pnl") == 2
        # Breakeven key must be absent (zero breakevens this run).
        assert "breakeven_positions" not in flags


class TestAvgLosingTradeDollarSum:
    """Specialist gap: existing avg_losing_trade test uses a single loser
    where dollar-mean and ROI-mean coincidentally have the same sign/order.
    Two losers with divergent magnitudes pin the dollar-bucket contract."""

    @pytest.mark.asyncio
    async def test_avg_losing_trade_is_dollar_sum_not_roi_ratio(self) -> None:
        """Two losers: realized_pnl=-500 (roi=-0.5) and -200 (roi=-0.2).
        Dollar mean = -350.0; ROI mean = -0.35. Orders of magnitude apart —
        the assertion catches a regression that re-introduces ROI averaging."""
        # First trade: buy 1@1000, sell 1@500 → realized_pnl=-500, roi=-0.5
        # Second trade: buy 1@1000, sell 1@800 → realized_pnl=-200, roi=-0.2
        fills = [
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 1000.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "sell",
                "price": 500.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-02T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 1000.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-03T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "sell",
                "price": 800.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-04T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)
        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ):
            result = await reconstruct_positions("strat-1", mock_supabase)

        assert result["winners_count"] == 0
        assert result["losers_count"] == 2
        # Dollar mean: (-500 + -200) / 2 = -350.0. NOT a ratio mean (-0.35).
        assert abs(result["avg_losing_trade"] - (-350.0)) < 1e-4, (
            f"expected dollar mean -350.0, got {result['avg_losing_trade']} "
            f"(if ~-0.35, you're still averaging ROI ratios)"
        )


class TestDataQualityFlagKeyAbsence:
    """Specialist gap: assert flag keys are ABSENT (not present-with-zero)
    when their counters are zero. Downstream consumers branch on
    `'breakeven_positions' in flags` — a regression that drops the `if breakevens:`
    guard would silently change consumer behavior."""

    @pytest.mark.asyncio
    async def test_no_breakevens_no_missing_keys_absent(self) -> None:
        """A clean run (two winners, zero breakevens, zero missing) must
        NOT emit `breakeven_positions` or `positions_missing_realized_pnl`."""
        fills = [
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "sell",
                "price": 600.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-02T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-03T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "sell",
                "price": 300.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-04T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)
        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ):
            result = await reconstruct_positions("strat-1", mock_supabase)

        flags = result.get("data_quality_flags") or {}
        assert "breakeven_positions" not in flags, (
            f"breakeven_positions key must be absent when count is zero; got {flags}"
        )
        assert "positions_missing_realized_pnl" not in flags, (
            f"positions_missing_realized_pnl key must be absent when count is "
            f"zero; got {flags}"
        )


class TestRealizedPnlPerTradeSidePreserved:
    """Specialist gap: realized_pnl_per_trade rows are `{side, realized_pnl}`.
    The missing-PnL test asserts realized_pnl is None but does not assert
    `side` is preserved — a regression dropping `side` from the comprehension
    would silently break downstream consumers that key off long/short."""

    @pytest.mark.asyncio
    async def test_per_trade_row_preserves_side_for_missing_pnl(self) -> None:
        """Two closed positions: one long (winner), one short (missing PnL).
        Both rows must carry their original `side` regardless of realized_pnl."""
        crafted_positions = [
            {
                "strategy_id": "strat-1", "symbol": "BTCUSDT",
                "side": "long", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": 110.0,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": 10.0, "fee_total": 0.0, "roi": 0.1,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
            {
                "strategy_id": "strat-1", "symbol": "ETHUSDT",
                "side": "short", "status": "closed",
                "entry_price_avg": 100.0, "exit_price_avg": None,
                "size_base": 1.0, "size_peak": 1.0,
                "realized_pnl": None, "fee_total": 0.0, "roi": None,
                "duration_days": 1.0, "duration_seconds": 86400,
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
                "fill_count": 2, "funding_pnl": 0,
            },
        ]
        fills = [
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)
        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ), patch(
            "services.position_reconstruction._match_positions_fifo",
            return_value=crafted_positions,
        ):
            result = await reconstruct_positions("strat-1", mock_supabase)

        rpt = result["realized_pnl_per_trade"]
        assert len(rpt) == 2
        # Side must be preserved on every row regardless of realized_pnl value.
        sides = {row["side"] for row in rpt}
        assert sides == {"long", "short"}, (
            f"per-trade rows must preserve side for every closed position; got {rpt}"
        )
        # And the dict shape must be exactly {side, realized_pnl} — no extras.
        for row in rpt:
            assert set(row.keys()) == {"side", "realized_pnl"}, (
                f"per-trade row shape drifted: {set(row.keys())}"
            )


class TestTurnoverGapDetectionBoundary:
    """Specialist gap: the gap-detection check is `(current - prev).days > 1`.
    The existing 7-day skip test only exercises the >1 branch. Pin the
    boundary with (a) consecutive days (must NOT flag) and (b) exactly-2-day
    delta (smallest possible gap — MUST flag). Catches regressions that flip
    `> 1` to `>= 1` (false positives) or `> 2` (misses smallest gap)."""

    def test_consecutive_days_no_gap_flag(self) -> None:
        """2025-01-06 → 2025-01-07. Adjacent days — delta is exactly 1 day,
        not a gap. flags['turnover_gap_dates'] must be absent."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-06": {"BTC": 1.0},
            "2025-01-07": {"BTC": 2.0},
        }
        prices_by_date = {
            "2025-01-06": {"BTC": 100.0},
            "2025-01-07": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-06": 10000.0,
            "2025-01-07": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert len(series) == 2
        assert "turnover_gap_dates" not in flags, (
            f"consecutive days must NOT trigger gap flag; got {flags}"
        )

    def test_two_day_gap_flagged(self) -> None:
        """2025-01-06 → 2025-01-08. Smallest possible gap (skip exactly one
        day). The post-gap date must surface in flags['turnover_gap_dates']."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-06": {"BTC": 1.0},
            "2025-01-08": {"BTC": 2.0},
        }
        prices_by_date = {
            "2025-01-06": {"BTC": 100.0},
            "2025-01-08": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-06": 10000.0,
            "2025-01-08": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert "2025-01-08" in (flags.get("turnover_gap_dates") or []), (
            f"smallest 2-day gap must flag the post-gap date; got {flags}"
        )


class TestTurnoverMissingPriceFlag:
    """Audit-2026-05-07 M-0711: a symbol with a non-zero position delta but
    NO price in `prices_by_date` was silently treated as $0 turnover —
    under-stating the day, indistinguishable from a genuinely quiet day.

    WHY it matters: thinly-traded instruments and upstream price-feed gaps
    are normal. Without a flag, an allocator reading the turnover series
    cannot tell a real low-turnover day from a price gap that truncated the
    number. The fix records affected dates in
    `flags['turnover_missing_price_dates']` (Rule 12: fail loud), mirroring
    the existing nav-missing / gap / dropped flag-list convention."""

    def test_missing_price_for_moved_symbol_is_flagged(self) -> None:
        """ETH moves on 2025-01-02 but has no price that day. Its turnover
        contribution is silently zeroed; the date MUST surface in
        flags['turnover_missing_price_dates']. Fails pre-fix (flag absent)."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 0.0, "ETH": 0.0},
            "2025-01-02": {"BTC": 1.0, "ETH": 5.0},  # both moved
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0, "ETH": 50.0},
            "2025-01-02": {"BTC": 100.0},  # ETH price MISSING
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        missing = flags.get("turnover_missing_price_dates") or []
        assert "2025-01-02" in missing, (
            f"date with a moved-but-unpriced symbol must be flagged; got {flags}"
        )
        # The turnover row is still emitted (math runs on the priced symbols
        # only): BTC Δ=1 × 100 = 100 / nav 10000 = 0.01. ETH silently $0.
        days = {p["date"]: p["turnover"] for p in series}
        assert days["2025-01-02"] == pytest.approx(0.01, abs=1e-9)

    def test_missing_price_for_flat_symbol_not_flagged(self) -> None:
        """A symbol whose delta is 0 needs no price — a missing price there
        changes nothing, so it must NOT raise a false-positive flag (Rule 12
        means fail loud on REAL gaps, not noise on benign ones)."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 1.0, "ETH": 5.0},
            "2025-01-02": {"BTC": 2.0, "ETH": 5.0},  # ETH unchanged (Δ=0)
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0, "ETH": 50.0},
            "2025-01-02": {"BTC": 100.0},  # ETH price missing but ETH didn't move
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert "turnover_missing_price_dates" not in flags, (
            f"a flat (Δ=0) symbol's missing price must not flag the date; "
            f"got {flags}"
        )


class TestTurnoverEdgeCasesWithFlags:
    """Specialist gaps: single-day input (no second iteration), unparseable
    date keys (defensive fallback), and the backwards-compat wrapper
    contract (must return == first element of _with_flags)."""

    def test_single_day_input_returns_zero_turnover_and_empty_flags(self) -> None:
        """One-date input: only the first-iteration branch runs (emits
        turnover=0). flags must be an empty dict — no spurious keys."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {"2025-01-01": {"BTC": 1.0}}
        prices_by_date = {"2025-01-01": {"BTC": 100.0}}
        nav_by_date = {"2025-01-01": 10000.0}
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert series == [{"date": "2025-01-01", "turnover": 0.0}]
        assert flags == {}, f"single-day input must emit empty flags; got {flags}"

    def test_unparseable_date_keys_no_gap_flag_no_crash(self) -> None:
        """Non-ISO date strings hit the `except (ValueError, TypeError)`
        fallback. Math path still runs (no crash), gap detection is
        suppressed (no false-positive flag for unparseable keys)."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "not-a-date-a": {"BTC": 1.0},
            "not-a-date-b": {"BTC": 2.0},
        }
        prices_by_date = {
            "not-a-date-a": {"BTC": 100.0},
            "not-a-date-b": {"BTC": 100.0},
        }
        nav_by_date = {
            "not-a-date-a": 10000.0,
            "not-a-date-b": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        # Math survived — two rows, second has nonzero turnover.
        assert len(series) == 2
        assert "turnover_gap_dates" not in flags, (
            f"unparseable dates must not produce false gap flags; got {flags}"
        )

    def test_wrapper_equals_first_element_of_with_flags(self) -> None:
        """The backwards-compat wrapper must return exactly the series
        portion of the _with_flags tuple — no transformation, no flags leak."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-06": {"BTC": 1.0},
            "2025-01-13": {"BTC": 2.0},  # 7-day gap so flags would be populated
        }
        prices_by_date = {
            "2025-01-06": {"BTC": 100.0},
            "2025-01-13": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-06": 10000.0,
            "2025-01-13": 10000.0,
        }
        series_full, _flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        series_wrapper = _compute_turnover_series(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert series_wrapper == series_full, (
            "_compute_turnover_series wrapper must return exactly the series "
            "portion of the _with_flags tuple"
        )



# ---------------------------------------------------------------------------
# Audit-2026-05-07 P1101 caller follow-up: per-worker asyncio.Lock keyed on
# strategy_id. Cluster-wide serialization is still the SQL-side
# pg_advisory_xact_lock + migration 119 UNIQUE constraint's responsibility;
# this lock prevents the same-worker race where two coroutines (e.g.
# watchdog reclaim + scheduled tick) both fire reconstruct_positions_atomic
# for the same strategy_id concurrently.
# ---------------------------------------------------------------------------

class TestReconstructIdempotency:
    """Caller-layer in-memory serialization via asyncio.Lock keyed on
    strategy_id. Two concurrent coroutines in the same worker process must
    NOT both fire reconstruct_positions_atomic for the same strategy."""

    @pytest.mark.asyncio
    async def test_concurrent_callers_serialize_via_asyncio_lock(self) -> None:
        """Two concurrent reconstruct_positions(X) calls must serialize so
        the second one runs only AFTER the first releases the lock.

        Load-bearing assertion: `max_in_flight == 1`. The `await asyncio.sleep`
        inside `slow_db_execute` is the yield point that would otherwise let
        both coroutines race through `_reconstruct_positions_inner`. Sanity
        check: delete `async with _lock_for(...)` in production code and this
        assertion must flip to `max_in_flight == 2`.
        """
        fills = [
            {
                "symbol": "BTCUSDT", "side": "buy",
                "price": 100.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-01T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
            {
                "symbol": "BTCUSDT", "side": "sell",
                "price": 110.0, "quantity": 1.0, "fee": 0.0,
                "timestamp": "2024-01-02T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            },
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        # The `await asyncio.sleep` is the yield point that lets the
        # second gather() coroutine race in. Without the production
        # lock, both callers reach the sleep and `in_flight` peaks at 2.
        in_flight = 0
        max_in_flight = 0

        async def slow_db_execute(fn):
            nonlocal in_flight, max_in_flight
            in_flight += 1
            max_in_flight = max(max_in_flight, in_flight)
            try:
                await asyncio.sleep(0.005)
                return await asyncio.to_thread(fn)
            finally:
                in_flight -= 1

        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=slow_db_execute,
        ):
            r1, r2 = await asyncio.gather(
                reconstruct_positions("strat-lock-1", mock_supabase),
                reconstruct_positions("strat-lock-1", mock_supabase),
            )

        assert r1 == r2

        atomic_rpc_calls = [
            c for c in mock_supabase.rpc_calls
            if c[0] == "reconstruct_positions_atomic"
        ]
        assert len(atomic_rpc_calls) == 2, (
            f"Expected 2 sequential atomic-rebuild RPC calls (one per caller, "
            f"serialized under the lock), got {len(atomic_rpc_calls)}."
        )

        # Load-bearing assertion: with the lock, the second caller waits
        # at `async with _lock_for(strategy_id)` and never enters until
        # the first releases. Without the lock, both race through the
        # `await asyncio.sleep` and max_in_flight reaches 2.
        assert max_in_flight == 1, (
            f"Expected at most 1 caller inside _reconstruct_positions_inner "
            f"at a time (serialized via asyncio.Lock on strategy_id), saw "
            f"max_in_flight={max_in_flight}. Caller-layer lock not serializing."
        )

    @pytest.mark.asyncio
    async def test_different_strategies_do_not_block_each_other(self) -> None:
        """The lock is keyed on strategy_id — different strategies must run
        concurrently. Load-bearing assertion: `max_in_inner == 2`.

        We patch `_reconstruct_positions_inner` with a tracking coroutine
        that yields via `await asyncio.sleep` while a counter records peak
        concurrent entries. Under per-strategy keying both callers reach
        the inner body at the same time → peak == 2. Under a single global
        lock (regression: replace `_lock_for(strategy_id)` with one
        module-level Lock) the second caller blocks at `async with` and
        peak stays at 1 — the assertion flips.
        """
        import services.position_reconstruction as pr_mod

        mock_a = _make_mock_supabase(fills=[])
        mock_b = _make_mock_supabase(fills=[])

        in_inner = 0
        max_in_inner = 0

        async def tracking_inner(strategy_id, supabase, *, exchange=None):
            nonlocal in_inner, max_in_inner
            in_inner += 1
            max_in_inner = max(max_in_inner, in_inner)
            try:
                # Yield long enough for the second gather() coroutine to
                # acquire ITS per-strategy lock and enter this hook. If
                # the production lock were global, the second caller
                # would still be parked at `async with _lock_for(...)`
                # and max_in_inner would stay at 1.
                await asyncio.sleep(0.02)
                return {"strategy_id": strategy_id}
            finally:
                in_inner -= 1

        with patch.object(pr_mod, "_reconstruct_positions_inner", tracking_inner):
            r_a, r_b = await asyncio.gather(
                reconstruct_positions("strat-A", mock_a),
                reconstruct_positions("strat-B", mock_b),
            )

        # Per-strategy parallelism invariant — the load-bearing assertion.
        assert max_in_inner == 2, (
            f"Expected both strategies inside the inner critical section "
            f"concurrently (per-strategy lock keying), saw max_in_inner="
            f"{max_in_inner}. The lock is serializing across strategies — "
            f"likely a regression where `_lock_for` returns a shared object."
        )
        # Both keys present and distinct in the registry — corroborates
        # the keying claim above.
        assert "strat-A" in pr_mod._RECONSTRUCT_LOCKS
        assert "strat-B" in pr_mod._RECONSTRUCT_LOCKS
        assert (
            pr_mod._RECONSTRUCT_LOCKS["strat-A"]
            is not pr_mod._RECONSTRUCT_LOCKS["strat-B"]
        )
        # Both calls returned their own payload (sanity — patch wired up).
        assert r_a == {"strategy_id": "strat-A"}
        assert r_b == {"strategy_id": "strat-B"}

    @pytest.mark.asyncio
    async def test_lock_releases_when_inner_raises(self) -> None:
        """`async with _lock_for(...)` must release the lock on exception so
        a subsequent caller for the same strategy_id is NOT permanently
        deadlocked. Regression for a future refactor that swaps to manual
        `acquire()`/`release()` without try/finally — that change would
        silently leak the lock and every following reconstruct for the
        same strategy would hang forever.
        """
        import services.position_reconstruction as pr_mod

        mock = _make_mock_supabase(fills=[])
        boom = RuntimeError("inner exploded")

        async def raising_inner(strategy_id, supabase, *, exchange=None):
            raise boom

        with patch.object(pr_mod, "_reconstruct_positions_inner", raising_inner):
            with pytest.raises(RuntimeError, match="inner exploded"):
                await reconstruct_positions("strat-boom", mock)

        # The lock must be released — if it leaked, a follow-up call
        # would hang at `async with`. We bound the second attempt with
        # asyncio.wait_for so a lock leak surfaces as a TimeoutError
        # rather than hanging the test runner.
        lock = pr_mod._RECONSTRUCT_LOCKS["strat-boom"]
        assert not lock.locked(), (
            "Lock not released after exception — future reconstructs for "
            "this strategy_id will deadlock."
        )

        # Second caller must acquire and proceed (it will also raise — we
        # only care that it gets PAST `async with`).
        with patch.object(pr_mod, "_reconstruct_positions_inner", raising_inner):
            with pytest.raises(RuntimeError, match="inner exploded"):
                await asyncio.wait_for(
                    reconstruct_positions("strat-boom", mock),
                    timeout=1.0,
                )

    @pytest.mark.asyncio
    async def test_lock_releases_on_cancel(self) -> None:
        """`async with _lock_for(...)` must release on `CancelledError`. If a
        caller is cancelled while inside the critical section (e.g. the
        watchdog task is cancelled mid-reconstruct), the next caller must
        be able to acquire — otherwise every reconstruct for that
        strategy is permanently stuck.
        """
        import services.position_reconstruction as pr_mod

        mock = _make_mock_supabase(fills=[])

        async def hanging_inner(strategy_id, supabase, *, exchange=None):
            await asyncio.sleep(10)  # never returns on its own
            return {}

        with patch.object(pr_mod, "_reconstruct_positions_inner", hanging_inner):
            task = asyncio.create_task(
                reconstruct_positions("strat-cancel", mock)
            )
            # Let the task acquire the lock and enter the inner sleep.
            await asyncio.sleep(0.01)
            assert pr_mod._RECONSTRUCT_LOCKS["strat-cancel"].locked()
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task

        # Post-cancellation: lock must be released.
        assert not pr_mod._RECONSTRUCT_LOCKS["strat-cancel"].locked(), (
            "Lock not released after CancelledError — future reconstructs "
            "for this strategy_id will deadlock."
        )


# ---------------------------------------------------------------------------
# M-0709 — idempotency at the RPC-payload level + producer order-insensitivity
# ---------------------------------------------------------------------------


class TestReconstructPayloadIdempotency:
    """M-0709: the existing ``test_delete_and_reinsert_idempotent`` asserts
    only ``result1 == result2`` (a dict equality on the RETURNED payload). It
    does NOT assert that the atomic-rebuild RPC was called with an IDENTICAL
    ``p_positions`` payload on both runs, nor that the producer is
    order-INSENSITIVE to the input fill ordering. The diff that added
    ``realized_pnl_per_trade`` (a LIST of dicts) makes the equality fragile:
    a non-deterministic list order holds the assertion only while both runs
    share the same non-determinism.
    """

    @staticmethod
    def _f(symbol, side, price, qty, ts):
        return {
            "symbol": symbol, "side": side, "price": price, "quantity": qty,
            "fee": 0.0, "timestamp": ts, "raw_data": {}, "is_fill": True,
        }

    @pytest.mark.asyncio
    async def test_same_input_yields_identical_rpc_payload(self) -> None:
        """Stronger than ``result1 == result2``: the atomic-rebuild RPC must
        be invoked with the SAME ``p_positions`` payload on run 1 and run 2
        for identical inputs. Pins that the persisted payload — not just the
        returned aggregate dict — is deterministic across runs.
        """
        fills = [
            self._f("BTCUSDT", "buy", 100.0, 1.0, "2024-01-01T00:00:00+00:00"),
            self._f("BTCUSDT", "sell", 110.0, 1.0, "2024-01-05T00:00:00+00:00"),
            self._f("ETHUSDT", "buy", 50.0, 1.0, "2024-01-02T00:00:00+00:00"),
            self._f("ETHUSDT", "sell", 45.0, 1.0, "2024-01-03T00:00:00+00:00"),
        ]

        with patch(
            "services.position_reconstruction.db_execute", side_effect=_run_sync
        ):
            mock1 = _make_mock_supabase(fills=list(fills))
            await reconstruct_positions("strat-pay-1", mock1)
            mock2 = _make_mock_supabase(fills=list(fills))
            await reconstruct_positions("strat-pay-1", mock2)

        def _atomic_payload(mock):
            calls = [
                c for c in mock.rpc_calls
                if c[0] == "reconstruct_positions_atomic"
            ]
            assert calls, "atomic-rebuild RPC was not called"
            return calls[0][1]["p_positions"]

        assert _atomic_payload(mock1) == _atomic_payload(mock2), (
            "identical inputs must produce an identical p_positions RPC "
            "payload across runs, not merely an equal returned aggregate."
        )

    @pytest.mark.asyncio
    async def test_realized_pnl_per_trade_is_input_order_insensitive(self) -> None:
        """Two runs over the SAME fills in DIFFERENT input order must yield
        the SAME realized_pnl_per_trade list. Two symbols close on different
        dates; closed-position iteration order should be deterministic
        (e.g. by closed_at), independent of which symbol's fills the caller
        happened to pass first.
        """
        base = [
            self._f("BTCUSDT", "buy", 100.0, 1.0, "2024-01-01T00:00:00+00:00"),
            self._f("BTCUSDT", "sell", 110.0, 1.0, "2024-01-05T00:00:00+00:00"),
            self._f("ETHUSDT", "buy", 50.0, 1.0, "2024-01-02T00:00:00+00:00"),
            self._f("ETHUSDT", "sell", 45.0, 1.0, "2024-01-03T00:00:00+00:00"),
        ]
        # Reordered: the ETH round-trip is presented BEFORE the BTC one.
        shuffled = [base[2], base[3], base[0], base[1]]

        with patch(
            "services.position_reconstruction.db_execute", side_effect=_run_sync
        ):
            mock_a = _make_mock_supabase(fills=base)
            result_a = await reconstruct_positions("strat-ord-1", mock_a)
            mock_b = _make_mock_supabase(fills=shuffled)
            result_b = await reconstruct_positions("strat-ord-1", mock_b)

        assert (
            result_a["realized_pnl_per_trade"]
            == result_b["realized_pnl_per_trade"]
        ), (
            "realized_pnl_per_trade must be deterministic w.r.t. input fill "
            "order; got "
            f"{result_a['realized_pnl_per_trade']} vs "
            f"{result_b['realized_pnl_per_trade']}"
        )


# ---------------------------------------------------------------------------
# Audit H-0812: the zero-entry drop COUNTER must thread through
# reconstruct_positions and be MERGED (summed across symbols) into the
# strategy-level data_quality_flags.
# ---------------------------------------------------------------------------
class TestZeroEntryDropFlagMergedAcrossSymbols:
    """H-0812 integration coverage gap (pr-test HIGH).

    `test_zero_entry_price_position_sets_data_quality_flag` only proves
    the COUNTER is set when `_match_positions_fifo` is called directly
    (and asserts ``== 1``). It exercises neither (a) the
    `dropped_flags=fifo_dropped_flags` thread-through from
    `_reconstruct_positions_inner` into the per-symbol FIFO call, nor (b)
    the merge loop that SUMS that counter across every symbol bucket into
    the strategy-level ``out["data_quality_flags"]`` (position_reconstruction.py
    ~lines 255-261, 287-295). If that merge loop were deleted — or the
    summing ``+ v`` replaced with a bare assignment — no existing test
    would fail.

    This drives the full `reconstruct_positions` path (mirroring the
    harness of ``test_realized_pnl_per_trade_is_input_order_insensitive``:
    `_make_mock_supabase` + db_execute patched to `_run_sync`, reading the
    returned dict) with a corrupt zero-entry position on TWO different
    symbols plus a clean trade, and asserts the strategy-level result
    surfaces ``zero_entry_price_dropped == 2`` (summed, not last-wins) AND
    the clean trade survives.
    """

    @pytest.mark.asyncio
    async def test_zero_entry_drops_summed_across_two_symbols(self) -> None:
        # Corrupt zero-entry position on BTCUSDT (buy@0 closed by sell@100),
        # corrupt zero-entry position on ETHUSDT (buy@0 closed by sell@50),
        # plus ONE clean, well-formed BTCUSDT round-trip that must survive.
        fills = [
            # --- BTCUSDT: corrupt zero-entry (must be dropped + counted) ---
            _make_fill(symbol="BTCUSDT", side="buy", price=0.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(symbol="BTCUSDT", side="sell", price=100.0, quantity=1.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
            # --- BTCUSDT: a real, well-formed trade that must survive ---
            _make_fill(symbol="BTCUSDT", side="buy", price=100.0, quantity=1.0,
                       timestamp="2024-01-03T00:00:00+00:00"),
            _make_fill(symbol="BTCUSDT", side="sell", price=110.0, quantity=1.0,
                       timestamp="2024-01-04T00:00:00+00:00"),
            # --- ETHUSDT: corrupt zero-entry (must be dropped + counted) ---
            _make_fill(symbol="ETHUSDT", side="buy", price=0.0, quantity=1.0,
                       timestamp="2024-01-01T00:00:00+00:00"),
            _make_fill(symbol="ETHUSDT", side="sell", price=50.0, quantity=1.0,
                       timestamp="2024-01-02T00:00:00+00:00"),
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        with patch(
            "services.position_reconstruction.db_execute", side_effect=_run_sync
        ):
            result = await reconstruct_positions("strat-zed-1", mock_supabase)

        # The per-symbol drop counters (1 for BTC, 1 for ETH) must be
        # MERGED by SUMMING into the strategy-level flag — not overwritten
        # last-wins. Deleting the merge loop (or replacing `+ v` with `= v`)
        # makes this assertion fail.
        flags = result.get("data_quality_flags") or {}
        assert flags.get("zero_entry_price_dropped") == 2, (
            "zero-entry drops on two symbols must SUM to 2 at the "
            f"strategy level; got flags={flags!r} (merge loop deleted or "
            "summing replaced by assignment?)"
        )

        # The clean BTCUSDT round-trip must survive the reconstruction:
        # exactly one closed position persisted via the atomic rebuild RPC,
        # and the returned aggregate reflects it.
        assert result["total_positions"] == 1
        assert result["closed_positions"] == 1
        atomic = [
            c for c in mock_supabase.rpc_calls
            if c[0] == "reconstruct_positions_atomic"
        ]
        assert atomic, "atomic-rebuild RPC was not called"
        rows = atomic[0][1]["p_positions"]
        assert len(rows) == 1, (
            f"only the clean trade should persist, got {len(rows)} rows"
        )
        survivor = rows[0]
        assert survivor["symbol"] == "BTCUSDT"
        assert survivor["status"] == "closed"
        assert survivor["entry_price_avg"] == 100.0
        assert survivor["exit_price_avg"] == 110.0


# ---------------------------------------------------------------------------
# Audit-2026-05-07 H-0745: duration parse failure surfaces via
# data_quality_flags rather than silently dropping duration_days.
# ---------------------------------------------------------------------------
class TestDurationParseFailureSurfaced:
    """A closed position whose timestamps fail ISO parsing must surface
    `duration_parse_errors` in the position's data_quality_flags. Before
    the fix the except clause was `pass` — duration_days/duration_seconds
    became silently None, indistinguishable from an open position when
    rendered on the allocator dashboard."""

    def test_unparseable_close_time_flags_position(self) -> None:
        fills = [
            _make_fill(
                side="buy", price=100.0, quantity=1.0,
                timestamp="2024-01-01T00:00:00+00:00",
            ),
            _make_fill(
                side="sell", price=110.0, quantity=1.0,
                timestamp="not-a-valid-iso-timestamp",
            ),
        ]
        positions = _match_positions_fifo("BTCUSDT", fills, "strat-parse-fail")

        assert len(positions) == 1
        pos = positions[0]
        # The position still closes (FIFO matching is independent of
        # duration math) but duration values are None because the parse
        # failed — and the quality flag must surface that fact.
        assert pos["status"] == "closed"
        assert pos["duration_days"] is None
        assert pos["duration_seconds"] is None
        flags = pos.get("data_quality_flags") or {}
        assert flags.get("duration_parse_errors") == 1, (
            "duration_parse_errors counter must be set when ISO parsing "
            "fails; otherwise the silent-None duration is indistinguishable "
            "from a still-open position downstream."
        )


# ---------------------------------------------------------------------------
# Audit-2026-05-07 H-0744: _compute_turnover_series differentiates
# NAV-missing (data not ingested) from NAV<=0 (margin call) from
# genuine quiet day, preserving prev_positions across NAV gaps.
# ---------------------------------------------------------------------------
class TestTurnoverNavGapsDifferentiated:
    """Three previously-indistinguishable cases must now be visibly
    distinct in the output:
      1) NAV row absent for a date → turnover=None + nav_missing flag
      2) NAV row present but <= 0 → turnover=0.0 + nav_invalid flag
      3) NAV row valid → turnover computed as before

    Also: across both gap kinds, `prev_positions` is preserved so the
    delta on the next valid day is measured against the LAST valid
    snapshot, not the snapshot inside the gap (the pre-fix behavior
    silently zeroed the next-day delta as a side effect of advancing
    prev_positions through the gap).
    """

    def test_missing_nav_date_emits_none_turnover_and_flag(self) -> None:
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 0.0},
            "2025-01-02": {"BTC": 1.0},  # NAV row absent for this date
            "2025-01-03": {"BTC": 1.0},
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0},
            "2025-01-02": {"BTC": 100.0},
            "2025-01-03": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            # 2025-01-02 deliberately missing
            "2025-01-03": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        days = {p["date"]: p["turnover"] for p in series}
        # NAV-missing day → None (not 0.0). Distinguishes the case
        # from a true quiet day or a NAV-invalid day.
        assert days["2025-01-02"] is None
        assert flags.get("turnover_nav_missing_dates") == ["2025-01-02"]

    def test_invalid_nav_date_emits_zero_and_separate_flag(self) -> None:
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 0.0},
            "2025-01-02": {"BTC": 1.0},
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0},
            "2025-01-02": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": 0.0,  # present-but-invalid
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        days = {p["date"]: p["turnover"] for p in series}
        # T-12-04-02 short-circuit preserved (turnover=0.0) but now
        # discriminable from a missing NAV row via the separate flag.
        assert days["2025-01-02"] == 0.0
        assert flags.get("turnover_nav_invalid_dates") == ["2025-01-02"]
        # AND nav_missing_dates must NOT trigger for present-but-invalid.
        assert "turnover_nav_missing_dates" not in flags

    def test_prev_positions_preserved_across_nav_gap(self) -> None:
        """The next valid date after a NAV gap must measure delta
        against the LAST valid snapshot — not against the snapshot
        inside the gap. Pre-fix, prev_positions was silently
        advanced through the nav<=0 branch, zeroing the recovery
        day's true turnover."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 1.0},   # baseline
            "2025-01-02": {"BTC": 5.0},   # NAV invalid (margin call)
            "2025-01-03": {"BTC": 5.0},   # recovery — no NEW rebalance
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0},
            "2025-01-02": {"BTC": 100.0},
            "2025-01-03": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": 0.0,   # invalid
            "2025-01-03": 10000.0,
        }
        series, _flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        days = {p["date"]: p["turnover"] for p in series}
        # Day 3 delta is measured vs Day 1 (last valid snapshot), so
        # the change from 1.0 → 5.0 BTC is captured: |4 * 100| / 10000.
        # Pre-fix, prev_positions advanced to Day 2's {BTC: 5.0} and
        # Day 3 turnover was silently 0.0.
        assert days["2025-01-03"] == pytest.approx(0.04, abs=1e-9)


# ---------------------------------------------------------------------------
# Audit-2026-05-07 H-0736: cardinality caps on unbounded JSONB payloads
# (realized_pnl_per_trade, exposure_series). Truncation surfaces a flag
# so the dashboard can warn the allocator the derived KPIs are partial.
# ---------------------------------------------------------------------------
class TestUnboundedJsonbCaps:
    """A fill-flood or snapshot-flood on a single strategy must NOT
    inflate strategy_analytics JSONB without bound. The cap keeps the
    PostgREST response sizes deterministic and flips a flag so the
    dashboard can warn allocators the per-trade / per-date series is
    truncated."""

    @pytest.mark.asyncio
    async def test_realized_pnl_per_trade_capped_with_flag(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """When N closed positions > cap, only the first `cap` records
        are persisted to realized_pnl_per_trade and the data_quality
        flag set surfaces truncation."""
        import services.position_reconstruction as pr_mod

        # Use a small cap so the test stays fast (3 closed positions,
        # cap=2 → truncated to first 2).
        monkeypatch.setattr(pr_mod, "_REALIZED_PNL_PER_TRADE_CAP", 2)

        # 3 closed long positions (buy → sell → buy → sell → buy → sell)
        fills = []
        for i in range(3):
            fills.append({
                "symbol": "BTCUSDT", "exchange": "binance", "side": "buy",
                "price": 100.0 + i, "quantity": 1.0, "fee": 0.0,
                "timestamp": f"2024-01-0{i*2+1}T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            })
            fills.append({
                "symbol": "BTCUSDT", "exchange": "binance", "side": "sell",
                "price": 110.0 + i, "quantity": 1.0, "fee": 0.0,
                "timestamp": f"2024-01-0{i*2+2}T00:00:00+00:00",
                "raw_data": {}, "is_fill": True,
            })

        mock_supabase = _make_mock_supabase(fills=fills)
        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ):
            out = await reconstruct_positions("strat-1", mock_supabase)

        # All 3 positions reach the aggregate KPIs — closed_positions etc.
        assert out["closed_positions"] == 3
        assert out["winners_count"] == 3
        # But realized_pnl_per_trade is truncated to the cap.
        assert len(out["realized_pnl_per_trade"]) == 2
        flags = out.get("data_quality_flags") or {}
        assert flags.get("realized_pnl_per_trade_truncated") is True
        assert flags.get("realized_pnl_per_trade_truncated_kept") == 2
        assert flags.get("realized_pnl_per_trade_truncated_total") == 3

    @pytest.mark.asyncio
    async def test_realized_pnl_per_trade_no_flag_below_cap(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Strategies below the cap MUST NOT carry the truncation flag
        — pinning the no-false-positive contract."""
        import services.position_reconstruction as pr_mod

        monkeypatch.setattr(pr_mod, "_REALIZED_PNL_PER_TRADE_CAP", 10_000)

        fills = [
            {"symbol": "BTCUSDT", "exchange": "binance", "side": "buy",
             "price": 100.0, "quantity": 1.0, "fee": 0.0,
             "timestamp": "2024-01-01T00:00:00+00:00",
             "raw_data": {}, "is_fill": True},
            {"symbol": "BTCUSDT", "exchange": "binance", "side": "sell",
             "price": 110.0, "quantity": 1.0, "fee": 0.0,
             "timestamp": "2024-01-02T00:00:00+00:00",
             "raw_data": {}, "is_fill": True},
        ]
        mock_supabase = _make_mock_supabase(fills=fills)
        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ):
            out = await reconstruct_positions("strat-1", mock_supabase)
        flags = out.get("data_quality_flags") or {}
        assert "realized_pnl_per_trade_truncated" not in flags

    @pytest.mark.asyncio
    async def test_exposure_series_capped_with_flag(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """exposure_series persisted to JSONB is capped at
        _EXPOSURE_SERIES_CAP; aggregates (mean/std/max) still see the
        full set so KPIs do NOT degrade — only the per-date list."""
        import services.position_reconstruction as pr_mod

        monkeypatch.setattr(pr_mod, "_EXPOSURE_SERIES_CAP", 2)

        # 3 distinct snapshot dates → exposure_series_records expected
        # to be 3 pre-cap, 2 post-cap.
        snaps = [
            {"snapshot_date": "2024-01-01", "side": "long", "size_usd": 500.0},
            {"snapshot_date": "2024-01-02", "side": "long", "size_usd": 600.0},
            {"snapshot_date": "2024-01-03", "side": "long", "size_usd": 700.0},
        ]
        mock = _make_exposure_snapshots_mock(snaps)
        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_run_sync,
        ):
            result = await compute_exposure_metrics("strat-1", mock)

        assert "mean_gross_exposure" in result
        # Aggregates over the FULL set, not the capped one.
        assert result["mean_gross_exposure"] == pytest.approx(600.0)
        # exposure_series truncated to 2.
        assert len(result["exposure_series"]) == 2
        flags = result.get("data_quality_flags") or {}
        assert flags.get("exposure_series_truncated") is True
        assert flags.get("exposure_series_truncated_kept") == 2
        assert flags.get("exposure_series_truncated_total") == 3


# ---------------------------------------------------------------------------
# Audit-2026-05-07 H-0741: _compute_turnover_series type-coerces inputs
# and surfaces dropped dates in flags['turnover_series_dropped_dates'].
# ---------------------------------------------------------------------------
class TestTurnoverSeriesTypeValidation:
    """Inputs from Supabase arrive as Decimal (numeric driver default)
    or occasionally None for unpopulated rows. Pre-fix the loop either
    (a) raised AttributeError on a None payload (propagating up and
    silently committing the partial series built so far), or (b)
    silently produced Decimal arithmetic results that round-tripped to
    JSONB via str() with no float-precision contract. Validate at the
    top of the loop and surface dropped dates."""

    def test_none_positions_for_date_dropped_with_flag(self) -> None:
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 1.0},
            "2025-01-02": None,  # type: ignore[dict-item]   # injected by caller bug
            "2025-01-03": {"BTC": 2.0},
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0},
            "2025-01-02": {"BTC": 100.0},
            "2025-01-03": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": 10000.0,
            "2025-01-03": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        days_in_series = {row["date"] for row in series}
        # The bad date is omitted from the series and surfaced via flags.
        assert "2025-01-02" not in days_in_series
        assert flags.get("turnover_series_dropped_dates") == ["2025-01-02"]
        # Day 3 still computes — prev_positions kept on Day 1 across
        # the dropped Day 2, so delta = (2.0 - 1.0) BTC = $100 / NAV.
        days = {row["date"]: row["turnover"] for row in series}
        assert days["2025-01-03"] == pytest.approx(0.01, abs=1e-9)

    def test_decimal_nav_coerced_to_float(self) -> None:
        """Supabase numeric values arrive as `Decimal`. Coercion to
        float must not raise; the math path must still produce a
        plain float turnover (not a Decimal that JSONB renders as
        str)."""
        from decimal import Decimal as _D

        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": _D("0")},
            "2025-01-02": {"BTC": _D("1")},
        }
        prices_by_date = {
            "2025-01-01": {"BTC": _D("100")},
            "2025-01-02": {"BTC": _D("100")},
        }
        nav_by_date = {
            "2025-01-01": _D("10000"),
            "2025-01-02": _D("10000"),
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        # No dates dropped: every value coerces to float cleanly.
        assert "turnover_series_dropped_dates" not in flags
        days = {row["date"]: row["turnover"] for row in series}
        assert isinstance(days["2025-01-02"], float)
        assert days["2025-01-02"] == pytest.approx(0.01, abs=1e-9)

    def test_unparseable_scalar_value_dropped(self) -> None:
        """A symbol value that can't be coerced to float (e.g. a stray
        string from a bad CSV import) drops the date rather than
        propagating up."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 1.0},
            "2025-01-02": {"BTC": "not-a-number"},  # type: ignore[dict-item]
            "2025-01-03": {"BTC": 2.0},
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0},
            "2025-01-02": {"BTC": 100.0},
            "2025-01-03": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": 10000.0,
            "2025-01-03": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert flags.get("turnover_series_dropped_dates") == ["2025-01-02"]

    def test_nan_value_rejected_not_silently_propagated(self) -> None:
        """Specialist-pass follow-up to H-0741: `float(Decimal('NaN'))`
        returns nan, propagating silently through arithmetic to a
        turnover=nan value in JSONB. The contract is to reject non-
        finite values and record the date in dropped_dates instead."""
        from decimal import Decimal as _D

        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 1.0},
            "2025-01-02": {"BTC": _D("NaN")},
            "2025-01-03": {"BTC": 2.0},
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0},
            "2025-01-02": {"BTC": 100.0},
            "2025-01-03": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": 10000.0,
            "2025-01-03": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        # The NaN date is recorded as dropped; downstream rows are
        # finite numerics, never nan.
        assert flags.get("turnover_series_dropped_dates") == ["2025-01-02"]
        for row in series:
            t = row["turnover"]
            if t is not None:
                # Reject NaN: NaN != NaN, so this catches a regression
                # if the float coercion path ever lets NaN through.
                assert t == t, f"turnover NaN leaked to JSONB row {row!r}"

    def test_flag_list_capped_against_grid_flood(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Red-team pass: an attacker-controlled grid with 10⁶ distinct
        dates could otherwise fill `turnover_nav_missing_dates` (and
        siblings) unboundedly into strategy_analytics.data_quality_flags.
        Cap each list at _FLAG_LIST_CAP and emit sibling counter keys
        (`*_truncated`, `*_truncated_kept`, `*_truncated_total`) — same
        convention used at the realized_pnl_per_trade and exposure_series
        cap sites, so the list[str] payload stays semantically pure."""
        import services.position_reconstruction as pr_mod
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        monkeypatch.setattr(pr_mod, "_FLAG_LIST_CAP", 3)

        # 5 dates, NAV present only on day 1 → 4 nav-missing dates
        # (days 2-5), capped to 3 with sibling counters reporting the
        # 4-total/3-kept partition.
        positions_by_date = {
            f"2025-01-{i:02d}": {"BTC": float(i)} for i in range(1, 6)
        }
        prices_by_date = {
            f"2025-01-{i:02d}": {"BTC": 100.0} for i in range(1, 6)
        }
        nav_by_date: dict[str, float] = {"2025-01-01": 10000.0}
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        nav_missing = flags.get("turnover_nav_missing_dates", [])
        assert len(nav_missing) == 3
        # No sentinel string pollutes the date list.
        for entry in nav_missing:
            assert not entry.startswith("__truncated__")
        # Sibling counters encode the partial-window state.
        assert flags.get("turnover_nav_missing_dates_truncated") is True
        assert flags.get("turnover_nav_missing_dates_truncated_kept") == 3
        assert flags.get("turnover_nav_missing_dates_truncated_total") == 4

    def test_flag_list_capped_nav_invalid(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Sibling test: `turnover_nav_invalid_dates` cap path. Days
        2-5 carry NAV<=0; with cap=3 the helper emits 3 kept dates +
        sibling counters reporting the 4/3 partition. Guards against
        a miswired call site that swaps list-name arguments."""
        import services.position_reconstruction as pr_mod
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        monkeypatch.setattr(pr_mod, "_FLAG_LIST_CAP", 3)

        positions_by_date = {
            f"2025-01-{i:02d}": {"BTC": float(i)} for i in range(1, 6)
        }
        prices_by_date = {
            f"2025-01-{i:02d}": {"BTC": 100.0} for i in range(1, 6)
        }
        # NAV present on every day but <=0 from day 2.
        nav_by_date: dict[str, float] = {"2025-01-01": 10000.0}
        for i in range(2, 6):
            nav_by_date[f"2025-01-{i:02d}"] = 0.0
        _series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert len(flags.get("turnover_nav_invalid_dates", [])) == 3
        assert flags.get("turnover_nav_invalid_dates_truncated") is True
        assert flags.get("turnover_nav_invalid_dates_truncated_kept") == 3
        assert flags.get("turnover_nav_invalid_dates_truncated_total") == 4

    def test_flag_list_capped_gap_dates(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Sibling test: `turnover_gap_dates` cap path. 5 dates each
        spaced >1 day apart trigger 4 gap entries; cap=3 partitions
        them as 3 kept + 1 truncated. Same miswire guard."""
        import services.position_reconstruction as pr_mod
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        monkeypatch.setattr(pr_mod, "_FLAG_LIST_CAP", 3)

        # Dates spaced 2 calendar days apart → every transition is a gap.
        dates = [f"2025-01-{i:02d}" for i in (1, 3, 5, 7, 9)]
        positions_by_date = {d: {"BTC": 1.0} for d in dates}
        prices_by_date = {d: {"BTC": 100.0} for d in dates}
        nav_by_date = {d: 10000.0 for d in dates}
        _series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert len(flags.get("turnover_gap_dates", [])) == 3
        assert flags.get("turnover_gap_dates_truncated") is True
        assert flags.get("turnover_gap_dates_truncated_kept") == 3
        assert flags.get("turnover_gap_dates_truncated_total") == 4

    def test_flag_list_capped_dropped_dates(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Sibling test: `turnover_series_dropped_dates` cap path. Days
        2-5 carry NaN positions that the coercion guard rejects; cap=3
        partitions the 4 dropped dates as 3 kept + 1 truncated."""
        import services.position_reconstruction as pr_mod
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        monkeypatch.setattr(pr_mod, "_FLAG_LIST_CAP", 3)

        positions_by_date: dict[str, dict[str, float]] = {
            "2025-01-01": {"BTC": 1.0},
        }
        for i in range(2, 6):
            positions_by_date[f"2025-01-{i:02d}"] = {"BTC": float("nan")}
        prices_by_date = {
            f"2025-01-{i:02d}": {"BTC": 100.0} for i in range(1, 6)
        }
        nav_by_date = {
            f"2025-01-{i:02d}": 10000.0 for i in range(1, 6)
        }
        _series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert len(flags.get("turnover_series_dropped_dates", [])) == 3
        assert flags.get("turnover_series_dropped_dates_truncated") is True
        assert flags.get("turnover_series_dropped_dates_truncated_kept") == 3
        assert flags.get("turnover_series_dropped_dates_truncated_total") == 4

    def test_inf_nav_rejected(self) -> None:
        """Specialist-pass follow-up to H-0741: `float('inf')` NAV
        would yield turnover=0.0 (any_finite / inf), masking real
        rebalances. Reject up front."""
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 1.0},
            "2025-01-02": {"BTC": 2.0},
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0},
            "2025-01-02": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": float("inf"),
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert flags.get("turnover_series_dropped_dates") == ["2025-01-02"]

    def test_overflow_position_rejected(self) -> None:
        """Specialist-pass red-team: `float(10**400)` raises
        `OverflowError` (NOT `ValueError`). Pre-fix the caller's
        `(AttributeError, TypeError, ValueError)` catch tuple missed
        this, so a single poisoned position value would abort the
        entire turnover loop instead of dropping just that date.
        `_coerce_finite_float` now re-raises as `ValueError`.
        """
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 1.0},
            "2025-01-02": {"BTC": 10**400},  # overflows float
            "2025-01-03": {"BTC": 3.0},
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0},
            "2025-01-02": {"BTC": 100.0},
            "2025-01-03": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": 10000.0,
            "2025-01-03": 10000.0,
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert flags.get("turnover_series_dropped_dates") == ["2025-01-02"]
        # Series still emits rows for 01-01 (first) and 01-03 (recovered)
        # — overflow on 01-02 did NOT abort the whole loop.
        emitted_dates = [row["date"] for row in series]
        assert "2025-01-01" in emitted_dates
        assert "2025-01-03" in emitted_dates

    def test_overflow_nav_rejected(self) -> None:
        """Mirror of test_overflow_position_rejected for the NAV
        coercion path — same OverflowError-via-_coerce_finite_float
        regression guard.
        """
        from services.position_reconstruction import (
            compute_turnover_series_with_flags,
        )

        positions_by_date = {
            "2025-01-01": {"BTC": 1.0},
            "2025-01-02": {"BTC": 2.0},
        }
        prices_by_date = {
            "2025-01-01": {"BTC": 100.0},
            "2025-01-02": {"BTC": 100.0},
        }
        nav_by_date = {
            "2025-01-01": 10000.0,
            "2025-01-02": 10**400,  # overflows float
        }
        series, flags = compute_turnover_series_with_flags(
            positions_by_date, prices_by_date, nav_by_date
        )
        assert flags.get("turnover_series_dropped_dates") == ["2025-01-02"]


# ---------------------------------------------------------------------------
# Audit H-1095: _attribute_funding must NOT raise when every reconstructed
# position has a falsy opened_at. The bounding-window `min(...)` over the
# opened_at values sits BEFORE the DB-fetch try/except, so an empty sequence
# raised ValueError that escaped _attribute_funding and crashed the entire
# reconstruction — violating the documented fail-soft contract ("positions
# keep funding_pnl=0").
# ---------------------------------------------------------------------------
class TestFundingWindowAllNullOpenedAt:
    """When every position carries a falsy opened_at, funding attribution has
    no lower window bound. It must fail SOFT (return early, leave funding_pnl
    at its 0 default) rather than raising ValueError from `min([])`."""

    @pytest.mark.asyncio
    async def test_all_null_opened_at_does_not_crash_reconstruction(self) -> None:
        """A single buy fill with a falsy ('') timestamp opens a position that
        never closes, so its opened_at is '' (falsy). _attribute_funding's
        bounding `min(p['opened_at'] for p in positions if p.get('opened_at'))`
        sees an EMPTY generator. Pre-fix this raised
        ValueError('min() arg is an empty sequence') OUTSIDE the DB try/except,
        propagating out of reconstruct_positions. Post-fix the function
        returns early and the open position is still persisted with
        funding_pnl == 0 (the seeded default).
        """
        # One opening buy whose timestamp is an empty string: falsy, so it
        # sorts cleanly yet yields opened_at == '' on the recorded open
        # position. No closing fill → the position stays open.
        fills = [
            _make_fill(symbol="BTCUSDT", side="buy", price=100.0,
                       quantity=1.0, timestamp=""),
        ]
        mock_supabase = _make_mock_supabase(fills=fills)

        with patch(
            "services.position_reconstruction.db_execute", side_effect=_run_sync
        ):
            # Must NOT raise ValueError from the empty-min bounding window.
            result = await reconstruct_positions("strat-null-open", mock_supabase)

        # Reconstruction completed: the open position survived and persisted.
        assert result["total_positions"] == 1
        assert result["open_positions"] == 1
        assert result["closed_positions"] == 0

        atomic = [
            c for c in mock_supabase.rpc_calls
            if c[0] == "reconstruct_positions_atomic"
        ]
        assert atomic, "atomic-rebuild RPC was not called"
        rows = atomic[0][1]["p_positions"]
        assert len(rows) == 1
        # Funding attribution failed soft → funding_pnl stayed at the default 0
        # (no window could be computed without any opened_at lower bound).
        assert rows[0]["funding_pnl"] == 0
        assert rows[0]["status"] == "open"


# ---------------------------------------------------------------------------
# Audit-2026-05-07 M-0715: `_match_positions_fifo` raises AssertionError
# when the `position_side` enum-domain invariant is broken
# (net_qty != 0 && position_side not in {"long","short"}).
#
# This branch is unreachable through any legitimate fill sequence today —
# the matcher only ever assigns `"long"` / `"short"` (never `"flat"`), and
# the only path that sets `position_side = None` also resets `net_qty = 0`.
# The raise is a fail-loud (Rule 12) safety net so a future hedge-mode
# extension that introduces a new side literal cannot silently slip through
# as a no-op fill (which previously booked a phantom always-open position).
#
# Regression-test approach: an inspect-based test against the SOURCE so an
# accidental removal of the else-raise (or downgrade to `pass`/logger.warn)
# fails CI even though no input can reach the branch at runtime.
# ---------------------------------------------------------------------------
class TestMatchPositionsFifoUnknownSideRaises:
    def test_else_branch_raises_assertion_error_on_unknown_position_side(
        self,
    ) -> None:
        """Source-level guard: the matcher's `else:` branch in the
        long/short dispatch MUST `raise AssertionError(...)` with a message
        that names the unexpected `position_side` and includes the
        strategy/symbol context. Pre-M-0715 it did not exist and a future
        hedge-mode value would silently book a no-op fill — regenerating
        the phantom-always-open class of bug.

        Why source-level: by construction (matcher invariant: position_side
        in {long,short} whenever net_qty != 0), no fill stream can reach
        the branch. A pure behavior test would have to monkey-patch the
        function's local state, which is brittle and tests our patch
        machinery instead of the production guard. Asserting the raise is
        present in the AST is the honest regression: the moment a future
        refactor deletes/weakens it, this fails.
        """
        import ast
        import inspect

        import services.position_reconstruction as pr_mod

        source = inspect.getsource(pr_mod._match_positions_fifo)
        tree = ast.parse(source)

        # Audit-2026-05-07 round-2 L2 — tightened from "ANY else.orelse
        # contains a raise" to "the LONG/SHORT dispatch's else.orelse
        # contains a raise whose message names the side". The previous
        # check was satisfied by ANY `raise AssertionError` under any
        # `if.orelse` in the function, so deleting the dispatch's
        # guard while leaving an unrelated assert (e.g. on net_qty)
        # elsewhere would have left the test green.
        def _ast_test_mentions_position_side(test_node: ast.expr) -> bool:
            """True iff the if-test compares ``position_side`` against
            the string literal ``"long"`` or ``"short"`` — i.e. the
            specific dispatch we want to guard."""
            for child in ast.walk(test_node):
                if isinstance(child, ast.Compare):
                    left = child.left
                    is_pos_side = (
                        isinstance(left, ast.Name) and left.id == "position_side"
                    )
                    if not is_pos_side:
                        continue
                    for comp in child.comparators:
                        if (
                            isinstance(comp, ast.Constant)
                            and comp.value in ("long", "short")
                        ):
                            return True
            return False

        def _orelse_raises_assertion_naming_side(
            orelse: list[ast.stmt],
        ) -> bool:
            """True iff the orelse list contains a
            ``raise AssertionError(<f-string mentioning 'position_side'>)``
            statement."""
            for stmt in orelse:
                if not (
                    isinstance(stmt, ast.Raise)
                    and isinstance(stmt.exc, ast.Call)
                    and isinstance(stmt.exc.func, ast.Name)
                    and stmt.exc.func.id == "AssertionError"
                ):
                    continue
                # Dump the call's args; any one must mention
                # `position_side` so the message names the offending
                # variable.
                arg_dumps = [ast.dump(a) for a in stmt.exc.args]
                if any("position_side" in d for d in arg_dumps):
                    return True
            return False

        dispatch_else_raises = False
        for node in ast.walk(tree):
            if not isinstance(node, ast.If):
                continue
            if not _ast_test_mentions_position_side(node.test):
                continue
            # Walk down the `elif` chain via `node.orelse`. The
            # production code is `if long: ... elif short: ... else:
            # raise`. AST represents `elif` as `if.orelse == [If(...)]`.
            current = node
            while True:
                if _orelse_raises_assertion_naming_side(current.orelse):
                    dispatch_else_raises = True
                    break
                # Descend into elif if present (orelse is a single If).
                if (
                    len(current.orelse) == 1
                    and isinstance(current.orelse[0], ast.If)
                ):
                    current = current.orelse[0]
                    continue
                break
            if dispatch_else_raises:
                break
        assert dispatch_else_raises, (
            "M-0715 regression: the LONG/SHORT dispatch in "
            "_match_positions_fifo must `raise AssertionError(...)` in its "
            "terminal `else:` branch, with a message that names "
            "`position_side`. A future hedge-mode literal would otherwise "
            "silently fall through and book a phantom no-op fill. "
            "Re-introduce the raise (with the offending value in the "
            "message) before deleting this test."
        )
        # And the message must include both strategy_id and symbol so the
        # operator can pivot from the sentry/log straight to the affected
        # strategy — checked at the source level for the same reason.
        assert "strategy=" in source and "symbol=" in source, (
            "M-0715 regression: the AssertionError message must include "
            "`strategy=` and `symbol=` context — without them on-call "
            "cannot scope the failure."
        )


# ---------------------------------------------------------------------------
# Audit-2026-05-07 M-0934 / M-0939: funding pagination relies on
# (a) `.order("timestamp")` being attached to the funding_fees query and
# (b) the per-key `by_key` timeline being sorted by ts before bisect. Both
# are silent-failure surfaces — drop either and funding rows in the page-
# boundary or window-boundary regions silently mis-attribute.
# ---------------------------------------------------------------------------
class TestFundingPaginationOrderingInvariants:
    def test_attribute_funding_query_calls_explicit_order_timestamp(self) -> None:
        """M-0939 source-level guard: `_attribute_funding`'s funding_fees
        query MUST call `.order("timestamp")` between `.lte(...)` and
        `.range(...)`. Without it pagination ordering depends on
        PostgREST's implicit primary-key ordering — any future server
        tweak silently double-counts or skips rows at page boundaries,
        corrupting funding_pnl. The existing tests UPDATE their mock
        chains to mirror `.order().range()` so they would run BLIND if
        the prod call ever lost `.order()`: removing it from production
        would only break the mocks, not the assertions on the data. This
        test pins the call.
        """
        import inspect

        import services.position_reconstruction as pr_mod

        source = inspect.getsource(pr_mod._attribute_funding)
        # The `.order("timestamp")` call must appear inside the
        # funding_fees fetch builder. We assert both the literal AND its
        # position relative to `.lte(` / `.range(`.
        assert '.order("timestamp")' in source, (
            "M-0939 regression: _attribute_funding must call "
            '`.order("timestamp")` on the funding_fees query so pagination '
            "is deterministic across PostgREST default-ordering changes."
        )
        # Strip comment lines so a documentation reference to
        # `.order("timestamp")` / `.range(` (e.g. the M-0938 deferral note)
        # cannot satisfy the position-relative check below. We need to see
        # the literal `.lte(...) → .order("timestamp") → .range(s, e)`
        # sequence on the actual chained PostgREST call.
        code_lines = [
            line for line in source.splitlines()
            if not line.lstrip().startswith("#")
        ]
        code = "\n".join(code_lines)
        lte_idx = code.find(".lte(")
        order_idx = code.find('.order("timestamp")')
        range_idx = code.find(".range(")
        assert 0 <= lte_idx < order_idx < range_idx, (
            f"M-0939 regression: `.order(\"timestamp\")` must sit BETWEEN "
            f"`.lte(...)` and `.range(...)` on the funding_fees query "
            f"(lte={lte_idx}, order={order_idx}, range={range_idx}) — "
            f"any other position breaks the PostgREST query builder "
            f"contract assumed by the test mock chains."
        )

    @pytest.mark.asyncio
    async def test_attribute_funding_bisect_window_matches_naive_scan(
        self,
    ) -> None:
        """M-0934 invariant guard: the bisect window over `by_key` rows
        MUST yield the same per-position funding totals as the pre-fix
        naive `for ts in rows: if opened<=ts<closed` scan. Pinning the
        equivalence prevents a future refactor from dropping the sort at
        line ~986 (`for key in by_key: by_key[key].sort(...)`) — without
        which `bisect_left` returns garbage indices and rows silently
        skip / double-count.
        """
        from datetime import datetime, timezone
        from decimal import Decimal

        from services.position_reconstruction import _attribute_funding

        # Three back-to-back closed positions on the same (symbol, exchange)
        # — funding rows scattered across opened/closed boundaries.
        positions = [
            {
                "symbol": "BTCUSDT",
                "exchange": "binance",
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
            },
            {
                "symbol": "BTCUSDT",
                "exchange": "binance",
                "opened_at": "2024-01-02T00:00:00+00:00",
                "closed_at": "2024-01-03T00:00:00+00:00",
            },
            {
                "symbol": "BTCUSDT",
                "exchange": "binance",
                "opened_at": "2024-01-03T00:00:00+00:00",
                "closed_at": "2024-01-04T00:00:00+00:00",
            },
        ]
        # Funding rows: timestamps include exact boundary instants AND mid-
        # window. The half-open `[opened, closed)` rule must put the
        # boundary row in the NEXT leg. DELIBERATELY shuffled so the test
        # exercises the per-key SORT step at line ~985 (`for key in by_key:
        # by_key[key].sort(...)`) — without that sort, the bisect over
        # timestamps would address unsorted indices and silently mis-
        # attribute. PostgREST returns ts-sorted with `.order("timestamp")`,
        # but the in-Python pre-sort is a separate invariant: a future
        # refactor that removed the explicit sort relying on PostgREST
        # ordering would re-introduce the silent-skip class for any caller
        # path that bypassed `.order()`.
        funding_rows = [
            # Out-of-order on purpose:
            {"symbol": "BTCUSDT", "exchange": "binance", "currency": "USDT",
             "timestamp": "2024-01-03T12:00:00+00:00", "amount": "16.0"},
            {"symbol": "BTCUSDT", "exchange": "binance", "currency": "USDT",
             "timestamp": "2024-01-01T08:00:00+00:00", "amount": "1.0"},
            {"symbol": "BTCUSDT", "exchange": "binance", "currency": "USDT",
             "timestamp": "2024-01-03T00:00:00+00:00", "amount": "8.0"},
            {"symbol": "BTCUSDT", "exchange": "binance", "currency": "USDT",
             "timestamp": "2024-01-02T00:00:00+00:00", "amount": "2.0"},
            {"symbol": "BTCUSDT", "exchange": "binance", "currency": "USDT",
             "timestamp": "2024-01-02T12:00:00+00:00", "amount": "4.0"},
        ]
        # Mock the supabase chain to return all rows on page 1, [] on
        # page 2 (terminates pagination).
        mock_supabase = MagicMock()
        mock_funding = MagicMock()
        f_sel = MagicMock()
        f_eq1 = MagicMock()
        f_gte = MagicMock()
        f_lte = MagicMock()
        f_order = MagicMock()
        f_range = MagicMock()
        f_range.execute.side_effect = [
            MagicMock(data=funding_rows),
            MagicMock(data=[]),
        ]
        f_order.range.return_value = f_range
        f_order.order.return_value = f_order  # 277 review: (timestamp, id) total order
        f_lte.order.return_value = f_order
        f_gte.lte.return_value = f_lte
        f_eq1.gte.return_value = f_gte
        f_sel.eq.return_value = f_eq1
        mock_funding.select.return_value = f_sel
        mock_supabase.table.return_value = mock_funding

        async def _mock_db_execute(fn):
            return fn()

        with patch(
            "services.position_reconstruction.db_execute",
            side_effect=_mock_db_execute,
        ):
            # _attribute_funding(strategy_id, positions, supabase, flags=None)
            await _attribute_funding("strat-1", positions, mock_supabase, {})

        # Half-open `[opened, closed)` single-assignment outcome:
        # pos1 [01T00, 02T00): owns ts 01T08 = 1.0
        # pos2 [02T00, 03T00): owns ts 02T00 + 02T12 = 2.0 + 4.0 = 6.0
        # pos3 [03T00, 04T00): owns ts 03T00 + 03T12 = 8.0 + 16.0 = 24.0
        # Pre-bisect-fix naive walk would produce the same totals (bisect
        # optimization is a perf change — behaviour must be IDENTICAL).
        assert positions[0]["funding_pnl"] == pytest.approx(1.0)
        assert positions[1]["funding_pnl"] == pytest.approx(6.0)
        assert positions[2]["funding_pnl"] == pytest.approx(24.0)
        # Conservation: every funding row attributed exactly once.
        total_attributed = sum(p["funding_pnl"] for p in positions)
        assert total_attributed == pytest.approx(1.0 + 2.0 + 4.0 + 8.0 + 16.0)

    @pytest.mark.asyncio
    async def test_attribute_funding_bisect_pins_local_sort_under_shuffled_mock(
        self,
    ) -> None:
        """Audit-2026-05-07 round-2 pr-test-analyzer #1: explicit pin on the
        in-Python ``by_key`` sort that ``_attribute_funding`` performs
        BEFORE the bisect window walk.

        The companion test
        ``test_attribute_funding_bisect_window_matches_naive_scan`` ALREADY
        shuffles funding rows in the mock payload, but it does so as part
        of a single shuffled scenario — a subtle refactor that deleted the
        local sort but happened to leave a `.order("timestamp")` PostgREST
        hint intact could pass on a future re-shuffle that, by chance, was
        already in timestamp order at the mock boundary.

        This variant drives the same scenario from EVERY possible
        permutation of the input row order. If the local sort is removed,
        at least one permutation will produce ``bisect_left`` indices that
        address an unsorted timestamps list and the per-position totals
        will diverge — failing here. Pins the local sort independently of
        any single mock payload's accidental ordering.
        """
        import itertools
        from datetime import datetime, timezone  # noqa: F401 — used in messages
        from decimal import Decimal  # noqa: F401 — used in production helper

        from services.position_reconstruction import _attribute_funding

        positions_template = [
            {
                "symbol": "BTCUSDT",
                "exchange": "binance",
                "opened_at": "2024-01-01T00:00:00+00:00",
                "closed_at": "2024-01-02T00:00:00+00:00",
            },
            {
                "symbol": "BTCUSDT",
                "exchange": "binance",
                "opened_at": "2024-01-02T00:00:00+00:00",
                "closed_at": "2024-01-03T00:00:00+00:00",
            },
            {
                "symbol": "BTCUSDT",
                "exchange": "binance",
                "opened_at": "2024-01-03T00:00:00+00:00",
                "closed_at": "2024-01-04T00:00:00+00:00",
            },
        ]
        # Five funding rows whose canonical owners (per the half-open
        # [opened, closed) rule) are pos1 / pos2 / pos2 / pos3 / pos3.
        canonical_rows = [
            {"symbol": "BTCUSDT", "exchange": "binance", "currency": "USDT",
             "timestamp": "2024-01-01T08:00:00+00:00", "amount": "1.0"},
            {"symbol": "BTCUSDT", "exchange": "binance", "currency": "USDT",
             "timestamp": "2024-01-02T00:00:00+00:00", "amount": "2.0"},
            {"symbol": "BTCUSDT", "exchange": "binance", "currency": "USDT",
             "timestamp": "2024-01-02T12:00:00+00:00", "amount": "4.0"},
            {"symbol": "BTCUSDT", "exchange": "binance", "currency": "USDT",
             "timestamp": "2024-01-03T00:00:00+00:00", "amount": "8.0"},
            {"symbol": "BTCUSDT", "exchange": "binance", "currency": "USDT",
             "timestamp": "2024-01-03T12:00:00+00:00", "amount": "16.0"},
        ]
        expected_totals = (1.0, 6.0, 24.0)

        async def _mock_db_execute(fn):
            return fn()

        # 5! = 120 permutations — every input order is exercised so the
        # local sort is the ONLY guarantee of correctness. Brute-force is
        # fine for 5 rows.
        for perm in itertools.permutations(canonical_rows):
            positions = [dict(p) for p in positions_template]
            mock_supabase = MagicMock()
            mock_funding = MagicMock()
            f_sel = MagicMock()
            f_eq1 = MagicMock()
            f_gte = MagicMock()
            f_lte = MagicMock()
            f_order = MagicMock()
            f_range = MagicMock()
            f_range.execute.side_effect = [
                MagicMock(data=list(perm)),
                MagicMock(data=[]),
            ]
            f_order.range.return_value = f_range
            f_order.order.return_value = f_order  # 277 review: (timestamp, id) total order
            f_lte.order.return_value = f_order
            f_gte.lte.return_value = f_lte
            f_eq1.gte.return_value = f_gte
            f_sel.eq.return_value = f_eq1
            mock_funding.select.return_value = f_sel
            mock_supabase.table.return_value = mock_funding

            with patch(
                "services.position_reconstruction.db_execute",
                side_effect=_mock_db_execute,
            ):
                await _attribute_funding(
                    "strat-1", positions, mock_supabase, {}
                )

            for i, expected in enumerate(expected_totals):
                assert positions[i]["funding_pnl"] == pytest.approx(expected), (
                    f"M-0934 local-sort regression at permutation "
                    f"{[r['timestamp'] for r in perm]}: pos{i} "
                    f"funding_pnl={positions[i]['funding_pnl']} != "
                    f"expected {expected}. The in-Python by_key sort "
                    f"appears to have been removed — bisect_left over an "
                    f"unsorted timestamps list returns garbage indices."
                )

    def test_attribute_funding_uses_bisect_for_window_lookup(self) -> None:
        """Audit-2026-05-07 round-2 pr-test-analyzer #2: AST-level pin
        that ``_attribute_funding`` invokes ``bisect.bisect_left`` (or
        ``bisect_left`` after ``import bisect``) to scope the funding
        window scan.

        Mirrors ``test_attribute_funding_query_calls_explicit_order_timestamp``
        (which pins the PostgREST ``.order("timestamp")`` hint). A future
        refactor that reverts to the pre-M-0934 linear scan over the full
        per-key timeline would still produce correct totals (the
        ``opened <= ts < closed`` filter still narrows correctly) — only
        slower — so a pure behaviour test would not detect the perf
        regression. The AST guard pins the optimisation explicitly so the
        O(P*F) silent-revert class fails CI immediately, not when a
        5-year strategy starts timing out.
        """
        import inspect

        import services.position_reconstruction as pr_mod

        source = inspect.getsource(pr_mod._attribute_funding)
        # Accept either qualified or unqualified call form. The
        # production code uses `bisect.bisect_left` after `import bisect`
        # at module scope — but a future refactor that switches to
        # `from bisect import bisect_left` is functionally equivalent and
        # should not break this guard.
        uses_bisect = (
            "bisect.bisect_left" in source
            or "bisect_left(" in source
        )
        assert uses_bisect, (
            "M-0934 / pr-test-analyzer #2 regression: _attribute_funding "
            "must call `bisect.bisect_left` (or `bisect_left` after "
            "`from bisect import bisect_left`) to bound the per-key "
            "funding-row scan. Without it, the function falls back to a "
            "linear walk over the full per-(symbol, exchange) timeline — "
            "an O(P*F) silent perf regression that only surfaces on "
            "long-running strategies. Re-introduce the bisect call "
            "before deleting this test."
        )
