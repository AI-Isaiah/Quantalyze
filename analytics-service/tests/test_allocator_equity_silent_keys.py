"""293: which keys a book keeps when they go silent, and which keys it leaves out by name.

A connected key that returned nothing last night still holds its capital. Only a key the job
names as departed or exited may leave the book. And an account that holds exactly nothing and
never traded is left out by name; it must not hide the rest of the book. Every expected figure
is computed by hand from the fixture.
"""
from __future__ import annotations

from typing import Any

import pandas as pd
import pytest

from services.allocator_equity_compose import compose_allocator_equity
from services.external_flows import ExternalFlow
from tests.test_derive_allocator_equity_job import (
    _SC2_ALLOC,
    _build_ctx,
    _composed_payload,
    _patches,
    _persisted_ki_payload,
    _refusal_upserts,
    _run_gate,
    _sc2_book,
)

DAYS = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"]


def _series(days: list[str], values: list[float]) -> pd.Series:
    return pd.Series(values, index=days, dtype="float64")


def _old_key_silent(**kwargs: Any) -> dict[str, Any]:
    """OLD ends on day 3 at 110 USD (+10% that day). NEW starts on day 4 and ends on day 5 at
    44 USD (+10% that day, so 40 USD on day 4). They share no day."""
    return compose_allocator_equity(
        {"OLD": _series(DAYS[:3], [0.0, 0.0, 0.10]), "NEW": _series(DAYS[3:], [0.0, 0.10])},
        {"OLD": [], "NEW": []},
        {"OLD": 110.0, "NEW": 44.0},
        **kwargs,
    )


def test_a_connected_key_silent_before_a_new_key_starts_keeps_its_last_level() -> None:
    """D3. Two silent nights and a new account used to drop OLD: AUM read 44 instead of 154."""
    payload = _old_key_silent()

    assert payload["is_trustworthy"] is True
    assert [(p["date"], round(p["equity_usd"], 9)) for p in payload["curve"]] == [
        (DAYS[0], 100.0),
        (DAYS[1], 100.0),
        (DAYS[2], 110.0),
        (DAYS[3], 150.0),
        (DAYS[4], 154.0),
    ]
    assert {t["api_key_id"]: (t["level_usd"], t["priced_through"]) for t in payload["key_terminals"]} == {
        "NEW": (pytest.approx(44.0), DAYS[4]),
        "OLD": (pytest.approx(110.0), DAYS[2]),
    }
    # Day 4: OLD carries at 0% and NEW joins, so 0%. Day 5: 4 USD earned on 150 USD.
    assert {r["date"]: r["r"] for r in payload["returns"]} == {
        DAYS[1]: 0.0,
        DAYS[2]: pytest.approx(0.10),
        DAYS[3]: 0.0,
        DAYS[4]: pytest.approx(4.0 / 150.0),
    }
    # The carry is named, as it is when the two keys share a day.
    assert "stale_mark_carry" in payload["degrade_reasons"]
    assert "unclassified_rotation" not in payload["degrade_reasons"]


def test_the_same_key_leaves_the_book_when_the_job_names_it_departed() -> None:
    """The other half of the rule: a departed key's capital leaves, and is no loss."""
    payload = _old_key_silent(departed_end_by_key={"OLD": DAYS[2]})

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(44.0)
    assert [t["api_key_id"] for t in payload["key_terminals"]] == ["NEW"]
    assert payload["returns"][-1] == {"date": DAYS[4], "r": pytest.approx(0.10)}


def test_a_departed_and_a_silent_key_that_end_together_are_told_apart() -> None:
    """GONE and OLD both end on day 3. Only GONE leaves: 110 + 44 stay."""
    payload = compose_allocator_equity(
        {
            "GONE": _series(DAYS[:3], [0.0, 0.0, 0.0]),
            "OLD": _series(DAYS[:3], [0.0, 0.0, 0.10]),
            "NEW": _series(DAYS[3:], [0.0, 0.10]),
        },
        {"GONE": [], "OLD": [], "NEW": []},
        {"GONE": 500.0, "OLD": 110.0, "NEW": 44.0},
        departed_end_by_key={"GONE": DAYS[2]},
    )

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(154.0)
    assert [t["api_key_id"] for t in payload["key_terminals"]] == ["NEW", "OLD"]


