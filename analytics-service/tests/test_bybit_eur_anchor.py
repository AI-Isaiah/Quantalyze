"""Phase 291 FX-03 (R-4, assumption A-5): a euro balance on a Bybit key counts at the ECB rate.

A Bybit key's derive anchor is what the book counts as that key's capital. EUR, EURC and EURI join
it at the ECB EUR rate of the latest completed UTC day (never $1, never a venue ticker), and the
mark's D-04 comparator restates the same legs at the same rate, so a euro holding neither
undercounts the book nor refuses the key's mark every night. The expected figures are typed
literals with their arithmetic beside them; none is computed by the code under test.

The derive arms run the REAL ``run_derive_broker_dailies_job``, the REAL anchor and the REAL gate
through the Phase 301 ``_run`` harness. Clock ``T_0010`` = 2026-03-02T00:10:30Z labels the closed
day 2026-03-01, a Sunday, so the stored fixing is Friday 2026-02-27's. Synthetic figures.
"""
from __future__ import annotations

import logging
from datetime import date
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from services import equity_reconstruction as er
from services import job_worker
from services.exchange import fetch_bybit_anchor_with_btc
from services.fx_rates import FxFixingsReadError, FxRate
from services.job_worker import DispatchOutcome
from services.redact import scrub_freeform_string
from services.nav_marks import StoredMark, build_mark_read
from tests.fixtures.bybit_uta_rows import uta_coin, uta_item
from tests.test_bybit_btc_anchor_derive import (
    _PREV_CLOSES,
    _PREV_NIGHT,
    T_CUTOFF,
    WITH_CLOSE,
    WITHOUT_CLOSE,
    _btc_venue,
    _defer_rpcs,
    _refusal_or_key_inputs_upserts,
    _run,
)
from tests.test_derive_allocator_equity_job import (
    _btc_key_account,
    _derive_mt5_key,
    _four_day_btc_deals,
    _persisted_ki_payload,
)
from tests.test_mt5_derive_branch import _CLOSE_DAY, _btc_closes_on
from tests.test_nav_marks_bybit_uta import UtaVenue, _haircut_venue
from tests.test_nav_marks_l4_read import CLOSED_DAY, KEY, _derive, _SpyOkxVenue
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    T_0010,
    FakeDb,
    _key_inputs,
    _real_marks_writer,
)

RATE_DAY = date(2026, 3, 1)
FIXING_DAY = date(2026, 2, 27)
EUR_USD = 1.0842


def _rates() -> AsyncMock:
    """``read_eur_rates`` answering the rate day with Friday's fixing."""
    return AsyncMock(return_value={RATE_DAY: FxRate(rate=EUR_USD, fixing_date=FIXING_DAY)})


class _Balance:
    """A ccxt exchange with only the balance read."""

    def __init__(self, totals: dict[str, Any]) -> None:
        self.totals = totals

    async def fetch_balance(self) -> dict[str, Any]:
        return {"total": dict(self.totals)}


def _eurc_venue() -> UtaVenue:
    """USDT 1000 and EURC 1000, which Bybit itself values at 1.12 (usdValue 1120)."""
    item = uta_item(
        [uta_coin("USDT", "1000"), uta_coin("EURC", "1000", price="1.12")],
        totalWalletBalance="2120", totalMarginBalance="2120", totalEquity="2120",
        totalPerpUPL="0",
    )
    return UtaVenue(item=item, wallet={"USDT": 1000.0, "EURC": 1000.0}, tickers={"EURC": 1.12})


# --------------------------------------------------------------------------------------
# The anchor
# --------------------------------------------------------------------------------------


async def test_bybit_anchor_counts_euro_at_the_ecb_rate() -> None:
    """USDT 1000 + BTC 0.1 x 60000 = 6000 + EURC 1000 x 1.0842 = 1084.2, total 8084.2."""
    venue = _Balance({"USDT": 1000.0, "BTC": 0.1, "EURC": 1000.0})
    out = await fetch_bybit_anchor_with_btc(
        venue,
        AsyncMock(return_value=60000.0),
        eur_rate_reader=AsyncMock(return_value=EUR_USD),
    )
    assert out == (8084.2, False)