async def _null_reason_for(
    balance: dict[str, Any],
    *,
    returns: pd.Series | None = None,
    flows: list[ExternalFlow] | None = None,
) -> Any:
    """The word a Binance key's derive stores, with the REAL equity reader over ``balance``."""
    from unittest.mock import AsyncMock, patch

    from services.job_worker import run_derive_broker_dailies_job

    ctx, capture = _build_ctx(
        key_row={"id": "key-eq", "exchange": "binance", "user_id": "alloc-owner"}, strategy_row=None
    )
    ctx.exchange.fetch_balance = AsyncMock(return_value=balance)
    patches = _patches(ctx, key_mode=True, returns=_no_returns() if returns is None else returns)
    with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patch(
        "services.ccxt_flows.ccxt_rows_to_dated_flows", new=lambda *a, **k: list(flows or [])
    ):
        await run_derive_broker_dailies_job(
            {"id": "j-key", "kind": "derive_broker_dailies", "api_key_id": "key-eq"}
        )
    payload = _persisted_ki_payload(capture)
    assert payload["anchor_usd"] is None
    return payload["anchor_null_reason"]


def _no_returns() -> pd.Series:
    return pd.Series([], index=pd.DatetimeIndex([]), dtype="float64")


def _wiped_out() -> pd.Series:
    """Funded on day 1, everything lost on day 2: one measured return."""
    return pd.Series([float("nan"), -1.0], index=pd.to_datetime(["2026-03-01", "2026-03-02"]))


EMPTY_WALLET = {"total": {"USDT": 0.0, "BTC": 0.0}}
EMPTY_OKX = {"data": [{"totalEq": "0", "upl": "0", "details": []}]}
DEPOSIT = [ExternalFlow(utc_day_iso="2026-03-01", usd_signed=10_000.0)]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("venue", "balance", "empty"),
    [
        pytest.param("binance", EMPTY_WALLET, True, id="binance_empty"),
        pytest.param("bybit", EMPTY_WALLET, True, id="bybit_empty"),
        pytest.param("okx", EMPTY_OKX, True, id="okx_empty"),
        # The reader answers None for these too. None of them is an empty account.
        pytest.param("binance", {"total": {"USDT": 0.0, "BTC": 2.0}}, False, id="only_btc"),
        pytest.param("binance", {"total": {"USDT": 0.0, "BTC": None}}, False, id="unreadable_coin"),
        pytest.param("binance", {}, False, id="no_total"),
        pytest.param("bybit", {"total": {"USDT": -50.0}}, False, id="debt"),
        pytest.param("okx", {"data": [{"totalEq": "-50", "upl": "0"}]}, False, id="okx_debt"),
        pytest.param("okx", {"data": []}, False, id="okx_no_reading"),
    ],
)
async def test_only_a_reading_of_exactly_nothing_proves_an_account_empty(
    venue: str, balance: dict[str, Any], empty: bool
) -> None:
    """D1. Every one of these readings has equity None, so None alone proves nothing. The proof is
    read once: it never carries over to the next account."""
    from unittest.mock import AsyncMock

    from services.exchange import (
        fetch_account_equity_and_upnl_usd,
        get_and_clear_last_account_empty,
    )

    exchange = AsyncMock()
    exchange.fetch_balance = AsyncMock(return_value=balance)
    exchange.private_get_account_balance = AsyncMock(return_value=balance)
    equity, *_rest = await fetch_account_equity_and_upnl_usd(exchange, venue)
    assert equity is None
    assert get_and_clear_last_account_empty() is empty
    assert get_and_clear_last_account_empty() is False


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("balance", "extra", "reason"),
    [
        pytest.param(EMPTY_WALLET, {}, "dust", id="never_funded"),
        # A coin the anchor does not price. BTC, which it does: the next test.
        pytest.param({"total": {"USDT": 0.0, "ETH": 2.0}}, {}, "balance_error", id="only_eth"),
        # Empty now, but it held money: the loss must keep showing as a problem.
        pytest.param(EMPTY_WALLET, {"returns": _wiped_out()}, "balance_error", id="wiped_out"),
        pytest.param(EMPTY_WALLET, {"flows": DEPOSIT}, "balance_error", id="funded_once"),
    ],
)
async def test_only_an_empty_account_that_never_held_money_is_dust(
    balance: dict[str, Any], extra: dict[str, Any], reason: str
) -> None:
    """D1. A new account nobody has funded is left out by name. Anything else that reads as no
    equity may be real money or a real loss, so it keeps blocking the book."""
    assert await _null_reason_for(balance, **extra) == reason


def _what_the_book_says(book: Any) -> str:
    """What the composed book tells its owner about key-A, which holds money. The page reads all
    three lists. "dust" is not an answer here: it says the account holds nothing."""
    refused = _refusal_upserts(book)
    if refused:
        return "held: " + refused[0][1]["payload"]["refusal"]
    payload = _composed_payload(book)
    if not payload["is_trustworthy"]:
        return "held: " + ",".join(payload["degrade_reasons"])
    for named in ("failing_key_exits", "unpriced_native_keys"):
        if any(entry["api_key_id"] == "key-A" for entry in payload.get(named, [])):
            return "named: " + named
    for entry in payload.get("key_omissions", []):
        if entry["api_key_id"] == "key-A" and entry["reason"] != "dust":
            return "named: " + entry["reason"]
    return "silent"


def _book_beside(*key_a_rows: dict[str, Any]) -> Any:
    """key-A with exactly these stored rows and no return day, beside a working key-B."""
    book = _sc2_book(
        a_status="connected", a_days=[], a_returns=False, a_inputs=False, b_return=0.01
    )
    book.rows["allocator_equity_derived"].extend(key_a_rows)
    return book


STORED_AS_EMPTY = {
    "allocator_id": _SC2_ALLOC,
    "kind": "key_inputs:key-A",
    "payload": {
        "flows": [], "anchor_usd": None, "anchor_null_reason": "dust",
        "anchor_asof": "2026-06-04", "venue": "binance",
    },
}
# 293: the account never counted, and this fixture's positions cannot be read.
NEW_UNREAD = "named: positions_unreadable"
NAMED = "named: failing_key_exits"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("venue", "coin", "price", "was_empty", "says"),
    [
        # The price is there: 2 x 50,000 USD are stored. The account waits for its first return day.
        pytest.param("binance", "BTC", "read", False, NEW_UNREAD, id="btc_priced"),
        # Nothing was ever stored for the key.
        pytest.param("binance", "BTC", "down", False, "held: compose_incomplete", id="btc_down_new"),
        pytest.param("binance", "EUR", "down", False, "held: compose_incomplete", id="eur_down_new"),
        pytest.param("binance", "BTC", "missing", False, NAMED, id="btc_missing_new"),
        # It was empty at the last good derive, and money arrived since.
        pytest.param("binance", "BTC", "down", True, NAMED, id="btc_down_was_empty"),
        pytest.param("bybit", "BTC", "down", True, NAMED, id="bybit_btc_down_was_empty"),
        pytest.param("binance", "EUR", "down", True, NAMED, id="eur_down_was_empty"),
        pytest.param("bybit", "EUR", "down", True, NAMED, id="bybit_eur_down_was_empty"),
        pytest.param("binance", "BTC", "missing", True, NAMED, id="btc_missing_was_empty"),
        pytest.param(
            "bybit", "BTC", "missing", True, "named: unpriced_native_keys", id="bybit_btc_missing_was_empty"
        ),
        # Before 06:00Z a late close is waited for.
        pytest.param("binance", "BTC", "waited_for", True, NAMED, id="btc_waited_for_was_empty"),
        # The deposit itself has no price, so the derive refuses.
        pytest.param("binance", "ETH", "deposit_unpriced", True, NAMED, id="deposit_unpriced_was_empty"),
        # The derive stores balance_error over the old row.
        pytest.param("binance", "ETH", "read", True, NEW_UNREAD, id="eth_was_empty"),
    ],
)
async def test_an_account_that_holds_money_never_leaves_the_book_in_silence(
    venue: str, coin: str, price: str, was_empty: bool, says: str
) -> None:
    """The dispatcher runs the derive over the REAL equity reader, and the book is then composed from
    exactly the rows it stored. The book is held, or it names the account."""
    from datetime import datetime, timezone
    from unittest.mock import AsyncMock, MagicMock, patch

    from services.benchmark import BtcClosesReadError
    from services.fx_rates import FxFixingsReadError
    from services.job_worker import dispatch
    from services.nav_twr import NavReconstructionError

    book = _book_beside(*([STORED_AS_EMPTY] if was_empty else []))
    ctx, capture = _build_ctx(
        key_row={"id": "key-A", "exchange": venue, "user_id": _SC2_ALLOC}, strategy_row=None
    )
    ctx.exchange.fetch_balance = AsyncMock(return_value={"total": {"USDT": 0.0, coin: 2.0}})
    plain_table = ctx.supabase.table.side_effect

    def _select(*cols: str) -> Any:
        read = book.table("allocator_equity_derived").select(*cols)

        def _answer(pick: Any) -> Any:
            query = MagicMock()
            query.limit.return_value = query
            query.execute.side_effect = lambda: MagicMock(data=pick(read.execute().data))
            return query

        read.maybe_single = lambda: _answer(lambda rows: next(iter(rows), None))
        read.in_ = lambda col, values: _answer(lambda rows: [r for r in rows if r[col] in values])
        return read

    def _table(name: str) -> Any:
        table = plain_table(name)
        if name == "allocator_equity_derived":
            table.select.side_effect = _select
        return table

    ctx.supabase.table.side_effect = _table
    hour = 0 if price == "waited_for" else 6
    now = datetime(2026, 6, 6, hour, 10, tzinfo=timezone.utc)
    late = price in ("missing", "waited_for")
    closes = pd.Series([50_000.0], index=pd.DatetimeIndex(["2026-06-04" if late else "2026-06-05"]))
    down = price == "down"
    flows = MagicMock(
        return_value=[],
        side_effect=NavReconstructionError("no price") if price == "deposit_unpriced" else None,
    )
    patches = _patches(ctx, key_mode=True, returns=_no_returns())
    with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patch(
        "services.job_worker.get_supabase", return_value=ctx.supabase
    ), patch("services.job_worker._utc_now", new=lambda: now), patch(
        "services.job_worker.read_stored_mark", new=lambda *a, **k: None
    ), patch(
        "services.benchmark.read_btc_closes",
        new=AsyncMock(return_value=closes, side_effect=BtcClosesReadError("down") if down else None),
    ), patch("services.job_worker._land_latest_switch_close", new=AsyncMock()), patch(
        "services.fx_rates.read_eur_rates", new=AsyncMock(side_effect=FxFixingsReadError("down"))
    ), patch("services.ccxt_flows.ccxt_rows_to_dated_flows", new=flows), patch(
        "services.job_worker.fetch_bybit_unified_flows", new=AsyncMock(return_value=([], []))
    ), patch("services.funding_fetch.fetch_funding_bybit", new=AsyncMock(return_value=[])):
        await dispatch({"id": "j-key", "kind": "derive_broker_dailies", "api_key_id": "key-A"})
    stored = [u[1] for u in capture["upserts"] if u[0] == "allocator_equity_derived"]
    if (coin, price) == ("BTC", "read"):
        assert [row["payload"]["anchor_usd"] for row in stored if row["kind"] == "key_inputs:key-A"] == [
            pytest.approx(100_000.0)
        ]
    kinds = {row["kind"] for row in stored}
    kept = [r for r in book.rows["allocator_equity_derived"] if r["kind"] not in kinds]
    book.rows["allocator_equity_derived"] = kept + stored

    await _run_gate(book, _SC2_ALLOC)
    assert _what_the_book_says(book) == says