async def test_bybit_anchor_reads_no_rate_for_a_key_without_euro() -> None:
    """A USDT-only key makes no extra database read and keeps the stable-only figure."""
    reader = AsyncMock(return_value=EUR_USD)
    out = await fetch_bybit_anchor_with_btc(
        _Balance({"USDT": 1000.0}), AsyncMock(return_value=60000.0), eur_rate_reader=reader
    )
    assert out == (1000.0, False)
    reader.assert_not_awaited()


@pytest.mark.parametrize("quantity", [None, "x", float("nan")], ids=["none", "text", "nan"])
async def test_bybit_anchor_garbled_euro_leg_is_unreadable(quantity: Any) -> None:
    """A garbled euro leg is never read as a smaller anchor."""
    reader = AsyncMock(return_value=EUR_USD)
    out = await fetch_bybit_anchor_with_btc(
        _Balance({"USDT": 1000.0, "EURC": quantity}),
        AsyncMock(return_value=60000.0),
        eur_rate_reader=reader,
    )
    assert out == (None, True)
    reader.assert_not_awaited()


async def test_bybit_derive_passes_the_euro_reader() -> None:
    """The stored fixing reaches the key's anchor through the derive: 1000 + 1000 x 1.0842 = 2084.2.
    The label-day mark is refused here, so the stored key_inputs anchor is the live read. An OKX
    derive is handed no euro reader and reads no fixing."""
    rates = _rates()
    db = FakeDb()
    result, capture, combine, anchor, _writer = await _run(
        db,
        _eurc_venue(),
        reader=AsyncMock(return_value=WITH_CLOSE),
        more_patches=[
            patch("services.fx_rates.read_eur_rates", new=rates),
            patch(
                "services.equity_reconstruction.read_marked_equity_usd",
                new=AsyncMock(return_value="wallet_unpriced"),
            ),
        ],
    )

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    assert anchor.results == [(2084.2, False, 0.0, False)]
    assert anchor.kwargs == [{"btc_close_reader", "eur_rate_reader"}]
    assert combine.call_args.kwargs["account_balance"] == 2084.2
    assert _key_inputs(capture)["anchor_usd"] == 2084.2
    rates.assert_awaited_once_with(RATE_DAY, RATE_DAY)

    spy = AsyncMock(return_value=(1050.0, False, 0.0, False))
    okx_rates = _rates()
    okx_result, _capture, _combine = await _derive(
        FakeDb(),
        _SpyOkxVenue(),
        venue="okx",
        extra_patches=[
            patch("services.exchange.fetch_account_equity_and_upnl_usd", new=spy),
            patch("services.fx_rates.read_eur_rates", new=okx_rates),
        ],
    )
    assert okx_result.outcome == DispatchOutcome.DONE, okx_result.error_message
    assert set(spy.await_args.kwargs) == set()
    okx_rates.assert_not_awaited()


# --------------------------------------------------------------------------------------
# The mark's D-04 comparator
# --------------------------------------------------------------------------------------


def _big_eurc_venue() -> UtaVenue:
    """USDT 1000 and EURC 100000 at Bybit's 1.12 (usdValue 112000), totals 113000."""
    item = uta_item(
        [uta_coin("USDT", "1000"), uta_coin("EURC", "100000", price="1.12")],
        totalWalletBalance="113000", totalMarginBalance="113000", totalEquity="113000",
        totalPerpUPL="0",
    )
    return UtaVenue(item=item, wallet={"USDT": 1000.0, "EURC": 100000.0}, tickers={"EURC": 1.12})


async def test_bybit_mark_restates_euro_at_the_anchor_rate() -> None:
    """W_cmp = 1000 + 100000 x 1.0842 = 109420, the derive's own anchor wallet. Left at Bybit's
    1.12 it would be 113000, off by 3580 against a tolerance of 547.1: a refusal every night."""
    out = await er._read_bybit_uta_mark(_big_eurc_venue(), btc_close=None, eur_rate=EUR_USD)
    assert not isinstance(out, str), out

    got = build_mark_read(
        venue="bybit", marked_at=T_0010, equity=None, open_pnl=None,
        balance_error=False, upnl_unreadable=False,
        marked_equity=out, usdt_wallet_usd=109420.0,
    )
    assert not isinstance(got, str), got
    assert got.nav_usd == 113000.0
    assert out == (113000.0, pytest.approx(0.0, abs=1e-6), 109420.0)


async def test_bybit_mark_with_euro_and_no_rate_is_wallet_unpriced() -> None:
    out = await er._read_bybit_uta_mark(_big_eurc_venue(), eur_rate=None)
    assert out == "wallet_unpriced"


async def test_bybit_mark_without_euro_is_unchanged() -> None:
    """A USDT plus BTC wallet: 25000 + 2.5 x 49600 = 149000, with or without a euro rate."""
    for rate in (None, EUR_USD):
        out = await er._read_bybit_uta_mark(_haircut_venue(), btc_close=49600.0, eur_rate=rate)
        assert out == (159000.0, 9000.0, 149000.0)


async def test_bybit_mark_cross_check_is_given_no_euro_rate() -> None:
    """R-4: our own wallet is priced to be checked against Bybit's ``usdValue``, so it keeps the
    venue ticker. The ECB rate reaches the comparator only."""
    spy = AsyncMock(wraps=er._price_wallet_totals)
    with patch("services.equity_reconstruction._price_wallet_totals", new=spy):
        out = await er._read_bybit_uta_mark(_big_eurc_venue(), eur_rate=EUR_USD)
    spy.assert_awaited_once()
    assert spy.await_args.kwargs == {}
    assert out == (113000.0, pytest.approx(0.0, abs=1e-6), 109420.0)