NOT_COUNTED = ("native_unpriced", "named: unpriced_native_keys")
ETH = {"wallet": {"USDT": 50.0, "ETH": 2.0}, "tickers": {"ETH": 3000.0}}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("venue", "account", "history", "flow", "expected"),
    [
        # Nothing else is there: it is dust, and may stay unsaid.
        pytest.param("binance", {"wallet": {"USDT": 50.0}}, None, 50.0, ("dust", "silent"), id="fifty_dollars"),
        pytest.param(
            "binance", {"wallet": {"USDT": 50.0, "BNB": 0.01}, "tickers": {"BNB": 300.0}}, None, 0.0,
            ("dust", "silent"), id="beside_three_dollars_of_bnb",
        ),
        pytest.param("binance", ETH, None, 0.0, NOT_COUNTED, id="beside_two_eth"),
        pytest.param(
            "binance", {"wallet": {"USDT": 50.0, "ODD": 2.0}, "ticker_fails": {"ODD"}}, None, 0.0,
            NOT_COUNTED, id="beside_a_coin_with_no_ticker",
        ),
        pytest.param(
            "bybit", {**ETH, "account_info": {"unifiedMarginStatus": 5, "marginMode": "ISOLATED_MARGIN"}},
            None, 0.0, NOT_COUNTED, id="in_a_mode_the_mark_refuses",
        ),
        # 100,000 USD came in, no return day, and 50 are left: the rest is in a wallet we do not read.
        pytest.param("binance", {"wallet": {"USDT": 50.0}}, None, 100_000.0, NOT_COUNTED, id="moved_away"),
        # A mark or a single return day is no history: the book reads stored returns only.
        pytest.param("binance", ETH, "mark", 0.0, NOT_COUNTED, id="a_mark_and_no_return"),
        pytest.param("binance", ETH, "one_day", 0.0, NOT_COUNTED, id="one_return_day_never_stored"),
        # With stored returns the book is held, as before: naming the key would drop its past.
        pytest.param("binance", ETH, "stored", 0.0, ("dust", "held: dropped_key"), id="stored_returns"),
    ],
)
async def test_a_small_balance_is_dust_only_when_nothing_says_the_account_holds_more(
    venue: str, account: dict[str, Any], history: str | None, flow: float, expected: tuple[str, str]
) -> None:
    """The anchor reads 50 USD in every case: it counts stable coins, BTC and euro only."""
    from datetime import timedelta
    from unittest.mock import MagicMock, patch

    from services.nav_marks import write_nav_mark
    from tests.test_nav_marks_l4_read import _MAKE, KEY, T_0010, FakeDb, _derive

    reason, says = expected
    meta = {"used_heuristic_capital": False, "series_completeness": "fill_derived_unproven"}
    series = _wiped_out() if history == "one_day" else _no_returns()
    deposit = [ExternalFlow(utc_day_iso="2026-02-27", usd_signed=flow)] if flow else []
    db = FakeDb()

    async def _night(nights_ago: int, usdt: float, held: dict[str, Any]) -> dict[str, Any]:
        _result, capture, _combine = await _derive(
            db,
            _MAKE[venue](**{"positions": [], **held}),
            venue=venue,
            derive_usdt=usdt,
            now=T_0010 - timedelta(days=nights_ago),
            extra_patches=extra,
        )
        return capture

    extra = [
        patch(
            "services.broker_dailies.combine_realized_and_funding",
            new=MagicMock(return_value=(series, meta)),
        ),
        patch("services.ccxt_flows.ccxt_rows_to_dated_flows", new=lambda *a, **k: list(deposit)),
        patch("services.job_worker._has_stored_return", new=lambda *a: history == "stored"),
        patch("services.job_worker.write_nav_mark", new=write_nav_mark),  # conftest replaces it
    ]
    if history == "mark":
        await _night(1, 10_000.0, {"wallet": {"USDT": 10_000.0}})
        assert len(db.marks) == 1
    capture = await _night(0, 50.0, account)
    assert not [u for u in capture["upserts"] if u[0] == "csv_daily_returns"]
    payload = next(
        u[1]["payload"] for u in capture["upserts"]
        if u[0] == "allocator_equity_derived" and u[1]["kind"] == "key_inputs:" + KEY
    )
    assert (payload["anchor_usd"], payload["anchor_null_reason"]) == (None, reason)
    book = _book_beside({**STORED_AS_EMPTY, "payload": payload})
    if history == "stored":
        book.rows["csv_daily_returns"] += [
            {"api_key_id": "key-A", "allocator_id": _SC2_ALLOC, "date": f"2026-06-0{n}", "daily_return": 0.0}
            for n in (1, 2, 3)
        ]
    await _run_gate(book, _SC2_ALLOC)
    assert _what_the_book_says(book).startswith(says)


@pytest.mark.asyncio
async def test_a_new_account_valued_once_and_refused_since_stays_named() -> None:
    """293: the older valuation stands in for tonight's, with its own old time. The reason is
    tonight's, so the account is named, not the book withheld."""
    from datetime import timedelta
    from unittest.mock import MagicMock, patch

    from services.nav_marks import write_nav_mark
    from tests.test_nav_marks_l4_read import _MAKE, KEY, T_0010, FakeDb, _derive

    db = FakeDb()
    meta = {"used_heuristic_capital": False, "series_completeness": "fill_derived_unproven"}
    extra = [
        patch(
            "services.broker_dailies.combine_realized_and_funding",
            new=MagicMock(return_value=(_no_returns(), meta)),
        ),
        patch("services.job_worker.write_nav_mark", new=write_nav_mark),  # conftest replaces it
    ]
    capture: dict[str, Any] = {}
    for nights_ago, wallet in [(1, {"USDT": 10_000.0}), (0, {"USDT": 10_000.0, "ETH": 2.0})]:
        _result, capture, _combine = await _derive(
            db,
            _MAKE["binance"](positions=[], wallet=wallet, tickers={"ETH": 3000.0}),
            venue="binance",
            derive_usdt=10_000.0,
            now=T_0010 - timedelta(days=nights_ago),
            extra_patches=extra,
        )
    payload = next(
        u[1]["payload"] for u in capture["upserts"]
        if u[0] == "allocator_equity_derived" and u[1]["kind"] == "key_inputs:" + KEY
    )
    assert payload["anchor_asof"] == next(iter(db.marks.values()))["marked_at"]

    book = _book_beside({**STORED_AS_EMPTY, "payload": payload})
    await _run_gate(book, _SC2_ALLOC)
    assert _what_the_book_says(book) == "named: wallet_basis_mismatch"