async def test_bybit_mark_refuses_a_euro_coin_bybit_prices_at_zero(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The BTC rule for the euro leg: a held euro coin at an implied price of 0 would be dropped as
    dust and then added back by the restatement, marking a NAV that has no euro in it."""
    item = uta_item(
        [uta_coin("USDT", "25000"), uta_coin("EURC", "1000", price="0")],
        totalWalletBalance="25000", totalMarginBalance="25000", totalEquity="25000",
        totalPerpUPL="0",
    )
    venue = UtaVenue(
        item=item, wallet={"USDT": 25000.0, "EURC": 1000.0}, tickers={},
        ticker_fails=frozenset({"EURC"}),
    )
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.equity_reconstruction"):
        out = await er._read_bybit_uta_mark(venue, eur_rate=EUR_USD)
    assert out == "uta_totals_unreadable"
    lines = [r.getMessage() for r in caplog.records if "uta_totals_unreadable" in r.getMessage()]
    assert lines == ["bybit uta mark: uta_totals_unreadable reason=eur_zero_price"], caplog.text


# --------------------------------------------------------------------------------------
# The three states of the rate source
# --------------------------------------------------------------------------------------


def _any_day_rates() -> AsyncMock:
    """``read_eur_rates`` answering whatever day is asked."""
    return AsyncMock(
        side_effect=lambda _first, last: {last: FxRate(rate=EUR_USD, fixing_date=FIXING_DAY)}
    )


def _no_fixing() -> AsyncMock:
    """``read_eur_rates`` answering: no fixing within the carry limit."""
    return AsyncMock(side_effect=lambda _first, last: {last: None})


def _euro_venue(usdt: str | None) -> UtaVenue:
    """EURC 1000 (Bybit's 1.12, usdValue 1120) with ``usdt`` USDT beside it (None: EURC only)."""
    coins = [uta_coin("EURC", "1000", price="1.12")]
    wallet = {"EURC": 1000.0}
    total = 1120.0
    if usdt is not None:
        coins.insert(0, uta_coin("USDT", usdt))
        wallet["USDT"] = float(usdt)
        total += float(usdt)
    item = uta_item(
        coins, totalWalletBalance=str(total), totalMarginBalance=str(total),
        totalEquity=str(total), totalPerpUPL="0",
    )
    return UtaVenue(item=item, wallet=wallet, tickers={"EURC": 1.12})


#: (usdt beside the EURC, the mark a prior night stores = totalEquity, typed: 1120 + usdt)
_EURO_SHAPES = [
    pytest.param(None, 1120.0, id="eurc-only"),
    pytest.param("25000", 26120.0, id="usdt-25000"),
]


async def test_bybit_eur_rate_unreadable_fails_transient_before_the_mark() -> None:
    """A store that cannot be read is an outage, not an absence: transient FAILED, no mark venue
    read, nothing written, so no anchor without its euro leg is ever stored."""
    db = FakeDb()
    venue = _euro_venue("25000")
    result, capture, combine, _anchor, _writer = await _run(
        db,
        venue,
        reader=AsyncMock(return_value=WITH_CLOSE),
        more_patches=[
            patch(
                "services.fx_rates.read_eur_rates",
                new=AsyncMock(side_effect=FxFixingsReadError("benchmark store unavailable")),
            ),
        ],
    )

    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"
    assert result.error_message == job_worker._EUR_RATES_UNREADABLE_MESSAGE
    assert (venue.fetch_balance_calls, venue.account_info_calls) == (1, 0)
    assert venue.ticker_calls == []
    assert db.marks == {} and db.upserts == []
    assert _refusal_or_key_inputs_upserts(capture) == []
    combine.assert_not_called()


@pytest.mark.parametrize(("usdt", "_prior_nav"), _EURO_SHAPES)
async def test_bybit_eur_rate_missing_is_not_capital_with_no_stored_mark(
    usdt: str | None, _prior_nav: float
) -> None:
    """With no fixing the live read lacks its euro leg, so it is not the key's capital: the derive
    completes without deferring, the mark refuses ``wallet_unpriced``, and a key with no stored
    mark is left out by name. No anchor is persisted, never ``balance_error`` and never 25000."""
    db = FakeDb()
    result, capture, combine, _anchor, _writer = await _run(
        db,
        _euro_venue(usdt),
        reader=AsyncMock(return_value=WITH_CLOSE),
        more_patches=[patch("services.fx_rates.read_eur_rates", new=_no_fixing())],
    )

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    assert _defer_rpcs(capture) == []
    key_inputs = _key_inputs(capture)
    assert key_inputs["anchor_usd"] is None
    assert key_inputs["anchor_null_reason"] == "native_unpriced"
    assert key_inputs["nav_mark_refusal"] == "wallet_unpriced"
    assert db.marks == {}
    assert combine.call_args.kwargs["balance_error"] is False


@pytest.mark.parametrize(("usdt", "prior_nav"), _EURO_SHAPES)
async def test_bybit_eur_rate_missing_is_not_capital_with_a_stored_mark(
    usdt: str | None, prior_nav: float
) -> None:
    """The night before had its fixing and stored a mark (which needs the comparator to have been
    handed the anchor's rate). Tonight's fixing is missing: the anchor persisted is that stored
    mark, not the live read without its euro leg."""
    db = FakeDb()
    first, _c, _m, _a, _w = await _run(
        db,
        _euro_venue(usdt),
        reader=AsyncMock(return_value=_PREV_CLOSES),
        now=_PREV_NIGHT,
        more_patches=[patch("services.fx_rates.read_eur_rates", new=_any_day_rates())],
    )
    assert first.outcome == DispatchOutcome.DONE, first.error_message
    assert db.marks[(KEY, "2026-02-28")]["nav_usd"] == prior_nav

    result, capture, combine, _anchor, _writer = await _run(
        db,
        _euro_venue(usdt),
        reader=AsyncMock(return_value=WITH_CLOSE),
        more_patches=[patch("services.fx_rates.read_eur_rates", new=_no_fixing())],
    )

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    assert (KEY, CLOSED_DAY) not in db.marks
    key_inputs = _key_inputs(capture)
    assert key_inputs["anchor_usd"] == prior_nav
    assert key_inputs["anchor_null_reason"] is None
    assert key_inputs["nav_mark_refusal"] == "wallet_unpriced"
    assert combine.call_args.kwargs["balance_error"] is False


def _write_as_first_writer(_db: Any, read: Any, **_kw: Any) -> StoredMark:
    return StoredMark(
        mark_day=read.mark_day.isoformat(), marked_at=read.marked_at.isoformat(),
        venue=read.venue, nav_usd=read.nav_usd, open_pnl_usd=read.open_pnl_usd,
        nav_native=read.nav_native, native_unit=read.native_unit,
    )


@pytest.mark.parametrize("case", ["mt5-btc", "bybit-usdt", "bybit-btc-carry", "bybit-btc-omitted"])
async def test_no_euro_source_leaves_every_shipped_derive_unchanged(
    case: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Guard: with no euro source (not Bybit) or an unused one (no euro held) every derive persists
    the shipped literals, and no fixing is read. The literals are copied from the shipped arms of
    ``test_derive_allocator_equity_job.py`` (MT5 BTC key) and ``test_bybit_btc_anchor_derive.py``."""
    rates = AsyncMock()
    reads = patch("services.fx_rates.read_eur_rates", new=rates)
    db = FakeDb()
    if case == "mt5-btc":
        closes = _btc_closes_on(
            ("2026-10-04", 60000.0), ("2026-10-05", 60000.0), ("2026-10-06", 60000.0),
            ("2026-10-07", 66000.0), (_CLOSE_DAY, 66000.0),
        )
        # The shipped MT5 arms run under conftest's stand-in writer, which this module's
        # autouse real writer replaced: put the same stand-in back.
        monkeypatch.setattr(job_worker, "write_nav_mark", _write_as_first_writer)
        with reads:
            result, capture = await _derive_mt5_key(
                monkeypatch, _btc_key_account(1.1), deals=_four_day_btc_deals(),
                btc_closes=closes,
            )
        payload = _persisted_ki_payload(capture)
        expected: tuple[Any, str | None] = (pytest.approx(72600.0, abs=1e-9), None)
    elif case == "bybit-usdt":
        item = uta_item(
            [uta_coin("USDT", "1000", upl="25")],
            totalWalletBalance="1000", totalMarginBalance="1025", totalEquity="1025",
            totalPerpUPL="25",
        )
        result, capture, _m, _a, _w = await _run(
            db,
            UtaVenue(item=item, wallet={"USDT": 1000.0}, tickers={}),
            reader=AsyncMock(return_value=WITH_CLOSE),
            # The label-day mark is refused, so the persisted anchor is the live read.
            more_patches=[
                reads,
                patch(
                    "services.equity_reconstruction.read_marked_equity_usd",
                    new=AsyncMock(return_value="wallet_unpriced"),
                ),
            ],
        )
        payload = _key_inputs(capture)
        expected = (1000.0, None)
    else:
        if case == "bybit-btc-carry":
            first, _c, _m, _a, _w = await _run(
                db, _btc_venue("25000"), reader=AsyncMock(return_value=_PREV_CLOSES),
                now=_PREV_NIGHT, more_patches=[reads],
            )
            assert first.outcome == DispatchOutcome.DONE, first.error_message
        result, capture, _m, _a, _w = await _run(
            db, _btc_venue("25000"), reader=AsyncMock(return_value=WITHOUT_CLOSE), now=T_CUTOFF,
            more_patches=[reads],
        )
        payload = _key_inputs(capture)
        expected = (150000.0, None) if case == "bybit-btc-carry" else (None, "native_unpriced")

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    assert (payload["anchor_usd"], payload["anchor_null_reason"]) == expected
    rates.assert_not_awaited()


# --------------------------------------------------------------------------------------
# Strategy mode with no fixing: publish only from a base that is not missing its euro leg
# --------------------------------------------------------------------------------------

#: A realized record dated before the first stored mark day (2026-02-28): the era a mark freezes.
_EARLIER_PNL = [{"timestamp": "2026-02-27T12:00:00+00:00", "price": 5.0, "side": "buy"}]


async def _strategy_night_without_a_fixing(
    db: FakeDb, *, stored_mark: bool, realized: list[dict[str, Any]]
) -> tuple[Any, dict[str, Any], Any]:
    """A strategy derive of a Bybit EURC key with no fixing, after (``stored_mark``) a night that
    had one and stored the first mark."""
    if stored_mark:
        first, _c, _m, _a, _w = await _run(
            db,
            _euro_venue("25000"),
            reader=AsyncMock(return_value=_PREV_CLOSES),
            now=_PREV_NIGHT,
            key_mode=False,
            more_patches=[patch("services.fx_rates.read_eur_rates", new=_any_day_rates())],
        )
        assert first.outcome == DispatchOutcome.DONE, first.error_message
        assert db.marks[(KEY, "2026-02-28")]["nav_usd"] == 26120.0

    result, capture, combine, _anchor, _writer = await _run(
        db,
        _euro_venue("25000"),
        reader=AsyncMock(return_value=WITH_CLOSE),
        key_mode=False,
        more_patches=[
            patch("services.fx_rates.read_eur_rates", new=_no_fixing()),
            patch("services.job_worker.fetch_all_trades", new=AsyncMock(return_value=realized)),
        ],
    )
    return result, capture, combine


@pytest.mark.parametrize("stored_mark", [False, True], ids=["no-mark", "mark-with-no-era"])
async def test_bybit_eur_rate_missing_retries_a_strategy_with_no_frozen_era(
    stored_mark: bool,
) -> None:
    """The live read lacks its euro leg while an older euro flow still has its own fixing, so
    combining would publish an inflated series. The derive retries instead: nothing is combined,
    no series row is written and nothing is stamped."""
    result, capture, combine = await _strategy_night_without_a_fixing(
        FakeDb(), stored_mark=stored_mark, realized=[]
    )

    assert result.outcome == DispatchOutcome.FAILED, result.error_message
    assert result.error_kind == "transient"
    assert result.error_message == job_worker._EUR_FIXING_PENDING_MESSAGE
    combine.assert_not_called()
    assert not [
        u for u in capture["upserts"] if u[0] in ("strategy_analytics", "csv_daily_returns")
    ], capture["upserts"]


async def test_bybit_eur_rate_missing_publishes_a_strategy_frozen_at_its_first_mark() -> None:
    """With the era frozen at the first mark the base is that mark's own wallet (26120, which
    has its euro leg), not the live read, so the strategy publishes."""
    result, _capture, combine = await _strategy_night_without_a_fixing(
        FakeDb(), stored_mark=True, realized=_EARLIER_PNL
    )

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    assert combine.call_args.kwargs["account_balance"] == 26120.0


@pytest.mark.parametrize("fixing", ["missing", "stored"])
async def test_bybit_eur_missing_fixing_warns_once_by_day_and_key(
    fixing: str, caplog: pytest.LogCaptureFixture
) -> None:
    """A missing fixing leaves one trace, as the missing BTC close does: the rate day and the api
    key id, no rate and no amount. A stored fixing logs nothing. The line has to come through
    the production log scrubber whole: ``api_key=<id>`` would be redacted as a secret."""
    rates = _no_fixing() if fixing == "missing" else _any_day_rates()
    with caplog.at_level(logging.WARNING, logger=job_worker.logger.name):
        result, _capture, _combine, _anchor, _writer = await _run(
            FakeDb(),
            _euro_venue("25000"),
            reader=AsyncMock(return_value=WITH_CLOSE),
            more_patches=[patch("services.fx_rates.read_eur_rates", new=rates)],
        )

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    lines = [
        (r.levelno, r.getMessage()) for r in caplog.records if "eur fixing" in r.getMessage()
    ]
    expected = (
        "derive_broker_dailies: bybit eur fixing missing "
        f"(state=missing rate_day=2026-03-01 api_key_id={KEY})"
    )
    assert scrub_freeform_string(expected) == expected
    assert lines == ([(logging.WARNING, expected)] if fixing == "missing" else [])


def _deposit(row_id: str, ccy: str) -> dict[str, Any]:
    """A deposit of 100 ``ccy`` on Thursday 2026-02-26 at 12:00Z."""
    return {
        "id": row_id, "type": "deposit", "currency": ccy, "amount": 100.0,
        "timestamp": 1_772_107_200_000,
    }


@pytest.mark.parametrize(
    ("currencies", "waits_for_fixing"),
    [(["EUR"], True), (["EURC", "EURI"], True), (["EUR", "BTC"], False), (["BTC"], False)],
    ids=["eur", "eurc-euri", "eur-beside-unpriced-coin", "unpriced-coin"],
)
async def test_bybit_euro_flow_without_a_fixing_retries_and_stamps_nothing(
    currencies: list[str], waits_for_fixing: bool
) -> None:
    """A euro flow whose day has no fixing yet is valued on a later run, so the derive retries
    and stamps nothing; it is never priced. An unpriced coin flow stays a permanent, stamped
    refusal, beside a euro flow too."""
    flows = ([_deposit(f"d{i}", ccy) for i, ccy in enumerate(currencies)], [])
    result, capture, combine, _anchor, _writer = await _run(
        FakeDb(),
        _euro_venue("25000"),
        reader=AsyncMock(return_value=WITH_CLOSE),
        key_mode=False,
        more_patches=[
            # The latest day has its fixing, so the anchor is whole. The harness's empty flow
            # price index is what leaves every non-stable flow day without a price.
            patch(
                "services.fx_rates.read_eur_rates",
                new=AsyncMock(side_effect=lambda first, last: {
                    last: FxRate(rate=EUR_USD, fixing_date=FIXING_DAY)
                    if last == RATE_DAY else None
                }),
            ),
            patch(
                "services.job_worker.fetch_bybit_unified_flows",
                new=AsyncMock(return_value=flows),
            ),
        ],
    )

    stamps = [u for u in capture["upserts"] if u[0] == "strategy_analytics"]
    assert result.outcome == DispatchOutcome.FAILED, result.error_message
    combine.assert_not_called()
    if waits_for_fixing:
        assert result.error_kind == "transient", result.error_message
        assert result.error_message == job_worker._EUR_FIXING_PENDING_MESSAGE
        assert stamps == []
    else:
        assert result.error_kind == "permanent", result.error_message
        assert result.error_message.startswith(
            "derive_broker_dailies: ccxt flow valuation failed structurally"
        )
        assert stamps, capture["upserts"]


async def test_bybit_euro_flow_with_its_fixing_and_a_structural_fault_stays_permanent() -> None:
    """A euro row whose day IS priced but whose amount is missing is refused for its own
    defect: no later fixing repairs it, so it is permanent and stamped, never retried."""
    row = {**_deposit("d0", "EUR"), "amount": None}
    result, capture, combine, _anchor, _writer = await _run(
        FakeDb(),
        _euro_venue("25000"),
        reader=AsyncMock(return_value=WITH_CLOSE),
        key_mode=False,
        more_patches=[
            patch("services.fx_rates.read_eur_rates", new=_any_day_rates()),
            patch(
                "services.job_worker._resolve_ccxt_flow_price_index",
                new=AsyncMock(return_value={("2026-02-26", "EUR"): EUR_USD}),
            ),
            patch(
                "services.job_worker.fetch_bybit_unified_flows",
                new=AsyncMock(return_value=([row], [])),
            ),
        ],
    )

    assert result.outcome == DispatchOutcome.FAILED, result.error_message
    assert result.error_kind == "permanent", result.error_message
    assert [u for u in capture["upserts"] if u[0] == "strategy_analytics"], capture["upserts"]
    combine.assert_not_called()


# --------------------------------------------------------------------------------------
# No stored mark and a coin without a price: the live balance is no base for any return
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize("coin", ["BTC", "EUR"])
@pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
async def test_bybit_returns_are_never_built_on_a_balance_without_its_coin(
    coin: str, key_mode: bool
) -> None:
    """A newly connected key holds 25,000 USDT and a coin with no price past the cutoff, and no
    mark freezes its early days. A day's profit over 25,000 instead of the whole account reads
    several times too large. A strategy retries and publishes nothing; a key stores no return row
    (the harness's combine hands it two) and stays left out by name."""
    patches: list[Any] = (
        [patch("services.fx_rates.read_eur_rates", new=_no_fixing())] if coin == "EUR" else []
    )
    result, capture, _combine, _anchor, _writer = await _run(
        FakeDb(),
        _euro_venue("25000") if coin == "EUR" else _btc_venue("25000"),
        reader=AsyncMock(return_value=WITH_CLOSE if coin == "EUR" else WITHOUT_CLOSE),
        now=T_CUTOFF,
        key_mode=key_mode,
        more_patches=patches,
    )

    assert not [
        u for u in capture["upserts"] if u[0] in ("strategy_analytics", "csv_daily_returns")
    ], capture["upserts"]
    assert not [d for d in capture["deletes"] if d["table"] == "csv_daily_returns"]
    if key_mode:
        assert result.outcome == DispatchOutcome.DONE, result.error_message
        key_inputs = _key_inputs(capture)
        assert (key_inputs["anchor_usd"], key_inputs["anchor_null_reason"]) == (
            None, "native_unpriced"
        )
    else:
        assert result.outcome == DispatchOutcome.FAILED
        assert result.error_kind == "transient"
        assert result.error_message == (
            job_worker._EUR_FIXING_PENDING_MESSAGE
            if coin == "EUR"
            else job_worker._BTC_CLOSE_PENDING_MESSAGE
        )