@pytest.mark.asyncio
async def test_money_in_the_binance_futures_wallet_is_no_empty_account() -> None:
    """D1 beside 309: the proof covers the futures wallet too, also for a coin nobody prices."""
    from unittest.mock import AsyncMock

    from services.exchange import (
        fetch_account_equity_and_upnl_usd,
        get_and_clear_last_account_empty,
    )

    exchange = AsyncMock()
    exchange.id = "binance"
    exchange.fetch_balance = AsyncMock(return_value=EMPTY_WALLET)
    exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[{"asset": "ETH", "balance": "5"}])
    equity, *_rest = await fetch_account_equity_and_upnl_usd(exchange, "binance")
    assert equity is None
    assert get_and_clear_last_account_empty() is False


@pytest.mark.asyncio
@pytest.mark.parametrize("empty_total", [{"USDT": 0.0, "BTC": 0.0}, {}], ids=["zeros", "no_coins"])
@pytest.mark.parametrize("failed", ["none", "trades", "flows"])
async def test_an_empty_wallet_whose_trades_or_flows_could_not_be_read_is_never_dust(
    failed: str, empty_total: dict[str, float]
) -> None:
    """D1. "No flow and no return day" is a proof only when both reads worked. A failed one ends the
    derive before it stores any inputs for the key, so no word is stored and the book stays held."""
    import asyncio
    from unittest.mock import AsyncMock, patch

    from services.job_worker import run_derive_broker_dailies_job

    ctx, capture = _build_ctx(
        key_row={"id": "key-eq", "exchange": "binance", "user_id": "alloc-owner"}, strategy_row=None
    )
    ctx.exchange.fetch_balance = AsyncMock(return_value={"total": empty_total})
    patches = _patches(ctx, key_mode=True, returns=_no_returns())
    flags = {"daily_pnl_truncated_binance": True} if failed == "trades" else {}
    transfers = AsyncMock(
        side_effect=asyncio.TimeoutError() if failed == "flows" else None, return_value=[]
    )
    with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patch(
        "services.job_worker.get_and_clear_last_dq_flags", return_value=flags
    ), patch("services.ccxt_flow_fetch.fetch_ccxt_transfers", new=transfers):
        result = await run_derive_broker_dailies_job(
            {"id": "j-key", "kind": "derive_broker_dailies", "api_key_id": "key-eq"}
        )
    if failed == "none":
        assert _persisted_ki_payload(capture)["anchor_null_reason"] == "dust"
        return
    assert result.outcome.name == "FAILED"
    assert "dust" not in repr(capture["upserts"])
    assert "key_inputs:key-eq" not in repr(capture["upserts"])


@pytest.mark.asyncio
async def test_an_empty_second_key_no_longer_hides_the_book() -> None:
    """D1, end to end over the word the writer stores: the book is the other key's, and the empty
    key is named."""
    reason = await _null_reason_for(EMPTY_WALLET)
    payload = compose_allocator_equity(
        {"A": _series(DAYS[:3], [0.0, 0.0, 0.10])},
        {"A": [], "EMPTY": []},
        {"A": 110.0, "EMPTY": None},
        {"EMPTY": reason},
    )

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(110.0)
    assert payload["key_omissions"] == [{"api_key_id": "EMPTY", "reason": "dust"}]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("balance", "reason"),
    [
        pytest.param({"USDC": 0.0}, "dust", id="cash_read_as_nothing"),
        # The equity map reads a missing field as 0.0, so 0.0 alone is not a reading.
        pytest.param({}, "nonpositive", id="cash_not_in_the_answer"),
    ],
)
async def test_a_deribit_account_is_empty_only_when_every_cash_balance_was_read(
    balance: dict[str, float], reason: str
) -> None:
    from unittest.mock import AsyncMock, MagicMock

    from services.deribit_ingest import DeribitNativeAccountState
    from services.job_worker import run_derive_broker_dailies_job
    from tests.test_mtm_single_key import _apply, _base_patches, _ctx, _ledger_meta, _report

    ctx, capture = _ctx(strategy_row=None, key_mode=True)
    state = DeribitNativeAccountState(
        native_equity={"USDC": 0.0},
        native_upnl={"USDC": 0.0},
        collapsed_equity_usd=0.0,
        collapsed_upnl_usd=0.0,
        balance_error=False,
        upnl_unreadable=False,
        native_options_value={},
        native_balance=balance,
    )
    patches = _base_patches(
        ctx,
        key_mode=True,
        ledger_mock=AsyncMock(return_value=(MagicMock(), _report(has_option_activity=False))),
        combine_mock=MagicMock(return_value=(_no_returns(), _ledger_meta())),
        state_spy=AsyncMock(return_value=state),
    )
    with _apply(patches):
        await run_derive_broker_dailies_job(
            {"id": "j-drb", "kind": "derive_broker_dailies", "api_key_id": "key-drb"}
        )
    assert _persisted_ki_payload(capture)["anchor_null_reason"] == reason


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("balance", "reason"),
    [
        pytest.param(0.0, "dust", id="nothing_in_it"),
        pytest.param(500.0, "nonpositive", id="an_open_loss_ate_the_balance"),
    ],
)
async def test_an_mt5_account_is_empty_only_when_its_balance_is_nothing_too(
    monkeypatch: pytest.MonkeyPatch, balance: float, reason: str
) -> None:
    from unittest.mock import AsyncMock, patch

    import services.mt5_concurrency as mt5_conc
    from services.job_worker import run_derive_broker_dailies_job
    from tests.test_mt5_derive_branch import (
        _apply,
        _build_ctx as _mt5_build_ctx,
        _FakeMt5Transport,
    )

    monkeypatch.setenv("MT5_ENABLED", "true")
    ctx, capture = _mt5_build_ctx(
        _FakeMt5Transport(
            account={"equity": 0.0, "balance": balance, "currency": "USD", "login": 123456},
            deals=[],
        )
    )
    ctx.strategy_row = None
    mt5_conc.reset_terminal_state_for_tests()
    try:
        with _apply([
            patch("services.job_worker._allocator_key_preflight", new=AsyncMock(return_value=ctx)),
            patch("services.job_worker.aclose_exchange", new=AsyncMock()),
            patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        ]):
            await run_derive_broker_dailies_job(
                {"id": "j-mt5", "kind": "derive_broker_dailies", "api_key_id": "key-mt5"}
            )
    finally:
        mt5_conc.reset_terminal_state_for_tests()
    assert _persisted_ki_payload(capture)["anchor_null_reason"] == reason
