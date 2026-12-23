"""Tests for analytics-service/services/allocator_positions.py (Phase 06, Plan 02).

Covers INGEST-03 (worker contract), INGEST-04 (idempotent upsert), and
INGEST-05 (error UX surfacing). Nine required tests per the plan:

  1. test_fetch_allocator_holdings_returns_both_types
  2. test_idempotent_upsert
  3. test_error_status_mapping                       (INGEST-05 core)
  4. test_stablecoin_mark_price_is_one               (D-16 / RESEARCH §1)
  5. test_partial_success_emits_warnings             (complete_with_warnings — Q2)
  6. test_raw_payload_cap_4kb                        (D-02 size cap)
  7. test_deribit_balance_per_currency_shape         (f3 Path B deferral)
  8. test_run_poll_allocator_positions_job_emits_sync_completed_audit_on_done (f7)
  9. test_run_poll_allocator_positions_job_auth_error_sets_revoked

Tests mock the CCXT exchange at the instance level and the Supabase
client via MagicMock — no network, no database. The handler-level
tests (8, 9) patch `services.job_worker` entry points directly so we
exercise the full preflight → fetch → persist → audit path without
needing a real KEK or live api_keys row.
"""
from __future__ import annotations

import asyncio
import json
import re
from unittest.mock import AsyncMock, MagicMock, patch

import ccxt.async_support as ccxt
import pytest

from services.allocator_positions import (  # noqa: E402
    HOLDINGS_CONFLICT_TARGET,
    _map_exception_to_sync_status,
    fetch_allocator_holdings,
    persist_allocator_holdings,
)


ALLOCATOR_ID = "00000000-0000-0000-0000-0000000000aa"
API_KEY_ID = "00000000-0000-0000-0000-000000000001"
TODAY = "2026-04-19"


# ---------------------------------------------------------------------------
# Test 1 — both spot and derivative rows returned in one list
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_fetch_allocator_holdings_returns_both_types(monkeypatch):
    """D-01: each sync emits BOTH spot (from fetch_balance) AND derivative
    (from fetch_positions) rows in a single flat list. Stablecoin (USDT)
    must be priced 1.0 WITHOUT a fetch_tickers call for that symbol."""
    mock_exchange = AsyncMock()
    mock_exchange.id = "binance"
    mock_exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    mock_exchange.fetch_balance = AsyncMock(return_value={
        "total": {"BTC": 0.5, "ETH": 2.0, "USDT": 1000.0},
    })
    # fetch_tickers called once with the non-stablecoin symbol list
    mock_exchange.fetch_tickers = AsyncMock(return_value={
        "BTC/USDT": {"last": 50000.0},
        "ETH/USDT": {"last": 3000.0},
    })

    # Patch fetch_positions at the allocator_positions module scope (not
    # at services.positions) because allocator_positions imports it once
    # at module load — monkeypatching the original binding doesn't catch
    # the re-exported reference.
    from services import allocator_positions as ap

    async def _fake_fetch_positions(exchange_name, exchange):
        return [
            {
                "symbol": "BTCUSDT",
                "side": "long",
                "size_base": 0.1,
                "size_usd": 6000.0,
                "entry_price": 59000.0,
                "mark_price": 61000.0,
                "unrealized_pnl": 200.0,
                "exchange": "binance",
            },
        ]

    monkeypatch.setattr(ap, "fetch_positions", _fake_fetch_positions)

    rows, warning = await fetch_allocator_holdings("binance", mock_exchange)

    assert warning is None
    spot = [r for r in rows if r["holding_type"] == "spot"]
    deriv = [r for r in rows if r["holding_type"] == "derivative"]
    assert len(spot) >= 2, f"expected >=2 spot rows, got {spot}"
    assert len(deriv) >= 1, f"expected >=1 derivative row, got {deriv}"

    # USDT row must have mark_price=1.0 — asserted independently of ticker map
    usdt_row = next((r for r in spot if r["symbol"] == "USDT"), None)
    assert usdt_row is not None, "expected a USDT spot row"
    assert usdt_row["mark_price"] == 1.0
    # fetch_tickers was called exactly once (bulk) and the USDT/USDT
    # pair is NOT in the requested symbol list (stablecoin skip).
    assert mock_exchange.fetch_tickers.await_count == 1
    call = mock_exchange.fetch_tickers.await_args
    requested = call.args[0] if call.args else []
    assert "USDT/USDT" not in requested, requested

    # Derivative row shape: D-06 — cost_basis_usd = entry_price * abs(qty)
    d = deriv[0]
    assert d["symbol"] == "BTCUSDT"
    assert d["cost_basis_usd"] == pytest.approx(59000.0 * 0.1)
    assert d["entry_price"] == 59000.0


# ---------------------------------------------------------------------------
# Test 2 — idempotent upsert using the INGEST-04 conflict key
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_idempotent_upsert(api_key_row_factory):
    """INGEST-04 / SC5: re-running persist with identical rows must use
    `on_conflict="allocator_id,venue,symbol,asof,api_key_id"` (170.4 D-10: the
    unique key is per key) and produce the same
    row count. Idempotency is enforced by the DB constraint; the test
    asserts the client call shape."""
    rows = [
        {
            "venue": "binance",
            "symbol": "BTC",
            "holding_type": "spot",
            "side": "flat",
            "quantity": 0.5,
            "value_usd": 30000.0,
            "entry_price": None,
            "mark_price": 60000.0,
            "unrealized_pnl_usd": None,
            "cost_basis_usd": None,
            "raw_payload": {"asset": "BTC", "total": 0.5, "mark_price": 60000.0},
        },
        {
            "venue": "binance",
            "symbol": "BTCUSDT",
            "holding_type": "derivative",
            "side": "long",
            "quantity": 0.1,
            "value_usd": 6000.0,
            "entry_price": 59000.0,
            "mark_price": 61000.0,
            "unrealized_pnl_usd": 200.0,
            "cost_basis_usd": 5900.0,
            "raw_payload": {"symbol": "BTCUSDT"},
        },
    ]

    mock_supabase = MagicMock()
    mock_table = MagicMock()
    mock_upsert = MagicMock()
    mock_upsert.execute.return_value = MagicMock(data=rows)
    mock_table.upsert.return_value = mock_upsert
    mock_supabase.table.return_value = mock_table

    count_1 = await persist_allocator_holdings(
        mock_supabase, rows, ALLOCATOR_ID, API_KEY_ID, TODAY
    )
    count_2 = await persist_allocator_holdings(
        mock_supabase, rows, ALLOCATOR_ID, API_KEY_ID, TODAY
    )

    assert count_1 == 2
    assert count_2 == 2  # same shape, same count

    # The client must use the allocator-holdings table
    mock_supabase.table.assert_called_with("allocator_holdings")
    # The conflict target must be exactly the per-key tuple (INGEST-04 widened by D-10).
    # Each persist makes exactly one upsert call, on the per-key target.
    assert mock_table.upsert.call_count == 2
    for call in mock_table.upsert.call_args_list:
        kwargs = call.kwargs
        assert kwargs.get("on_conflict") == HOLDINGS_CONFLICT_TARGET

    # allocator_id / api_key_id / asof are stamped on every row
    first_payload = mock_table.upsert.call_args_list[0].args[0]
    for r in first_payload:
        assert r["allocator_id"] == ALLOCATOR_ID
        assert r["api_key_id"] == API_KEY_ID
        assert r["asof"] == TODAY


# ---------------------------------------------------------------------------
# Test 3 — exception → sync_status mapping (INGEST-05)
# ---------------------------------------------------------------------------


def test_error_status_mapping():
    """INGEST-05 / D-07: CCXT exceptions map to api_keys.sync_status values."""
    cases: list[tuple[Exception, str]] = [
        (ccxt.AuthenticationError("401"), "revoked"),
        (ccxt.PermissionDenied("403"), "revoked"),
        (ccxt.RateLimitExceeded("429"), "rate_limited"),
        (ccxt.NetworkError("timeout"), "error"),
        (ccxt.ExchangeNotAvailable("down"), "error"),
        (Exception("boom"), "error"),
    ]
    for exc, expected in cases:
        got = _map_exception_to_sync_status(exc)
        assert got == expected, f"{type(exc).__name__} → got {got!r}, expected {expected!r}"


# ---------------------------------------------------------------------------
# Test 4 — stablecoin skip (no ticker call, mark_price=1.0)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_stablecoin_mark_price_is_one(monkeypatch):
    """If the balance is entirely stablecoins, we emit rows with
    mark_price=1.0 without ever calling fetch_tickers (RESEARCH §1 — lower
    API cost, no rate-limit bleed)."""
    mock_exchange = AsyncMock()
    mock_exchange.id = "binance"
    mock_exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    mock_exchange.fetch_balance = AsyncMock(return_value={
        "total": {"USDT": 500.0, "USDC": 250.0, "DAI": 100.0},
    })

    # If this is called, the test fails.
    def _fail(*_a, **_kw):
        raise AssertionError("fetch_tickers should NOT be called for stablecoin-only balance")

    mock_exchange.fetch_tickers = AsyncMock(side_effect=_fail)
    mock_exchange.fetch_ticker = AsyncMock(side_effect=_fail)

    # Patch fetch_positions to return empty so we only exercise the spot path
    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    rows, _warning = await fetch_allocator_holdings("binance", mock_exchange)
    stable_rows = {r["symbol"] for r in rows if r["holding_type"] == "spot"}
    assert stable_rows == {"USDT", "USDC", "DAI"}
    for r in rows:
        if r["holding_type"] == "spot":
            assert r["mark_price"] == 1.0, r

    mock_exchange.fetch_tickers.assert_not_called()
    mock_exchange.fetch_ticker.assert_not_called()


# ---------------------------------------------------------------------------
# Test 5 — partial success (spot OK, positions down) emits warning
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_partial_success_emits_warnings(monkeypatch):
    """RESEARCH Q2: if fetch_balance succeeds and fetch_positions raises
    a non-auth non-429 exception, we persist spot and return a warning
    string. The handler surfaces this as sync_status='complete_with_warnings'.

    151 review CR-03 — the ORACLE MOVED. This test used to assert the venue's
    exception text ("down") appeared in the warning, i.e. it PINNED the leak:
    `warning` is written to `api_keys.sync_error`, which AllocatorSyncStatus
    renders VERBATIM, so echoing `str(exc)` put raw Python in front of an
    allocator (the PROD "'Mt5Session' object has no attribute 'fetch_balance'"
    class). The partial-success CONTRACT — spot persists, derivatives don't, a
    warning is raised — is unchanged and still asserted below; only the string's
    audience changed."""
    mock_exchange = AsyncMock()
    mock_exchange.id = "binance"
    mock_exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    mock_exchange.fetch_balance = AsyncMock(return_value={
        "total": {"USDT": 500.0},
    })
    mock_exchange.fetch_tickers = AsyncMock(return_value={})

    from services import allocator_positions as ap

    async def _down(*_a, **_kw):
        raise ccxt.ExchangeNotAvailable("down")

    monkeypatch.setattr(ap, "fetch_positions", _down)

    rows, warning = await fetch_allocator_holdings("binance", mock_exchange)
    assert warning is not None
    # END-USER copy, not the exception: names the venue in product casing, says
    # what happened and what happens next, and carries none of the venue's own
    # error text.
    assert warning == (
        "Couldn't read open positions from Binance — spot balances synced and "
        "positions will retry automatically."
    )
    assert "down" not in warning
    # Spot row persisted even though derivative side failed
    assert any(r["holding_type"] == "spot" and r["symbol"] == "USDT" for r in rows)
    # Zero derivative rows (the fetch raised)
    assert all(r["holding_type"] != "derivative" for r in rows)


# ---------------------------------------------------------------------------
# Test 5b — 151 review E1: the ccxt SPOT arm cannot leak raw Python either
#
# WHY (Rule 9 — intent): `warning` and `AllocatorHoldingsSyncTransientError`'s
# message BOTH land in `api_keys.sync_error`, which `AllocatorSyncStatus`
# renders VERBATIM — there is no frontend translation layer. The derivative arm
# was hardened for that (test 5 above); the spot arm was not, so a malformed
# venue payload (`KeyError('total')`, a `TypeError` in the ticker merge) reached
# the handler's generic `except Exception`, whose `classify_exception`
# fall-through stamps `str(exc)[:500]`. That is the PROD defect class —
# "'Mt5Session' object has no attribute 'fetch_balance'" shown to a user — and
# it was still live for binance/bybit/okx/deribit.
#
# The oracle is the PROPERTY, not the sentence: the exception's own text must
# not appear in what the user is shown, and the two ccxt families the HANDLER
# classifies deliberately (auth → 'revoked', 429 → its own `_stamp_429` arm)
# must still arrive at the handler as themselves.
# ---------------------------------------------------------------------------


def _spot_only_exchange(raiser):
    """A ccxt-shaped mock whose fetch_balance raises `raiser()`."""
    mock_exchange = AsyncMock()
    mock_exchange.id = "binance"
    mock_exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    mock_exchange.fetch_balance = AsyncMock(side_effect=raiser)
    mock_exchange.fetch_tickers = AsyncMock(return_value={})
    return mock_exchange


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "exc",
    [
        KeyError("total"),
        TypeError("'NoneType' object is not subscriptable"),
        ccxt.ExchangeNotAvailable("binance GET /api/v3/account 503 <html>maintenance</html>"),
        AttributeError("'Mt5Session' object has no attribute 'fetch_balance'"),
    ],
    ids=["keyerror", "typeerror", "ccxt-exchange-error", "attributeerror"],
)
async def test_spot_fetch_failure_surfaces_end_user_copy_not_python(monkeypatch, exc):
    """A malformed/unavailable venue payload on the SPOT read reaches the caller
    as fixed end-user copy — never the exception's own text."""
    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    def _raise(*_a, **_kw):
        raise exc

    with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as caught:
        await fetch_allocator_holdings("binance", _spot_only_exchange(_raise))

    shown = str(caught.value)
    assert shown == (
        "Couldn't read balances from Binance — sync will retry automatically."
    )
    # The PROPERTY: none of the exception's own text survives into user copy.
    for token in ("total", "NoneType", "maintenance", "Mt5Session", "attribute"):
        if token in str(exc):
            assert token not in shown, f"raw exception text {token!r} leaked into {shown!r}"
    # The diagnosis is not lost — it survives in the exception chain for Sentry.
    assert caught.value.__cause__ is exc


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "exc_factory",
    [
        lambda: ccxt.AuthenticationError("401 invalid api key"),
        lambda: ccxt.PermissionDenied("403 forbidden"),
        lambda: ccxt.RateLimitExceeded("429 too many requests"),
    ],
    ids=["auth", "permission", "ratelimit"],
)
async def test_spot_fetch_reraises_the_handler_classified_ccxt_types(
    monkeypatch, exc_factory
):
    """The three types the HANDLER has dedicated arms for must still arrive as
    themselves: swallowing them into the transient copy would turn a revoked key
    into an endlessly retrying 'error' and would skip `_stamp_429` entirely."""
    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)
    expected = exc_factory()

    def _raise(*_a, **_kw):
        raise expected

    with pytest.raises(type(expected)):
        await fetch_allocator_holdings("binance", _spot_only_exchange(_raise))


# ---------------------------------------------------------------------------
# Test 5c (review [2] H1) — the wrapper must not DOWNGRADE a permanent failure
#
# WHY (Rule 9 — intent): the wrapper added in 5b re-raised a hand-written list
# of three ccxt types, copied from `_map_exception_to_sync_status`. That is a
# DIFFERENT classifier from the one that decides retry disposition
# (`job_worker.classify_exception`), and it misses two permanent families:
#
#   * an egress GEO-BLOCK — Binance's regional refusal arrives as
#     `ccxt.ExchangeNotAvailable`, and `is_geo_blocked` intercepts it BEFORE
#     the ccxt hierarchy precisely because no ccxt type identifies it;
#   * `ccxt.BadRequest`.
#
# Downgraded to transient, each buys the full 30s→6h retry ladder plus the
# daily cron re-enqueue against a host that will never answer from this region,
# and the operator-actionable sync_error ("move region or proxy") is replaced
# by "sync will retry automatically" — a promise that cannot be kept. The
# handler's transient arm hardcodes error_kind='transient' and never walks the
# `raise ... from exc` chain, so the downgrade is FINAL.
#
# The oracle is the EQUIVALENCE, not a list: whatever `classify_exception`
# calls permanent must arrive at the handler unwrapped; everything else must
# arrive as fixed copy. Stated that way the test cannot go stale when the
# classifier grows a family — see test 5d for the coupling itself.
# ---------------------------------------------------------------------------

# str() bodies are the real ccxt shapes — `is_geo_blocked` is SIGNATURE-based,
# so a synthetic message would test nothing.
_BINANCE_451 = (
    "binance GET https://api.binance.com/api/v3/account 451 "
    '{"code":0,"msg":"Service unavailable from a restricted location according '
    'to b. Eligibility in https://www.binance.com/en/terms"}'
)
_BYBIT_CLOUDFRONT_403 = (
    "bybit GET https://api.bybit.com/v5/account/wallet-balance 403 "
    "<HTML><HEAD>The Amazon CloudFront distribution is configured to block "
    "access from your country.</HEAD></HTML>"
)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "exc_factory",
    [
        pytest.param(
            lambda: ccxt.ExchangeNotAvailable(_BINANCE_451), id="geo-block-binance-451"
        ),
        pytest.param(
            lambda: ccxt.RateLimitExceeded(_BYBIT_CLOUDFRONT_403),
            id="geo-block-bybit-cloudfront",
        ),
        pytest.param(
            lambda: ccxt.BadRequest('binance {"code":-1121,"msg":"Invalid symbol."}'),
            id="ccxt-badrequest",
        ),
        pytest.param(
            lambda: ccxt.AuthenticationError("401 invalid api key"), id="auth"
        ),
        pytest.param(lambda: ccxt.PermissionDenied("403 forbidden"), id="permission"),
        pytest.param(
            lambda: ccxt.RateLimitExceeded("429 too many requests"), id="ratelimit"
        ),
        pytest.param(
            lambda: ccxt.ExchangeNotAvailable("binance 503 <html>maintenance</html>"),
            id="retryable-maintenance",
        ),
        pytest.param(lambda: ccxt.NetworkError("connection reset"), id="retryable-net"),
        pytest.param(lambda: KeyError("total"), id="retryable-malformed-payload"),
        pytest.param(
            lambda: AttributeError("'Mt5Session' object has no attribute 'fetch_balance'"),
            id="retryable-attributeerror",
        ),
    ],
)
@pytest.mark.parametrize("arm", ["spot", "derivative"])
async def test_permanent_failures_reach_the_handler_unwrapped(
    monkeypatch, exc_factory, arm
):
    """EQUIVALENCE ORACLE: wrap ⇔ the classifier would retry it.

    Both fetch arms are held to it. The derivative arm's partial-success posture
    (persist spot, warn, complete) is for RETRYABLE failures — it already
    re-raised two permanent families (auth / permission) and discarded the spot
    rows to do it, so a permanent failure was never "partial success" there
    either; it just had the same incomplete list. A DONE job carrying "positions
    will retry automatically" is the same broken promise as the retry ladder.
    """
    from services import allocator_positions as ap
    from services.job_worker import classify_exception

    expected = exc_factory()
    kind, _ = classify_exception(expected)
    must_be_unwrapped = kind == "permanent" or isinstance(
        expected, ccxt.RateLimitExceeded
    )

    def _raise(*_a, **_kw):
        raise expected

    async def _araise(*_a, **_kw):
        raise expected

    async def _no_positions(*_a, **_kw):
        return []

    if arm == "spot":
        exchange = _spot_only_exchange(_raise)
        monkeypatch.setattr(ap, "fetch_positions", _no_positions)
    else:
        exchange = AsyncMock()
        exchange.id = "binance"
        exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
        exchange.fetch_balance = AsyncMock(return_value={"total": {"USDT": 500.0}})
        exchange.fetch_tickers = AsyncMock(return_value={})
        monkeypatch.setattr(ap, "fetch_positions", _araise)

    if must_be_unwrapped:
        with pytest.raises(Exception) as caught:  # noqa: PT011 - identity asserted
            await fetch_allocator_holdings("binance", exchange)
        assert caught.value is expected, (
            f"{kind!r} failure was swallowed into "
            f"{type(caught.value).__name__} — the handler can no longer "
            "classify it, and a permanent failure becomes an unbounded retry"
        )
        return

    if arm == "spot":
        with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as wrapped:
            await fetch_allocator_holdings("binance", exchange)
        assert str(wrapped.value) == (
            "Couldn't read balances from Binance — sync will retry automatically."
        )
        assert wrapped.value.__cause__ is expected
    else:
        rows, warning = await fetch_allocator_holdings("binance", exchange)
        assert warning == (
            "Couldn't read open positions from Binance — spot balances synced "
            "and positions will retry automatically."
        )
        assert any(r["holding_type"] == "spot" for r in rows)


# ---------------------------------------------------------------------------
# Test 5d (review [2] H1) — the COUPLING, so the allow-list cannot drift again
#
# Test 5c pins today's families. This one pins the mechanism: the disposition
# is read from `job_worker.classify_exception` AT CALL TIME, so a family added
# to the classifier tomorrow is honoured here with no edit. Re-freeze the
# decision into a local isinstance list and this goes RED — which is the only
# thing that stops the exact regression under repair from recurring.
# ---------------------------------------------------------------------------


class _NovelPermanentError(Exception):
    """A family the classifier does not know today (stands in for tomorrow's)."""


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "verdict, unwrapped",
    [("permanent", True), ("transient", False), ("unknown", False)],
)
async def test_reraise_decision_follows_the_live_classifier(
    monkeypatch, verdict, unwrapped
):
    """The classifier is CONSULTED, not mirrored."""
    from services import allocator_positions as ap
    import services.job_worker as jw

    novel = _NovelPermanentError("a family invented after this module was written")

    def _fake_classify(exc):
        assert exc is novel
        return (verdict, "sanitized")

    monkeypatch.setattr(jw, "classify_exception", _fake_classify)

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    def _raise(*_a, **_kw):
        raise novel

    exchange = _spot_only_exchange(_raise)

    if unwrapped:
        with pytest.raises(_NovelPermanentError) as caught:
            await fetch_allocator_holdings("binance", exchange)
        assert caught.value is novel
    else:
        with pytest.raises(ap.AllocatorHoldingsSyncTransientError):
            await fetch_allocator_holdings("binance", exchange)


@pytest.mark.asyncio
async def test_unclassifiable_exception_still_becomes_end_user_copy(monkeypatch):
    """The wrapper's ORIGINAL reason survives the new predicate.

    Consulting the classifier put a second thing that can fail inside the
    except block — `is_geo_blocked` flattens `str(exc)`, so an exception with a
    raising `__str__` blows up INSIDE the classification. If that escaped, the
    handler's generic arm would stamp whatever came out into a column the
    browser renders verbatim: the AUM-02 defect, reintroduced through the fix
    for it. No classification ⇒ fixed copy, always.
    """
    from services import allocator_positions as ap

    class _RogueStr(Exception):
        def __str__(self) -> str:
            raise RuntimeError("__str__ is hostile")

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    def _raise(*_a, **_kw):
        raise _RogueStr()

    with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as caught:
        await fetch_allocator_holdings("binance", _spot_only_exchange(_raise))

    assert str(caught.value) == (
        "Couldn't read balances from Binance — sync will retry automatically."
    )


# ---------------------------------------------------------------------------
# Test 6 — raw_payload cap at ~4KB
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_raw_payload_cap_4kb(monkeypatch):
    """D-02: raw_payload is a JSONB-compatible dict capped at ~4KB. Feed
    a balance whose per-asset payload would exceed 4KB and assert every
    emitted row's raw_payload serializes to ≤4096 bytes."""
    # Construct a balance whose 'info' would be huge — but _fetch_spot_rows
    # caps its own payload. We just need at least one row and ensure its
    # raw_payload doesn't exceed the cap. A derivative row with a huge
    # position dict is the simplest way to exercise the branch too.
    mock_exchange = AsyncMock()
    mock_exchange.id = "binance"
    mock_exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    mock_exchange.fetch_balance = AsyncMock(return_value={
        "total": {"BTC": 0.5},
    })
    mock_exchange.fetch_tickers = AsyncMock(return_value={
        "BTC/USDT": {"last": 50000.0},
    })

    from services import allocator_positions as ap

    # A huge derivative snapshot — simulate 10KB of extra ccxt metadata
    huge_extra = "x" * 10_000

    async def _huge_positions(*_a, **_kw):
        return [{
            "symbol": "BTCUSDT",
            "side": "long",
            "size_base": 0.1,
            "size_usd": 6000.0,
            "entry_price": 59000.0,
            "mark_price": 61000.0,
            "unrealized_pnl": 200.0,
            "exchange": "binance",
            "ccxt_raw_info_blob": huge_extra,
        }]

    monkeypatch.setattr(ap, "fetch_positions", _huge_positions)

    rows, _warning = await fetch_allocator_holdings("binance", mock_exchange)
    for r in rows:
        assert len(json.dumps(r["raw_payload"], default=str)) <= 4096, (
            f"row {r['symbol']} raw_payload over 4KB cap"
        )


# ---------------------------------------------------------------------------
# Test 7 — Phase 71 (DRB-09): Deribit renders derivatives, spot deferred
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_deribit_renders_derivatives_spot_deferred(monkeypatch):
    """Phase 71 lifts f3 Path B. A Deribit allocator key no longer errors the
    whole sync: spot is skipped gracefully (Deribit is derivatives-first; spot
    ingestion stays deferred → empty), and the derivative side renders. The
    sync completes cleanly (no exception, no warning), so the allocator sees
    their Deribit positions instead of a deferral error.

    Contract proof that spot was SKIPPED (not fetched): fetch_balance is never
    called — there is no Deribit spot path."""
    from services import allocator_positions as ap

    mock_exchange = AsyncMock()
    mock_exchange.id = "deribit"
    # If spot were attempted, fetch_balance would be called — it must NOT be.
    mock_exchange.fetch_balance = AsyncMock(return_value={"total": {}})

    async def _fake_fetch_positions(exchange_name, exchange):
        return [
            {
                "symbol": "BTC-PERPETUAL",
                "side": "short",
                "size_base": 0.2,
                "size_usd": 10000.0,
                "entry_price": 48000.0,
                "mark_price": 49900.0,
                "unrealized_pnl": 2500.0,
                "exchange": "deribit",
            },
        ]

    monkeypatch.setattr(ap, "fetch_positions", _fake_fetch_positions)

    rows, warning = await fetch_allocator_holdings("deribit", mock_exchange)

    assert warning is None
    # Spot deferred → no spot rows; derivatives render.
    spot = [r for r in rows if r["holding_type"] == "spot"]
    deriv = [r for r in rows if r["holding_type"] == "derivative"]
    assert spot == []
    assert len(deriv) == 1
    assert deriv[0]["symbol"] == "BTC-PERPETUAL"
    assert deriv[0]["venue"] == "deribit"
    assert deriv[0]["unrealized_pnl_usd"] == 2500.0
    # No Deribit spot path — fetch_balance must never be called.
    mock_exchange.fetch_balance.assert_not_called()


def _deribit_linear_perp(floating_profit_loss: object, *, include_pnl: bool = True) -> dict:
    """A CCXT-unified Deribit linear (USDC) perp position as the REAL
    ``fetch_positions`` / ``_normalize_deribit_position`` consume it. The
    normaliser reads ``info`` directly; the top-level unified fields are the
    shape ccxt emits and are deliberately not what the result is built from."""
    info: dict = {
        "instrument_name": "BTC_USDC-PERPETUAL",
        "kind": "future",
        "direction": "buy",
        "size": 30000,
        "size_currency": 0.6,
        "average_price": 49800.0,
        "mark_price": 50000.0,
        "index_price": 50000.0,
    }
    if include_pnl:
        info["floating_profit_loss"] = floating_profit_loss
    return {
        "symbol": "BTC/USDC:USDC",
        "contracts": info["size"],
        "contractSize": None,
        "notional": info["size_currency"],
        "entryPrice": info["average_price"],
        "markPrice": info["mark_price"],
        "unrealizedPnl": info.get("floating_profit_loss"),
        "side": "long",
        "info": info,
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "position, expected",
    [
        # 167.1.1.2 D-05: the venue said nothing -> NULL, never a fabricated 0.0.
        (_deribit_linear_perp(None, include_pnl=False), None),
        (_deribit_linear_perp(None), None),
        (_deribit_linear_perp(""), None),
        # A REPORTED zero is a real zero and stays 0.0.
        (_deribit_linear_perp(0), 0.0),
        (_deribit_linear_perp("0"), 0.0),
        (_deribit_linear_perp(120.0), 120.0),
    ],
    ids=["key-absent", "null", "empty-string", "int-zero", "string-zero", "reported-number"],
)
async def test_deribit_unreported_pnl_reaches_the_row_as_none_end_to_end(position, expected):
    """Tracer (167.1.1.2 plan 02, D-05). NO monkeypatch of ``fetch_positions``:
    the real Deribit normaliser and the real row builder both run, so a
    zero-default at EITHER layer turns this RED."""
    mock_exchange = AsyncMock()
    mock_exchange.id = "deribit"
    mock_exchange.fetch_balance = AsyncMock(return_value={"total": {}})
    mock_exchange.fetch_positions = AsyncMock(return_value=[position])

    rows, warning = await fetch_allocator_holdings("deribit", mock_exchange)

    assert warning is None
    deriv = [r for r in rows if r["holding_type"] == "derivative"]
    assert len(deriv) == 1
    assert deriv[0]["unrealized_pnl_usd"] == expected
    assert (deriv[0]["unrealized_pnl_usd"] is None) == (expected is None)


def test_deribit_error_class_removed():
    """f3 Path B is lifted — the allocator-side DeribitNotSupportedError no
    longer exists (its only purpose was to defer Deribit spot by raising).
    (The separate reconstruction-side class went with the legacy crawl in
    Phase 176, so only the allocator half of this pin remains.)"""
    import services.allocator_positions as ap

    assert not hasattr(ap, "DeribitNotSupportedError")


# ---------------------------------------------------------------------------
# Test 8 — f7: handler emits allocator.holdings.sync_completed audit event
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_run_poll_allocator_positions_job_emits_sync_completed_audit_on_done(
    monkeypatch, api_key_row_factory
):
    """f7: on DONE, run_poll_allocator_positions_job MUST route an audit
    emission through services.audit.log_audit_event — NOT a local no-op.
    Verified by patching services.audit.log_audit_event and asserting
    exact call shape (action/entity_type/entity_id/metadata)."""
    from services import job_worker as jw
    from services import audit as audit_module

    key_row = api_key_row_factory(id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="binance")
    mock_supabase = MagicMock()

    # Stub the preflight to return a ready _ExchangeContext. The real
    # preflight would touch KEK / Supabase / ccxt — unnecessary here.
    mock_exchange = MagicMock()
    mock_exchange.close = AsyncMock()

    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase,
        strategy_row=None,
        key_row=key_row,
        exchange=mock_exchange,
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    monkeypatch.setattr(jw, "_allocator_key_preflight", _fake_preflight)

    # Stub fetch + persist
    spot_row = {
        "venue": "binance", "symbol": "BTC", "holding_type": "spot",
        "side": "flat", "quantity": 0.5, "value_usd": 30000.0,
        "entry_price": None, "mark_price": 60000.0,
        "unrealized_pnl_usd": None, "cost_basis_usd": None,
        "raw_payload": {"asset": "BTC"},
    }
    deriv_row = {
        "venue": "binance", "symbol": "BTCUSDT", "holding_type": "derivative",
        "side": "long", "quantity": 0.1, "value_usd": 6000.0,
        "entry_price": 59000.0, "mark_price": 61000.0,
        "unrealized_pnl_usd": 200.0, "cost_basis_usd": 5900.0,
        "raw_payload": {"symbol": "BTCUSDT"},
    }

    # Phase 151 / AUM-02: the chokepoint gained an optional api_key_id kwarg
    # (account-level venues need an account-scoped symbol). Accepted here so the
    # double matches the real call shape.
    async def _fake_fetch(venue, exchange, api_key_id=None):
        return ([spot_row, deriv_row], None)

    persisted_asof: list[str] = []

    async def _fake_persist(supa, rows, allocator_id, api_key_id, asof):
        persisted_asof.append(asof)
        return len(rows)

    # Patch module-local lookups in the handler. The handler does a local
    # import from services.allocator_positions — patch the symbols on that
    # module so the import binding picks up the mock.
    from services import allocator_positions as ap_mod
    monkeypatch.setattr(ap_mod, "fetch_allocator_holdings", _fake_fetch)
    monkeypatch.setattr(ap_mod, "persist_allocator_holdings", _fake_persist)

    # Make the supabase update path a no-op
    mock_update = MagicMock()
    mock_update.execute.return_value = MagicMock(data=[])
    mock_eq = MagicMock()
    mock_eq.execute.return_value = MagicMock(data=[])
    mock_update.eq.return_value = mock_eq
    mock_table = MagicMock()
    mock_table.update.return_value = mock_update
    mock_supabase.table.return_value = mock_table

    # The f7 patch target — log_audit_event lives in services.audit.
    # The handler does `from services.audit import log_audit_event`,
    # which binds the name at call time. Patch on the audit module so
    # the import inside _emit_audit resolves to our mock.
    log_audit_mock = MagicMock()
    monkeypatch.setattr(audit_module, "log_audit_event", log_audit_mock)

    job = {
        "id": "job-1",
        "kind": "poll_allocator_positions",
        "api_key_id": API_KEY_ID,
    }

    result = await jw.run_poll_allocator_positions_job(job)

    assert result.outcome == jw.DispatchOutcome.DONE

    # Audit emission — exact shape per ADR-0023 taxonomy
    log_audit_mock.assert_called_once()
    _args, kwargs = log_audit_mock.call_args
    assert kwargs["user_id"] == ALLOCATOR_ID
    assert kwargs["action"] == "allocator.holdings.sync_completed"
    assert kwargs["entity_type"] == "api_key"
    assert kwargs["entity_id"] == API_KEY_ID
    # 167.1.2 C2 round 2 (R2-CR-01): the poll records its own outcome. The
    # daily refresh reads final_status + row_count from this event as the proof
    # that an account is empty, never the key's current sync_status.
    # Round 3 (R3-WR-01): the event also records the day this poll stamped its
    # rows with (fixed at handler start), so the refresh binds the event to
    # that day and not to created_at, which lands on the next UTC day for a
    # poll that runs across midnight.
    assert persisted_asof and len(persisted_asof) == 1
    assert kwargs["metadata"] == {
        "row_count": 2,
        "holding_type_counts": {"spot": 1, "derivative": 1},
        "final_status": "complete",
        "asof": persisted_asof[0],
    }


# ---------------------------------------------------------------------------
# 164.6.6.2.1 CR-01 — a poll that left a native account unpriced records it, service-side
# ---------------------------------------------------------------------------


async def _run_poll_with_fetch_result(monkeypatch, api_key_row_factory, fetch_result):
    """Run the real handler with the venue read replaced by ``fetch_result`` and
    return ``(result, audit metadata, persisted rows, supabase mock)``."""
    from services import job_worker as jw
    from services import audit as audit_module
    from services import allocator_positions as ap_mod

    key_row = api_key_row_factory(id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="mt5")
    mock_supabase = MagicMock()
    mock_exchange = MagicMock()
    mock_exchange.close = AsyncMock()
    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase, strategy_row=None, key_row=key_row, exchange=mock_exchange
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    monkeypatch.setattr(jw, "_allocator_key_preflight", _fake_preflight)

    async def _fake_fetch(venue, exchange, api_key_id=None):
        return fetch_result

    persisted: list[list[dict]] = []

    async def _fake_persist(supa, rows, allocator_id, api_key_id, asof):
        persisted.append(rows)
        return len(rows)

    monkeypatch.setattr(ap_mod, "fetch_allocator_holdings", _fake_fetch)
    monkeypatch.setattr(ap_mod, "persist_allocator_holdings", _fake_persist)

    # The identity stamp is a separate seam with its own tests.
    from services import account_identity

    monkeypatch.setattr(
        account_identity, "stamp_account_identity", AsyncMock(return_value=None)
    )
    log_audit_mock = MagicMock()
    monkeypatch.setattr(audit_module, "log_audit_event", log_audit_mock)

    result = await jw.run_poll_allocator_positions_job(
        {"id": "job-1", "kind": "poll_allocator_positions", "api_key_id": API_KEY_ID}
    )
    log_audit_mock.assert_called_once()
    return result, log_audit_mock.call_args.kwargs["metadata"], persisted, mock_supabase


def _marker_upserts(mock_supabase) -> list[dict]:
    """Every ``allocator_equity_derived`` upsert payload the handler issued."""
    return [c.args[0] for c in mock_supabase.table.return_value.upsert.call_args_list]


@pytest.mark.asyncio
async def test_poll_records_a_service_side_marker_when_the_close_was_missing(
    monkeypatch, api_key_row_factory
):
    """CR-01 (D-02, D-08, D-17). The poll wrote no row, so the key's EARLIER row stays its
    latest. The dashboard, the AUM and the commit audit read each key's latest rows, so
    they need the poll's own word that the day is unpriced. It is written to
    ``allocator_equity_derived`` (service-role-only writes), NOT to the audit log: the
    owner can call ``log_audit_event`` with any action and metadata, so an event there is
    not evidence."""
    from datetime import datetime, timezone

    from services import job_worker as jw
    from services.allocator_positions import (
        MT5_NATIVE_UNPRICED_NOTE,
        NATIVE_UNPRICED_KIND_PREFIX,
        NativeUnpricedNote,
    )

    note = NativeUnpricedNote(MT5_NATIVE_UNPRICED_NOTE.format(day="Oct 9"))
    result, metadata, persisted, supabase = await _run_poll_with_fetch_result(
        monkeypatch, api_key_row_factory, ([], note)
    )

    assert result.outcome == jw.DispatchOutcome.DONE
    assert persisted == [[]]
    assert "native_unpriced" not in metadata, "the audit event is no evidence and carries none"
    upserts = [u for u in _marker_upserts(supabase) if u.get("kind", "").startswith("native_unpriced:")]
    assert len(upserts) == 1
    marker = upserts[0]
    assert marker["allocator_id"] == ALLOCATOR_ID
    assert marker["kind"] == NATIVE_UNPRICED_KIND_PREFIX + API_KEY_ID
    assert marker["payload"]["native_unpriced"] is True
    assert marker["payload"]["asof"] == datetime.now(timezone.utc).strftime("%Y-%m-%d")
    supabase.table.assert_any_call("allocator_equity_derived")


@pytest.mark.asyncio
async def test_poll_does_not_record_a_marker_for_other_warnings(
    monkeypatch, api_key_row_factory
):
    """The marker follows the TYPE of the warning, not its words: an ordinary warning,
    even one carrying the unpriced copy, writes none."""
    from services.allocator_positions import MT5_NATIVE_UNPRICED_NOTE

    _, metadata, _, supabase = await _run_poll_with_fetch_result(
        monkeypatch,
        api_key_row_factory,
        ([], MT5_NATIVE_UNPRICED_NOTE.format(day="Oct 9")),
    )
    assert _marker_upserts(supabase) == []
    assert metadata["final_status"] == "complete_with_warnings"


@pytest.mark.asyncio
async def test_poll_fails_loudly_when_the_marker_cannot_be_written(
    monkeypatch, api_key_row_factory
):
    """A marker that silently failed would leave the earlier row counted at an older
    close, the defect itself. The write rides the persist arm: the poll fails."""
    from services import job_worker as jw
    from services import allocator_positions as ap_mod
    from services.allocator_positions import MT5_NATIVE_UNPRICED_NOTE, NativeUnpricedNote

    async def _boom(*_a, **_k):
        raise RuntimeError("marker write down")

    monkeypatch.setattr(ap_mod, "persist_native_unpriced_marker", _boom)
    # The handler reads the writer from the module at call time.
    from services import audit as audit_module

    monkeypatch.setattr(audit_module, "log_audit_event", MagicMock())
    key_row = api_key_row_factory(id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="mt5")
    mock_exchange = MagicMock()
    mock_exchange.close = AsyncMock()
    ctx = jw._ExchangeContext(
        supabase=MagicMock(), strategy_row=None, key_row=key_row, exchange=mock_exchange
    )

    async def _pre(job, name):
        return ctx

    async def _fetch(venue, exchange, api_key_id=None):
        return ([], NativeUnpricedNote(MT5_NATIVE_UNPRICED_NOTE.format(day="Oct 9")))

    async def _persist(*_a, **_k):
        return 0

    from services import account_identity

    monkeypatch.setattr(account_identity, "stamp_account_identity", AsyncMock(return_value=None))
    monkeypatch.setattr(jw, "_allocator_key_preflight", _pre)
    monkeypatch.setattr(ap_mod, "fetch_allocator_holdings", _fetch)
    monkeypatch.setattr(ap_mod, "persist_allocator_holdings", _persist)

    result = await jw.run_poll_allocator_positions_job(
        {"id": "job-1", "kind": "poll_allocator_positions", "api_key_id": API_KEY_ID}
    )
    assert result.outcome == jw.DispatchOutcome.FAILED


# ---------------------------------------------------------------------------
# Test 9 — auth error maps to sync_status='revoked' + sync_failed audit
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_run_poll_allocator_positions_job_auth_error_sets_revoked(
    monkeypatch, api_key_row_factory
):
    """INGEST-05 / D-07: AuthenticationError → api_keys.sync_status='revoked'
    with sanitized sync_error. Audit emits 'allocator.holdings.sync_failed'
    with error_kind/sanitized_message metadata."""
    from services import job_worker as jw
    from services import audit as audit_module
    from services import allocator_positions as ap_mod

    key_row = api_key_row_factory(id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="binance")
    mock_supabase = MagicMock()
    mock_exchange = MagicMock()
    mock_exchange.close = AsyncMock()

    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase,
        strategy_row=None,
        key_row=key_row,
        exchange=mock_exchange,
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    monkeypatch.setattr(jw, "_allocator_key_preflight", _fake_preflight)

    async def _fail_auth(venue, exchange, api_key_id=None):
        raise ccxt.AuthenticationError("401 invalid api key")

    monkeypatch.setattr(ap_mod, "fetch_allocator_holdings", _fail_auth)

    # Capture the UPDATE call payload
    update_payloads: list[dict] = []

    def _update_payload_capture(payload):
        update_payloads.append(payload)
        m = MagicMock()
        m.eq.return_value.execute.return_value = MagicMock(data=[])
        return m

    mock_table = MagicMock()
    mock_table.update.side_effect = _update_payload_capture
    mock_supabase.table.return_value = mock_table

    log_audit_mock = MagicMock()
    monkeypatch.setattr(audit_module, "log_audit_event", log_audit_mock)

    job = {
        "id": "job-2",
        "kind": "poll_allocator_positions",
        "api_key_id": API_KEY_ID,
    }

    result = await jw.run_poll_allocator_positions_job(job)

    # Handler returns FAILED with error_kind='permanent' so the
    # dispatch loop transitions compute_jobs → failed
    assert result.outcome == jw.DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    assert "401" in (result.error_message or "")

    # The api_keys row was updated with sync_status='revoked' + a sanitized error
    revoked_updates = [p for p in update_payloads if p.get("sync_status") == "revoked"]
    assert revoked_updates, f"expected a revoked UPDATE; got {update_payloads!r}"
    assert revoked_updates[0].get("sync_error")
    assert len(revoked_updates[0]["sync_error"]) <= 500

    # Audit emitted with the failure action + error_kind metadata
    log_audit_mock.assert_called_once()
    _args, kwargs = log_audit_mock.call_args
    assert kwargs["action"] == "allocator.holdings.sync_failed"
    assert kwargs["entity_type"] == "api_key"
    assert kwargs["entity_id"] == API_KEY_ID
    assert kwargs["metadata"]["error_kind"] == "permanent"
    assert "sanitized_message" in kwargs["metadata"]


# ---------------------------------------------------------------------------
# Regression — 2026-05-20: Bybit Unified Trading Account collateral surfaces
# as a spot holding even when CCXT's parsed `total` is empty.
#
# Background: a user with active Bybit perpetual positions saw zero Bybit
# spot rows in the Holdings panel — only OKX spot appeared. Bybit V5 sets
# `coin[*].availableToWithdraw: ""` when funds are locked as derivative
# collateral; CCXT's parseBalance maps the empty string to 0 in the
# parsed `total` dict, so the worker emitted zero spot rows for Bybit
# even though the unified account was fully funded. Fix reads
# `walletBalance` per coin directly from `info["result"]["list"][*]["coin"]`
# and merges it over CCXT's parsed totals when CCXT returns 0/missing.
# ---------------------------------------------------------------------------


def _bybit_uta_info(coin_balances: list[dict]) -> dict:
    """Build a realistic Bybit V5 fetch-balance `info` payload for tests.

    `coin_balances` is a list of dicts shaped like the rows under
    `info["result"]["list"][0]["coin"]`. Helper keeps the test bodies
    focused on the assertions rather than the V5 envelope shape.
    """
    return {
        "retCode": 0,
        "retMsg": "OK",
        "result": {
            "list": [
                {
                    "accountType": "UNIFIED",
                    "totalEquity": "195591.49",
                    "totalWalletBalance": "192540.04",
                    "coin": coin_balances,
                }
            ]
        },
    }


@pytest.mark.asyncio
async def test_bybit_uta_locked_collateral_surfaces_as_spot_row(monkeypatch):
    """Regression for 2026-05-20: a Bybit UTA user with all funds locked
    as derivative collateral has `availableToWithdraw: ""` per coin,
    which CCXT's parseBalance can map to 0 in `total`. The worker must
    fall back to the raw `walletBalance` so the collateral surfaces as
    a spot row instead of silently disappearing from Holdings."""
    mock_exchange = AsyncMock()
    mock_exchange.id = "bybit"
    # CCXT's parsed `total` is empty/zero — the failure shape we're guarding.
    mock_exchange.fetch_balance = AsyncMock(return_value={
        "total": {"USDT": 0.0},
        "info": _bybit_uta_info([
            {
                "coin": "USDT",
                "equity": "195619.27",
                "walletBalance": "192567.39",  # ← the real number, locked
                "availableToWithdraw": "",
                "locked": "0",
                "usdValue": "195591.49",
                "unrealisedPnl": "3051.88",
            }
        ]),
    })
    mock_exchange.fetch_tickers = AsyncMock(return_value={})

    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    rows, warning = await fetch_allocator_holdings("bybit", mock_exchange)
    assert warning is None

    spot_rows = [r for r in rows if r["holding_type"] == "spot"]
    assert len(spot_rows) == 1, (
        f"Expected one Bybit USDT spot row from walletBalance; got {spot_rows!r}"
    )
    row = spot_rows[0]
    assert row["venue"] == "bybit"
    assert row["symbol"] == "USDT"
    assert row["quantity"] == pytest.approx(192567.39)
    # USDT stablecoin shortcut → mark_price = 1.0, value_usd ≈ quantity.
    assert row["mark_price"] == 1.0
    assert row["value_usd"] == pytest.approx(192567.39)


@pytest.mark.asyncio
async def test_bybit_uta_multi_coin_walletbalance_extraction(monkeypatch):
    """A Bybit UTA can hold multiple coins simultaneously (USDT + BTC).
    Both must surface, and the non-stablecoin (BTC) gets priced via
    fetch_tickers — the existing pricing path is unchanged."""
    mock_exchange = AsyncMock()
    mock_exchange.id = "bybit"
    mock_exchange.fetch_balance = AsyncMock(return_value={
        # CCXT parses USDT to 0 (locked), but BTC to its real number.
        "total": {"USDT": 0.0, "BTC": 0.25},
        "info": _bybit_uta_info([
            {
                "coin": "USDT",
                "walletBalance": "50000.0",
                "availableToWithdraw": "",
            },
            {
                "coin": "BTC",
                "walletBalance": "0.25",
                "availableToWithdraw": "0.25",
            },
        ]),
    })
    mock_exchange.fetch_tickers = AsyncMock(return_value={
        "BTC/USDT": {"last": 60000.0},
    })

    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    rows, _ = await fetch_allocator_holdings("bybit", mock_exchange)
    symbols = {r["symbol"]: r for r in rows if r["holding_type"] == "spot"}
    assert set(symbols) == {"USDT", "BTC"}, f"expected USDT+BTC, got {set(symbols)}"
    # USDT: walletBalance fallback (CCXT total was 0)
    assert symbols["USDT"]["quantity"] == pytest.approx(50000.0)
    # BTC: CCXT's non-zero total wins (defensive against double-counting)
    assert symbols["BTC"]["quantity"] == pytest.approx(0.25)
    assert symbols["BTC"]["value_usd"] == pytest.approx(0.25 * 60000.0)


@pytest.mark.asyncio
async def test_bybit_walletbalance_never_drops_nonzero_ccxt_total(monkeypatch):
    """Belt-and-suspenders: if CCXT's parsed total IS correct (non-zero)
    AND walletBalance is also present, the merge must NOT double-count
    or replace the CCXT value. CCXT's non-zero total wins; walletBalance
    only fills the 0/missing case."""
    mock_exchange = AsyncMock()
    mock_exchange.id = "bybit"
    mock_exchange.fetch_balance = AsyncMock(return_value={
        "total": {"USDT": 100000.0},  # CCXT already correct here
        "info": _bybit_uta_info([
            {
                "coin": "USDT",
                "walletBalance": "999999.0",  # discrepant — must NOT win
                "availableToWithdraw": "100000.0",
            },
        ]),
    })
    mock_exchange.fetch_tickers = AsyncMock(return_value={})

    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    rows, _ = await fetch_allocator_holdings("bybit", mock_exchange)
    spot = [r for r in rows if r["holding_type"] == "spot"]
    assert len(spot) == 1
    assert spot[0]["quantity"] == pytest.approx(100000.0), (
        "CCXT's non-zero parsed total must win over raw walletBalance"
    )


@pytest.mark.asyncio
async def test_bybit_walletbalance_extraction_does_not_break_other_exchanges(monkeypatch):
    """The Bybit-specific fallback must NOT run for OKX, Binance, etc.
    Their existing fetch_balance contracts continue to be honoured."""
    mock_exchange = AsyncMock()
    mock_exchange.id = "okx"
    mock_exchange.fetch_balance = AsyncMock(return_value={
        "total": {"USDT": 12345.0},
        # info shaped like Bybit's payload would be ignored for non-Bybit.
        "info": _bybit_uta_info([
            {"coin": "USDT", "walletBalance": "999999.0", "availableToWithdraw": ""}
        ]),
    })
    mock_exchange.fetch_tickers = AsyncMock(return_value={})

    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    rows, _ = await fetch_allocator_holdings("okx", mock_exchange)
    spot = [r for r in rows if r["holding_type"] == "spot"]
    assert len(spot) == 1
    assert spot[0]["symbol"] == "USDT"
    # The OKX path used CCXT's parsed total verbatim — no Bybit fallback applied.
    assert spot[0]["quantity"] == pytest.approx(12345.0)


@pytest.mark.asyncio
async def test_bybit_malformed_info_falls_back_to_ccxt_total(monkeypatch):
    """A garbled `info` payload (missing keys, wrong types) must not
    crash the sync — the extractor returns `{}` and the existing
    CCXT-parsed `total` path is used as-is. Belt-and-suspenders against
    Bybit V5 shape drift."""
    mock_exchange = AsyncMock()
    mock_exchange.id = "bybit"
    mock_exchange.fetch_balance = AsyncMock(return_value={
        "total": {"USDT": 7777.0},
        "info": {"retCode": 0, "result": "this should be a dict, not a string"},
    })
    mock_exchange.fetch_tickers = AsyncMock(return_value={})

    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    rows, _ = await fetch_allocator_holdings("bybit", mock_exchange)
    spot = [r for r in rows if r["holding_type"] == "spot"]
    assert len(spot) == 1
    # Existing CCXT total path used — no crash on the malformed info.
    assert spot[0]["quantity"] == pytest.approx(7777.0)


# ---------------------------------------------------------------------------
# AUM-02 WRITE BOUNDARY (2026-08-08) — no exception's str() may reach
# api_keys.sync_error, for ANY exception type, on ANY arm.
#
# WHY (Rule 9 — intent): `sync_error` is product copy. AllocatorSyncStatus.tsx
# renders it VERBATIM under the sync pill (`helperText = syncError ?? ""`), with
# no translation layer. The PROD incident behind this module's AUM-02 block was
# literally "'Mt5Session' object has no attribute 'fetch_balance'" shown to
# three founder accounts.
#
# The defect kept coming back because the guard was always placed at the RAISE:
# each venue branch converted ITS exception to copy, so the guarantee held only
# for exceptions somebody had thought of. Then `fetch_allocator_holdings` was
# (correctly) taught to re-raise anything `classify_exception` calls PERMANENT
# unwrapped — the retry disposition has to survive, since the handler's
# transient arm hardcodes error_kind='transient' and never walks the __cause__
# chain — and that re-raise handed the handler's generic `except Exception` a
# live exception again. `classify_exception`'s fall-through is `str(exc)[:500]`,
# so `binance {"code":-1121,"msg":"Invalid symbol."}` became the sentence a user
# read under "Sync failed".
#
# These tests pin the guarantee at the WRITE instead: whatever arrives, the
# column gets `sync_error_copy(status, venue)` — derived from the status and the
# venue, with no parameter an exception string could travel through. The oracle
# is deliberately "the raw text is ABSENT from the column and PRESENT on the
# operator surfaces", not "the copy equals X": that is the actual product
# invariant, and it cannot go stale when a new exception family appears.
# ---------------------------------------------------------------------------

# A string no copy constant could ever legitimately contain.
_CANARY = "CANARY-9f3b raw exception text {\"code\":-1121} <html>"


class _UnanticipatedVenueError(Exception):
    """An exception family invented AFTER the write boundary was built.

    The point of the whole fix: the guarantee must not depend on this type
    being known to `classify_exception`, to `_map_exception_to_sync_status`, or
    to any list in `allocator_positions`.
    """


def _drive_allocator_sync(
    monkeypatch,
    key_row,
    *,
    fetch=None,
    persist=None,
    exchange=None,
):
    """Run run_poll_allocator_positions_job with every collaborator stubbed.

    Returns (result, update_payloads, audit_mock). `update_payloads` is every
    dict handed to `api_keys.update(...)` — i.e. exactly what would land in the
    user-visible column.
    """
    from services import job_worker as jw
    from services import audit as audit_module
    from services import allocator_positions as ap_mod

    mock_supabase = MagicMock()
    mock_exchange = exchange if exchange is not None else MagicMock()
    if exchange is None:
        mock_exchange.close = AsyncMock()

    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase,
        strategy_row=None,
        key_row=key_row,
        exchange=mock_exchange,
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    monkeypatch.setattr(jw, "_allocator_key_preflight", _fake_preflight)

    if fetch is not None:
        monkeypatch.setattr(ap_mod, "fetch_allocator_holdings", fetch)
    if persist is not None:
        monkeypatch.setattr(ap_mod, "persist_allocator_holdings", persist)
    else:
        async def _ok_persist(supa, rows, allocator_id, api_key_id, asof):
            return len(rows)
        monkeypatch.setattr(ap_mod, "persist_allocator_holdings", _ok_persist)

    update_payloads: list[dict] = []

    def _capture(payload):
        update_payloads.append(payload)
        m = MagicMock()
        m.eq.return_value.execute.return_value = MagicMock(data=[])
        return m

    mock_table = MagicMock()
    mock_table.update.side_effect = _capture
    mock_supabase.table.return_value = mock_table

    log_audit_mock = MagicMock()
    monkeypatch.setattr(audit_module, "log_audit_event", log_audit_mock)

    job = {
        "id": "job-aum02",
        "kind": "poll_allocator_positions",
        "api_key_id": key_row["id"],
    }
    return jw.run_poll_allocator_positions_job(job), update_payloads, log_audit_mock


def _sync_errors(update_payloads):
    return [
        p["sync_error"]
        for p in update_payloads
        if p.get("sync_error") is not None
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "exc_factory",
    [
        pytest.param(
            lambda: ccxt.BadRequest(f"binance {_CANARY}"), id="ccxt-badrequest"
        ),
        pytest.param(
            lambda: ccxt.BadSymbol(f"binance {_CANARY}"), id="ccxt-badsymbol"
        ),
        pytest.param(
            lambda: ccxt.AuthenticationError(f"401 {_CANARY}"), id="auth-revoked"
        ),
        pytest.param(
            lambda: ccxt.PermissionDenied(f"403 {_CANARY}"), id="permission-revoked"
        ),
        pytest.param(
            lambda: ccxt.ExchangeNotAvailable(f"503 {_CANARY}"), id="ccxt-unknown"
        ),
        pytest.param(lambda: KeyError(_CANARY), id="plain-keyerror"),
        pytest.param(
            lambda: AttributeError(
                "'Mt5Session' object has no attribute 'fetch_balance'"
            ),
            id="the-prod-defect-itself",
        ),
        # THE point of the exercise: a family nobody has written a branch for.
        pytest.param(
            lambda: _UnanticipatedVenueError(_CANARY), id="never-seen-before-type"
        ),
    ],
)
async def test_no_exception_text_ever_reaches_sync_error(
    monkeypatch, api_key_row_factory, exc_factory
):
    """ANY exception escaping the fetch chokepoint ⇒ the column gets COPY.

    Parametrized over the families that exist today AND one invented for this
    test, because a guarantee that only covers anticipated types is the bug.
    """
    from services import job_worker as jw
    from services.allocator_positions import SYNC_ERROR_COPY_BY_STATUS

    expected = exc_factory()

    async def _fail(venue, exchange, api_key_id=None):
        raise expected

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="binance"
    )
    coro, payloads, audit_mock = _drive_allocator_sync(
        monkeypatch, key_row, fetch=_fail
    )
    result = await coro

    assert result.outcome == jw.DispatchOutcome.FAILED

    written = _sync_errors(payloads)
    assert written, f"expected a sync_error write; got {payloads!r}"
    for text in written:
        # (1) The raw text is ABSENT from the user-visible column.
        assert _CANARY not in text, (
            f"raw exception text reached api_keys.sync_error: {text!r}"
        )
        assert "fetch_balance" not in text
        assert "Error" not in text and "Exception" not in text
        # (2) And what IS there is one of the copy constants, rendered.
        assert text in {
            tpl.format(venue="Binance")
            for tpl in SYNC_ERROR_COPY_BY_STATUS.values()
        }, f"sync_error is not a known copy constant: {text!r}"

    # (3) The DIAGNOSIS is not lost — it survives on the operator surfaces.
    # compute_jobs.last_error and the audit metadata are admin-only; that is
    # where an engineer reads what actually happened.
    diagnostic = (result.error_message or "") + str(
        audit_mock.call_args.kwargs["metadata"]
    )
    assert (_CANARY in diagnostic) or ("fetch_balance" in diagnostic), (
        "the exception text must survive on the operator surfaces — copy at the "
        "write boundary must not become copy everywhere"
    )


@pytest.mark.asyncio
async def test_permanent_derivative_failure_shows_copy_not_venue_json(
    monkeypatch, api_key_row_factory
):
    """The red team's exact scenario, end to end, through the REAL fetch path.

    Spot works, `fetch_positions` raises `ccxt.BadRequest`. The classifier calls
    that permanent, so `fetch_allocator_holdings` re-raises it UNWRAPPED (that
    coupling is load-bearing — a permanent failure downgraded to transient buys
    the 30s→6h ladder against a host that will never answer). It therefore
    reaches the handler's generic arm as a live exception, which is precisely
    why the guarantee has to live at the write.
    """
    from services import job_worker as jw
    from services import allocator_positions as ap

    venue_json = 'binance {"code":-1121,"msg":"Invalid symbol."}'
    boom = ccxt.BadRequest(venue_json)

    async def _positions_fail(*_a, **_kw):
        raise boom

    monkeypatch.setattr(ap, "fetch_positions", _positions_fail)

    exchange = AsyncMock()
    exchange.id = "binance"
    exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    exchange.fetch_balance = AsyncMock(return_value={"total": {"USDT": 250000.0}})
    exchange.fetch_tickers = AsyncMock(return_value={})
    exchange.close = AsyncMock()

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="binance"
    )
    coro, payloads, _audit = _drive_allocator_sync(
        monkeypatch, key_row, exchange=exchange
    )
    result = await coro

    written = _sync_errors(payloads)
    assert written
    for text in written:
        assert "-1121" not in text
        assert "Invalid symbol" not in text
        assert "{" not in text and "}" not in text
    assert written[-1] == (
        "Couldn't sync holdings from Binance — the balances shown are from the "
        "last successful sync."
    )

    # The classification SURVIVED — this is the half the previous round fixed
    # and this one must not undo.
    assert result.error_kind == "permanent"
    assert "-1121" in (result.error_message or "")


@pytest.mark.asyncio
async def test_rate_limit_arm_writes_copy_not_the_geo_block_body(
    monkeypatch, api_key_row_factory
):
    """The 429/geo-block arm writes to the same column and must obey the same
    rule. Pre-fix it wrote the classifier's operator instruction ("move region
    or proxy") plus the raw CloudFront HTML body into product copy."""
    from services import job_worker as jw

    boom = ccxt.RateLimitExceeded(_BYBIT_CLOUDFRONT_403)

    async def _fail(venue, exchange, api_key_id=None):
        raise boom

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="bybit"
    )
    coro, payloads, _audit = _drive_allocator_sync(
        monkeypatch, key_row, fetch=_fail
    )
    result = await coro

    written = _sync_errors(payloads)
    assert written
    for text in written:
        assert "CloudFront" not in text
        assert "proxy" not in text
        assert "<HTML>" not in text
    # A geo-block is NOT a rate limit — the status split is preserved.
    assert [p["sync_status"] for p in payloads if "sync_status" in p] == ["error"]
    assert result.error_kind == "permanent"


@pytest.mark.asyncio
async def test_persist_failure_writes_copy_not_the_db_exception(
    monkeypatch, api_key_row_factory
):
    """The third write site: a PostgREST/DB failure after a SUCCESSFUL fetch.

    Same defect class, sourced from our own storage layer — schema-cache misses
    and constraint names are not product copy either.
    """
    async def _ok_fetch(venue, exchange, api_key_id=None):
        return ([], None)

    async def _persist_boom(*_a, **_kw):
        raise RuntimeError(_CANARY)

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="okx"
    )
    coro, payloads, _audit = _drive_allocator_sync(
        monkeypatch, key_row, fetch=_ok_fetch, persist=_persist_boom
    )
    await coro

    written = _sync_errors(payloads)
    assert written
    for text in written:
        assert _CANARY not in text
    assert written[-1] == (
        "Couldn't sync holdings from OKX — the balances shown are from the last "
        "successful sync."
    )


def test_transient_error_is_only_ever_constructed_from_a_copy_constant():
    """The one remaining channel whose str() IS written verbatim.

    `AllocatorHoldingsSyncTransientError`'s handler arm stamps `str(exc)` into
    the column by design — the type's contract is "my message is end-user copy".
    That contract is enforced at the CONSTRUCTOR, in source: every raise site
    must pass a module copy constant (optionally `.format`-ed for the venue),
    never an interpolated exception. A future `raise
    AllocatorHoldingsSyncTransientError(str(exc))` goes RED here.

    ⭐ WIDENED by 167-04 to the SUBCLASS. `AllocatorHoldingsSignInFailedError`
    inherits the same "my message is end-user copy" contract and gets its own
    verbatim-stamping handler arm, so a gate that scanned only the parent's
    NAME left the new constructor completely unguarded — a hole opened by the
    act of adding a subclass, and invisible to every existing case here. The
    scan is now over the SET of constructor names, so the next subclass costs
    one entry rather than a silent exemption.

    AST, not text: a reformat must not turn this RED, and a leak must not hide
    behind one. (The sibling closure in test_allocator_positions_non_ccxt.py
    bans `str(exc)` / f-strings inside except arms; this one bans everything
    that is not a copy constant at the constructor, including a value built
    somewhere else and carried in.)
    """
    import ast
    import inspect
    import re as _re
    from services import allocator_positions as ap

    tree = ast.parse(inspect.getsource(ap))
    constant_name = _re.compile(r"^[A-Z][A-Z0-9_]*_NOTE$")

    def _is_copy_constant(node: ast.expr) -> bool:
        # NAME_OF_NOTE
        if isinstance(node, ast.Name):
            return bool(constant_name.match(node.id))
        # NAME_OF_NOTE.format(venue=...)
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "format"
            and isinstance(node.func.value, ast.Name)
        ):
            return bool(constant_name.match(node.func.value.id))
        return False

    # Every type whose `str()` a handler arm stamps VERBATIM into the column.
    # Derived from the class hierarchy, not hand-listed, so a further subclass
    # joins the gate by existing rather than by someone remembering it.
    verbatim_types = {
        node.name
        for node in ast.walk(tree)
        if isinstance(node, ast.ClassDef)
        and (
            node.name == "AllocatorHoldingsSyncTransientError"
            or any(
                isinstance(base, ast.Name)
                and base.id == "AllocatorHoldingsSyncTransientError"
                for base in node.bases
            )
        )
    }
    assert "AllocatorHoldingsSyncTransientError" in verbatim_types
    assert "AllocatorHoldingsSignInFailedError" in verbatim_types, (
        "the 167-04 sign-in type is not being scanned — a subclass whose "
        "message is stamped verbatim must be inside this gate, not beside it"
    )

    sites = [
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id in verbatim_types
    ]
    assert sites, "no construction sites found — the scan is not seeing the code"
    # Anti-vacuity per TYPE, not just in aggregate: without this, the subclass
    # could have zero construction sites and the gate would still pass on the
    # parent's, reporting coverage it does not have.
    for name in verbatim_types:
        assert any(
            isinstance(c.func, ast.Name) and c.func.id == name for c in sites
        ), f"{name} has no construction site in this module — gate is blind to it"

    for call in sites:
        assert len(call.args) == 1 and _is_copy_constant(call.args[0]), (
            f"{call.func.id} must be constructed from a "
            f"copy constant; line {call.lineno} passes "
            f"{ast.unparse(call.args[0]) if call.args else '<no argument>'!r}"
        )


def test_sync_error_copy_constants_are_product_copy():
    """Copy-class gate (151-UI-SPEC): ONE sentence, "{what happened} — {what
    next}", U+2014 em dash, no Python/venue jargon. This column is rendered
    verbatim in the browser."""
    from services.allocator_positions import (
        SYNC_ERROR_COPY_BY_STATUS,
        sync_error_copy,
    )

    for status, template in SYNC_ERROR_COPY_BY_STATUS.items():
        text = sync_error_copy(status, "okx")
        assert "OKX" in text, f"{status}: venue not rendered in product casing"
        assert "—" in text, f"{status}: needs an em dash"
        assert " -- " not in text and " - " not in text
        assert text.endswith("."), f"{status}: not a sentence"
        assert text.count(".") == 1, f"{status}: more than one sentence"
        assert "{" not in text and "}" not in text
        for jargon in ("Error", "Exception", "None", "()", "_"):
            assert jargon not in text, f"{status}: leaks jargon {jargon!r}"

    # An unknown status must still produce copy, never a KeyError — this call
    # sits inside the write that clears the UI's 'syncing' spinner.
    assert sync_error_copy("a-status-invented-later", "binance") == (
        SYNC_ERROR_COPY_BY_STATUS["error"].format(venue="Binance")
    )


# ===========================================================================
# Phase 167-02 (D-09/D-10) — the retry PROMISE is a function of the retry
# DISPOSITION across the WHOLE allocator holdings copy family, not just the
# two ccxt arms tests 5c/5d above already prove (`fetch_allocator_holdings`'s
# spot/derivative arms). MT5_UNREACHABLE_NOTE / MT5_MISSING_ACCOUNT_REF_NOTE /
# SFOX_FETCH_FAILED_NOTE were raised UNCONDITIONALLY by every MT5/sFOX
# except-arm; each now carries `if _must_reach_handler_unwrapped(exc): raise`
# as its first statement, copied from the ccxt arms' placement verbatim.
#
# WHY EVERY CASE BELOW MOCKS `classify_exception` RATHER THAN CALLING IT FOR
# REAL (departure from test 5c's style, deliberate — read before changing):
# `job_worker.classify_exception` has NO Mt5ClientError / Mt5SessionAbandoned
# / Mt5AccountMismatchError / SfoxApiError branch today — all four are plain
# RuntimeError/Exception subclasses (D-42), so a REAL instance of any of them
# falls straight to the classifier's final `return ("unknown", ...)`, and
# `asyncio.TimeoutError` hits its own explicit 'transient' branch. A case
# built ONLY from an unmocked `classify_exception` call could therefore never
# observe a 'permanent' verdict for these types, and removing the guard would
# change NOTHING such a case could see — the exactly-vacuous shape this
# repo's anti-vacuity rule forbids ("a test that cannot fail is worse than
# none"). D-10's own text says the measured wrong-password case is left
# "truthful-but-useless" by this plan for exactly this reason (167-02-PLAN.md
# scope_note) — the mechanism is what must be proven, not today's verdict.
#
# So every case follows test 5d's shape (`job_worker.classify_exception`
# monkeypatched to a controlled verdict — "the classifier is CONSULTED, not
# mirrored") while keeping test 5c's REAL-SHAPE discipline: every exception
# raised is a genuinely-constructed instance of the type its except clause
# names — `Mt5ClientError(0, "Invalid account")` is the ROADMAP's own
# measured wrong-password corpus string (services/mt5_validation.py's
# `_AUTH_PHRASES` table), never a synthetic marker class. That combination is
# the only shape that is simultaneously real AND falsifiable given today's
# classifier. See 167-02-SUMMARY.md for the full accounting (six except-arms
# guarded, four residual `if`-sites with no exception in scope named there).
# ===========================================================================


class _Mt5ClientDouble:
    """A duck-typed `_fetch_mt5_account_rows` CLIENT double.

    Narrower than the real `Mt5Client` facade `test_allocator_positions_
    non_ccxt.py` exercises through its `_connect` injection seam — that file
    proves the terminal-lock/IPC discipline end to end; these D-09/D-10 guard
    oracles only need the RIGHT exception TYPE to reach the except clause
    under test, injected at the FIRST call `_mt5_read` makes
    (``session.client.login(...)``) so every arm's setup is uniform. `cast()`
    at the real call site is a typing-only no-op, so a duck-typed double is
    legitimate here the same way `_SpecConstrainedClient` is in the sibling
    file, just narrower (this file's scope is the guard, not the IPC
    facade).
    """

    def __init__(self, *, login_raises=None, account_info=None):
        self.terminal_key = "h:167-02"
        self._login_raises = login_raises
        self._account_info = account_info if account_info is not None else {}

    def login(self, login, investor_password, server):  # noqa: ANN001
        if self._login_raises is not None:
            raise self._login_raises

    def account_info(self):
        return self._account_info


class _Mt5SessionDouble:
    """Matches `Mt5Session`'s shape: `.login` (the account int), `.client`."""

    def __init__(self, client, login: int = 246813):
        self.client = client
        self.login = login
        self.investor_password = "pw"  # noqa: S105 - test fixture, not a secret
        self.server = "Broker-Live"


class _SfoxClientDouble:
    """A duck-typed `_fetch_sfox_balance_rows` client double — `get_balances()`
    only, the ONE method that arm calls."""

    def __init__(self, *, raises):
        self._raises = raises

    async def get_balances(self):
        raise self._raises


def _mt5_verdict_case_setup(monkeypatch) -> None:
    """Shared drive for every MT5 arm's verdict-parametrized oracle below.

    The env/reset/patch plumbing is byte-identical across all five MT5 arms
    (MT5_ENABLED on, the shared terminal-lock/epoch registry reset, the
    restart hook stubbed so a `TimeoutError`/`Mt5AccountMismatchError` case
    never touches a real `Mt5Client.restart()`) — lives here ONCE rather than
    five times.
    """
    from services import allocator_positions as ap
    from services import mt5_concurrency

    mt5_concurrency.reset_terminal_state_for_tests()
    monkeypatch.setenv("MT5_ENABLED", "true")

    async def _fake_restart(client, *, log_prefix="derive_broker_dailies"):
        pass

    monkeypatch.setattr(ap, "_mt5_bounded_restart", _fake_restart)


# ---------------------------------------------------------------------------
# Task 1 — the MEASURED wrong-password path: `except Mt5ClientError`
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
@pytest.mark.parametrize(
    "verdict, unwrapped",
    [("permanent", True), ("transient", False), ("unknown", False)],
)
async def test_mt5_client_error_arm_follows_the_live_classifier_verdict(
    monkeypatch, verdict, unwrapped
):
    """D-09/D-10 Task 1 — `Mt5ClientError(0, "Invalid account")` is the
    ROADMAP's own measured wrong-password corpus string. `must_be_unwrapped`
    is controlled (see the module note above for why) but the exception
    object is real, and the assertion is IDENTITY — the handler must receive
    the exact same instance, never a copy or a re-wrap.

    ⭐ AMENDED by 167-04 Task 1 (D-11 arm B), and ONLY on the wrapped branch.
    This is the arm where a LOGIN WAS ATTEMPTED AND DID NOT SUCCEED, so the
    non-permanent verdicts now surface `AllocatorHoldingsSignInFailedError`
    with the authored sign-in copy instead of the transport note. The
    PERMANENT branch is byte-unchanged — plan 02's guard still does the one
    thing it was built for. The assertions below deliberately keep BOTH the
    subclass relationship (the retry DISPOSITION is unchanged, so the job
    still backs off) and the `__cause__` identity (the diagnosis is not lost),
    because dropping either would let a future "simplification" turn this into
    a copy-string comparison that proves nothing about the chain."""
    from services import allocator_positions as ap
    import services.job_worker as jw
    from services.mt5_client import Mt5ClientError, Mt5LoginRefusedError

    # ⭐ 167 CR-01 — the LOGIN-STAGE marker, which is what the real
    # `Mt5Client.login` raises when the terminal answers the sign-in falsy.
    # A plain `Mt5ClientError` from this arm is a transport/post-login fault
    # and keeps the pre-167 transport note — see
    # `test_mt5_client_error_that_is_not_a_login_refusal_keeps_the_transport_note`.
    expected = Mt5LoginRefusedError(0, "Invalid account")

    def _fake_classify(exc):
        assert exc is expected
        return (verdict, "sanitized")

    session = _Mt5SessionDouble(_Mt5ClientDouble(login_raises=expected))
    _mt5_verdict_case_setup(monkeypatch)
    monkeypatch.setattr(jw, "classify_exception", _fake_classify)

    if unwrapped:
        with pytest.raises(Mt5ClientError) as caught:
            await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)
        assert caught.value is expected, (
            f"{verdict!r} failure was swallowed into "
            f"{type(caught.value).__name__} instead of reaching the handler "
            "unwrapped — a permanent failure would become an unbounded retry"
        )
    else:
        with pytest.raises(ap.AllocatorHoldingsSignInFailedError) as caught:
            await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)
        assert str(caught.value) == ap.SIGN_IN_FAILED_NOTE.format(venue="MT5")
        assert caught.value.__cause__ is expected
        # Still a subclass of the transient type, so it reaches the handler's
        # ONE typed arm (WR-05). Its job disposition is its own declared
        # `error_kind` (permanent since WR-04; pinned in the handler cases).
        assert isinstance(caught.value, ap.AllocatorHoldingsSyncTransientError)
        # ⛔ And it is NARROW: the sign-in arm no longer claims the terminal
        # was unreachable. The three sibling MT5 arms still do — their own
        # cases below assert exactly that, and are the control for this one.
        assert str(caught.value) != ap.MT5_UNREACHABLE_NOTE


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "make_error",
    [
        # Not the login-stage marker: an `initialize()` failure, a transport
        # drop mid-login, or a post-login `account_info()` failure all arrive
        # as a plain `Mt5ClientError`, whatever their text says.
        pytest.param(
            lambda m: m.Mt5ClientError(0, "Invalid account"),
            id="plain-client-error-even-with-auth-text",
        ),
        # The login stage answered, but with an IPC-infrastructure code
        # (-10000…-10004: our bridge failed to carry the call) or the success
        # code 1. D-17: none of them is a verdict on the credential. A
        # login-stage -10005 IS one, and is driven by
        # `test_mt5_login_stage_refusal_code_writes_the_sign_in_claim` below.
        pytest.param(
            lambda m: m.Mt5LoginRefusedError(-10000, "internal fail"),
            id="login-stage-10000-internal-fail",
        ),
        pytest.param(
            lambda m: m.Mt5LoginRefusedError(-10001, "internal fail send"),
            id="login-stage-10001-send",
        ),
        pytest.param(
            lambda m: m.Mt5LoginRefusedError(-10002, "internal fail receive"),
            id="login-stage-10002-receive",
        ),
        pytest.param(
            lambda m: m.Mt5LoginRefusedError(-10003, "internal fail init"),
            id="login-stage-10003-init",
        ),
        pytest.param(
            lambda m: m.Mt5LoginRefusedError(-10004, "No IPC connection"),
            id="login-stage-10004-connect",
        ),
        pytest.param(
            lambda m: m.Mt5LoginRefusedError(1, "Success"),
            id="login-stage-1-res-s-ok",
        ),
    ],
)
async def test_mt5_client_error_that_is_not_a_login_refusal_keeps_the_transport_note(
    monkeypatch, make_error
):
    """167 CR-01 — the sign-in claim is made ONLY for a login-stage refusal.

    Every other `Mt5ClientError` this arm can see keeps the pre-167 posture
    byte-unchanged: the transient type (NOT its sign-in subclass) carrying
    MT5_UNREACHABLE_NOTE. A gateway redeploy or wedge hits every MT5 key on the
    terminal at once, so misreading these as sign-in failures would tell every
    MT5 owner to fix a credential that is fine (D-03).

    The classifier is left UNMOCKED here: a real `Mt5ClientError` classifies
    `unknown`, so the wrap path is the one production takes."""
    from services import allocator_positions as ap
    from services import mt5_client

    expected = make_error(mt5_client)
    session = _Mt5SessionDouble(_Mt5ClientDouble(login_raises=expected))
    _mt5_verdict_case_setup(monkeypatch)

    with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as caught:
        await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)

    assert not isinstance(caught.value, ap.AllocatorHoldingsSignInFailedError), (
        f"{expected!r} is not a login-stage refusal, yet it was reported as a "
        "sign-in failure — the owner is told to fix a working credential"
    )
    assert str(caught.value) == ap.MT5_UNREACHABLE_NOTE
    assert caught.value.__cause__ is expected


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("code", "text"),
    [
        pytest.param(-10005, "IPC timeout", id="login-stage-10005-modal-dialog"),
        pytest.param(0, "authorization failed", id="login-stage-0"),
        pytest.param(-6, "Authorization failed", id="login-stage-6-auth-failed"),
    ],
)
async def test_mt5_login_stage_refusal_code_writes_the_sign_in_claim(
    monkeypatch, code, text
):
    """167 CR-01 / D-17 — a login-stage -10005, 0 or -6 is a refused sign-in on
    the holdings surface too: `AllocatorHoldingsSignInFailedError` with the
    sign-in copy and a `permanent` disposition, never MT5_UNREACHABLE_NOTE.

    -10005 is the case D-08 is written about (the modal login dialog a wrong
    MT5 password raises). Before D-17 it kept the transport note ("sync will
    retry automatically") and climbed the backoff ladder, re-running `login()`
    against the shared terminal on every rung.

    The classifier is left UNMOCKED: a real `Mt5LoginRefusedError`
    classifies `unknown`, so the wrap path is the one production takes."""
    from services import allocator_positions as ap
    from services.mt5_client import Mt5LoginRefusedError

    expected = Mt5LoginRefusedError(code, text)
    session = _Mt5SessionDouble(_Mt5ClientDouble(login_raises=expected))
    _mt5_verdict_case_setup(monkeypatch)

    with pytest.raises(ap.AllocatorHoldingsSignInFailedError) as caught:
        await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)

    assert str(caught.value) == ap.SIGN_IN_FAILED_NOTE.format(venue="MT5")
    assert caught.value.sync_status == ap.SIGN_IN_FAILED_SYNC_STATUS
    assert caught.value.error_kind == "permanent", (
        f"a login-stage refusal with code {code} would climb the backoff "
        "ladder, re-sending the same password to the shared terminal (D-08)"
    )
    assert caught.value.__cause__ is expected


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "make_error",
    [
        # A plain `Mt5ClientError` (not the login-stage marker), so only the
        # classifier verdict can make it a sign-in failure.
        pytest.param(
            lambda m: m.Mt5ClientError(0, "Invalid account or password"),
            id="plain-client-error-classified-auth",
        ),
        pytest.param(
            lambda m: m.Mt5ClientError(0, "Trade server not found"),
            id="plain-client-error-classified-wrong_server",
        ),
    ],
)
async def test_mt5_client_error_the_classifier_blames_on_the_credential_is_a_sign_in_failure(
    monkeypatch, make_error
):
    """167 SFH-LOW-2 — the two surfaces must agree. The wizard answers an
    `Mt5ClientError` that `classify_mt5_login_error` reads as `"auth"` or
    `"wrong_server"` with a confident 400 at any stage. The holdings poll
    used to call the same error a transport blip: MT5_UNREACHABLE_NOTE and a
    promised retry. It now writes the sign-in claim, with the same copy and a
    `permanent` disposition as a login-stage refusal.

    Control: `plain-client-error-even-with-auth-text` in
    `test_mt5_client_error_that_is_not_a_login_refusal_keeps_the_transport_note`
    ("Invalid account", which the anchored phrase table does NOT match) still
    keeps the transport note."""
    from services import allocator_positions as ap
    from services import mt5_client
    from services.mt5_validation import classify_mt5_login_error

    expected = make_error(mt5_client)
    assert not isinstance(expected, mt5_client.Mt5LoginRefusedError)
    assert classify_mt5_login_error(expected) in ("auth", "wrong_server")
    session = _Mt5SessionDouble(_Mt5ClientDouble(login_raises=expected))
    _mt5_verdict_case_setup(monkeypatch)

    with pytest.raises(ap.AllocatorHoldingsSignInFailedError) as caught:
        await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)

    assert str(caught.value) == ap.SIGN_IN_FAILED_NOTE.format(venue="MT5")
    assert caught.value.error_kind == "permanent"
    assert caught.value.__cause__ is expected


# ---------------------------------------------------------------------------
# Task 2 — the remaining five except-arms, each its OWN case + OWN real shape
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
@pytest.mark.parametrize(
    "verdict, unwrapped",
    [("permanent", True), ("transient", False), ("unknown", False)],
)
async def test_mt5_read_timeout_arm_follows_the_live_classifier_verdict(
    monkeypatch, verdict, unwrapped
):
    """D-09/D-10 Task 2 — the read-timeout arm (WEDGE-01 / MT5CONC-01).
    `asyncio.TimeoutError` classifies 'transient' for REAL (classify_
    exception's first isinstance check) — a genuinely 'permanent' verdict for
    this type cannot occur today, so (mirroring the Mt5ClientError case) the
    verdict is controlled to prove the arm consults it at all.

    MEASURED: `asyncio.wait_for`/`to_thread` does NOT preserve object identity
    for a `TimeoutError` raised INSIDE the awaited thread — the object the
    except-arm receives is not `is` the one the double raised (every OTHER
    arm's exception survives the trip unchanged; this is `TimeoutError`-
    specific asyncio plumbing, not a guard defect). So this case captures the
    REAL propagated object via the classify hook instead of asserting against
    a pre-built one — self-consistent identity, not assumed identity."""
    from services import allocator_positions as ap
    import services.job_worker as jw

    captured: list[BaseException] = []

    def _fake_classify(exc):
        captured.append(exc)
        return (verdict, "sanitized")

    session = _Mt5SessionDouble(_Mt5ClientDouble(login_raises=asyncio.TimeoutError()))
    _mt5_verdict_case_setup(monkeypatch)
    monkeypatch.setattr(jw, "classify_exception", _fake_classify)

    if unwrapped:
        with pytest.raises(asyncio.TimeoutError) as caught:
            await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)
        assert captured and caught.value is captured[0]
    else:
        with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as caught:
            await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)
        assert str(caught.value) == ap.MT5_UNREACHABLE_NOTE
        assert captured and caught.value.__cause__ is captured[0]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "verdict, unwrapped",
    [("permanent", True), ("transient", False), ("unknown", False)],
)
async def test_mt5_abandoned_session_arm_follows_the_live_classifier_verdict(
    monkeypatch, verdict, unwrapped
):
    """D-09/D-10 Task 2 — the abandoned-session fence (WIZFORM-ABANDON/D-40).
    `Mt5SessionAbandoned` is a plain `Exception` (D-42) with no classifier
    branch, so a real instance is 'unknown' today — same reasoning as the
    timeout arm above."""
    from services import allocator_positions as ap
    import services.job_worker as jw
    from services.mt5_client import Mt5SessionAbandoned

    expected = Mt5SessionAbandoned("account_info")

    def _fake_classify(exc):
        assert exc is expected
        return (verdict, "sanitized")

    session = _Mt5SessionDouble(_Mt5ClientDouble(login_raises=expected))
    _mt5_verdict_case_setup(monkeypatch)
    monkeypatch.setattr(jw, "classify_exception", _fake_classify)

    if unwrapped:
        with pytest.raises(Mt5SessionAbandoned) as caught:
            await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)
        assert caught.value is expected
    else:
        with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as caught:
            await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)
        assert str(caught.value) == ap.MT5_UNREACHABLE_NOTE
        assert caught.value.__cause__ is expected


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "verdict, unwrapped",
    [("permanent", True), ("transient", False), ("unknown", False)],
)
async def test_mt5_account_mismatch_arm_follows_the_live_classifier_verdict(
    monkeypatch, verdict, unwrapped
):
    """D-09/D-10 Task 2 — the login-mismatch fence (MT5CONC-02)."""
    from services import allocator_positions as ap
    import services.job_worker as jw
    from services.mt5_client import Mt5AccountMismatchError

    expected = Mt5AccountMismatchError(246813, 999999)

    def _fake_classify(exc):
        assert exc is expected
        return (verdict, "sanitized")

    session = _Mt5SessionDouble(_Mt5ClientDouble(login_raises=expected))
    _mt5_verdict_case_setup(monkeypatch)
    monkeypatch.setattr(jw, "classify_exception", _fake_classify)

    if unwrapped:
        with pytest.raises(Mt5AccountMismatchError) as caught:
            await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)
        assert caught.value is expected
    else:
        with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as caught:
            await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)
        assert str(caught.value) == ap.MT5_UNREACHABLE_NOTE
        assert caught.value.__cause__ is expected


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "verdict, unwrapped",
    [("permanent", True), ("transient", False), ("unknown", False)],
)
async def test_mt5_equity_extraction_arm_follows_the_live_classifier_verdict(
    monkeypatch, verdict, unwrapped
):
    """D-09/D-10 Task 2 — NEWLY MEASURED (not in 167-PATTERNS' six-arm count):
    the equity-extraction `except (KeyError, TypeError, ValueError)` arm. See
    167-02-SUMMARY.md's re-measurement note for why this differs from the
    plan's own citation. A REAL, naturally-triggered `ValueError` (a
    non-numeric `equity` field — the same malformed-payload class the ccxt
    arms' `KeyError("total")` param already covers) drives the case; no
    injection into `client.login` needed, unlike the four arms above."""
    from services import allocator_positions as ap
    import services.job_worker as jw

    # 225-21: the snapshot names the session's server ("Broker-Live", the
    # `_Mt5SessionDouble`'s), so the server bracket admits it and the case reaches the
    # equity arm. Without it the bracket refuses first and the `transient` and `unknown`
    # cases stay green FOR THE WRONG REASON: the server refusal yields the same transient
    # answer this test expects from the equity arm. The ValueError assertions below pin
    # which arm the captured exception came through.
    client = _Mt5ClientDouble(
        account_info={
            "login": 246813, "currency": "USD", "equity": "not-a-number",
            "server": "Broker-Live",
        }
    )
    session = _Mt5SessionDouble(client)
    _mt5_verdict_case_setup(monkeypatch)

    captured: list[BaseException] = []

    def _fake_classify(exc):
        captured.append(exc)
        return (verdict, "sanitized")

    monkeypatch.setattr(jw, "classify_exception", _fake_classify)

    if unwrapped:
        with pytest.raises(ValueError) as caught:
            await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)
        assert captured and caught.value is captured[0]
    else:
        with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as caught:
            await ap.fetch_allocator_holdings("mt5", session, API_KEY_ID)
        assert str(caught.value) == ap.MT5_UNREACHABLE_NOTE
        assert captured and caught.value.__cause__ is captured[0]
    assert isinstance(captured[0], ValueError), (
        f"the equity arm was not the one consulted: {type(captured[0]).__name__}"
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "verdict, unwrapped",
    [("permanent", True), ("transient", False), ("unknown", False)],
)
async def test_sfox_balances_arm_follows_the_live_classifier_verdict(
    monkeypatch, verdict, unwrapped
):
    """D-09/D-10 Task 2 — the sFOX balances read (AUM-05), dark behind
    SFOX_ENABLED with zero stored keys today — proven correct BEFORE its
    go-live flip, the same posture `test_sfox_fetch_failure_raises_transient_
    human_copy` already takes in test_allocator_positions_non_ccxt.py."""
    from services import allocator_positions as ap
    import services.job_worker as jw
    from services.sfox_client import SfoxApiError

    monkeypatch.setenv("SFOX_ENABLED", "true")

    expected = SfoxApiError(503, "Service Unavailable")

    def _fake_classify(exc):
        assert exc is expected
        return (verdict, "sanitized")

    monkeypatch.setattr(jw, "classify_exception", _fake_classify)

    client = _SfoxClientDouble(raises=expected)

    if unwrapped:
        with pytest.raises(SfoxApiError) as caught:
            await ap.fetch_allocator_holdings("sfox", client, API_KEY_ID)
        assert caught.value is expected
    else:
        with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as caught:
            await ap.fetch_allocator_holdings("sfox", client, API_KEY_ID)
        assert str(caught.value) == ap.SFOX_FETCH_FAILED_NOTE
        assert caught.value.__cause__ is expected


# ---------------------------------------------------------------------------
# Task 3 — the CLASS closure: a roster case, plus the rate-limit pin
# ---------------------------------------------------------------------------
def test_every_retry_promising_raise_is_guarded_by_the_classifier():
    """D-09 as a CLASS, not a list of point fixes (167-02 Task 3).

    Derives the "promises a retry" note set from the module's OWN source (any
    `*_NOTE` constant whose text contains "retry automatically"), then asserts
    every except-arm that raises one has `_must_reach_handler_unwrapped(exc)`
    as its FIRST statement. AST, not grep/text: comments never enter the
    tree (this repo's dated header-prose-counted-as-code class cannot recur
    here — `sql-gate-lint`'s R2 rule exists for exactly that class in SQL, and
    this gate gets the same property for free from `ast.parse`), and a
    reformat cannot turn this vacuous. A SEVENTH arm added later that raises
    one of these notes without the guard fails here BY NAME.

    Scope, stated precisely: this governs EXCEPT-catching arms only — the
    mechanism needs an exception object to consult the classifier with. Four
    sites raise one of these notes from a plain `if` with NO exception in
    scope (missing account ref x2, blank currency, non-finite equity) and
    fall outside this gate's domain by construction, exactly like the two
    already-guarded ccxt arms fall INSIDE it for free — see
    167-02-SUMMARY.md for the named residuals, not silently exempted here.
    """
    import ast
    import inspect
    from services import allocator_positions as ap

    tree = ast.parse(inspect.getsource(ap))

    # Step 1 — the retry-promising constant NAMES, derived from source. Only
    # TOP-LEVEL module assignments count (mirrors how these constants are
    # actually declared), so a same-named local variable inside a function
    # body can never be mistaken for one.
    note_re = re.compile(r"^[A-Z][A-Z0-9_]*_NOTE$")
    retry_promising_names: set[str] = set()
    for node in tree.body:
        if not (isinstance(node, ast.Assign) and len(node.targets) == 1):
            continue
        target = node.targets[0]
        if not (isinstance(target, ast.Name) and note_re.match(target.id)):
            continue
        value = getattr(ap, target.id, None)
        if isinstance(value, str) and "retry automatically" in value.lower():
            retry_promising_names.add(target.id)

    assert retry_promising_names, (
        "extracted no retry-promising NOTE constants — the scan is not "
        "seeing the module's own source"
    )

    def _raises_retry_promising_note(raise_node: ast.Raise) -> bool:
        exc = raise_node.exc
        if not (
            isinstance(exc, ast.Call)
            and isinstance(exc.func, ast.Name)
            and exc.func.id == "AllocatorHoldingsSyncTransientError"
            and exc.args
        ):
            return False
        arg = exc.args[0]
        if isinstance(arg, ast.Name):
            return arg.id in retry_promising_names
        if (
            isinstance(arg, ast.Call)
            and isinstance(arg.func, ast.Attribute)
            and arg.func.attr == "format"
            and isinstance(arg.func.value, ast.Name)
        ):
            return arg.func.value.id in retry_promising_names
        return False

    def _is_guard_first_statement(handler: ast.ExceptHandler) -> bool:
        if not handler.body:
            return False
        first = handler.body[0]
        return (
            isinstance(first, ast.If)
            and isinstance(first.test, ast.Call)
            and isinstance(first.test.func, ast.Name)
            and first.test.func.id == "_must_reach_handler_unwrapped"
            and len(first.body) == 1
            and isinstance(first.body[0], ast.Raise)
            and first.body[0].exc is None
        )

    examined: list[str] = []
    offenders: list[str] = []
    for handler in (n for n in ast.walk(tree) if isinstance(n, ast.ExceptHandler)):
        raises_note = any(
            isinstance(n, ast.Raise) and _raises_retry_promising_note(n)
            for n in ast.walk(handler)
        )
        if not raises_note:
            continue
        exc_type = ast.unparse(handler.type) if handler.type else "<bare except>"
        examined.append(f"{exc_type} (line {handler.lineno})")
        if not _is_guard_first_statement(handler):
            offenders.append(f"{exc_type} (line {handler.lineno})")

    # Anti-vacuity control: prove the extractor actually found arms to check.
    assert examined, (
        "found zero except-arms raising a retry-promising note — the "
        "extractor is not seeing the arms it must gate"
    )
    assert offenders == [], (
        "these except-arms raise a retry-promising note without consulting "
        f"_must_reach_handler_unwrapped FIRST (D-09/D-10): {offenders}"
    )


def test_a_classifier_that_raises_is_logged_at_error_with_its_traceback(
    monkeypatch, caplog
):
    """167 SFH-L1 — when `classify_exception` itself raises,
    `_must_reach_handler_unwrapped` falls back to "retryable" so the copy path
    survives. That fallback decides the retry disposition. A permanent failure
    lost here gets retried for good under a note that promises a retry, so the
    classifier fault must log at ERROR with its traceback (Sentry-grade). A
    WARNING nobody alerts on is not enough."""
    import logging

    from services import allocator_positions as ap
    import services.job_worker as jw

    def _broken_classify(exc):
        raise RuntimeError("classifier defect")

    monkeypatch.setattr(jw, "classify_exception", _broken_classify)

    with caplog.at_level(logging.DEBUG, logger=ap.logger.name):
        verdict = ap._must_reach_handler_unwrapped(ValueError("boom"))

    assert verdict is False, "the fallback must still keep the copy path"
    records = [
        r for r in caplog.records
        if r.name == ap.logger.name and "could not classify" in r.getMessage()
    ]
    assert records, "the classifier fault was not logged at all"
    assert records[-1].levelno == logging.ERROR, (
        f"logged at {records[-1].levelname}, not ERROR — a classifier defect "
        "that silently downgrades a permanent failure stays invisible"
    )
    assert records[-1].exc_info is not None, "the traceback was dropped"


def test_rate_limited_note_still_promises_a_retry():
    """167-02 Task 3 — the ONE note in the family whose retry promise is
    legitimate: rate limits ARE transient by construction. Without this pin a
    future "clean sweep" of the retry-promising family removes it too and
    creates a NEW dishonesty (167-RESEARCH Pitfall 2)."""
    from services.allocator_positions import SYNC_ERROR_COPY_BY_STATUS

    assert "retry automatically" in SYNC_ERROR_COPY_BY_STATUS["rate_limited"].lower()


# ===========================================================================
# Phase 167-04 Task 2 — PIN THE SILENT FAILURES.
#
# Both of this plan's traps fail without a traceback, without a log line and
# without any test that reads source text noticing. Each is pinned by what it
# would actually do to the column.
# ===========================================================================
@pytest.mark.asyncio
async def test_sign_in_failure_reaches_its_own_arm_not_the_parents(
    monkeypatch, api_key_row_factory
):
    """⛔⛔ THE HANDLER-ORDERING PIN (T-167-13), re-cut by 167 WR-05.

    `AllocatorHoldingsSignInFailedError` SUBCLASSES
    `AllocatorHoldingsSyncTransientError`, and Python matches the FIRST
    `except` whose type the exception is an instance of. The first design gave
    the subclass its own arm, and an arm placed below the parent's was DEAD
    CODE. WR-05 removed that hazard structurally: there is now ONE arm, which
    reads `sync_status` off the exception. The failure this case guards is the
    same either way: the column silently reverting to sync_status='error' with
    "sync will retry automatically", the exact 17-day PROD defect this phase
    removes. That could come from a re-introduced shadowed arm or from the
    class attribute being dropped. Nothing about it is observable except the
    value written.

    ⛔ BEHAVIOURAL, deliberately — NOT an assertion on source-text order. A
    text assertion can be satisfied by arms in the right order that do the
    wrong thing, and is broken by a reformat that changes nothing. This case
    drives the REAL handler with the new type and reads the REAL write.

    The subclass assertion is not decoration: it is what makes the ordering
    load-bearing in the first place. If a later change breaks the inheritance,
    the shadowing risk is gone and this case should be re-derived rather than
    silently kept passing for a different reason.
    """
    from services import allocator_positions as ap
    from services import job_worker as jw

    assert issubclass(
        ap.AllocatorHoldingsSignInFailedError,
        ap.AllocatorHoldingsSyncTransientError,
    ), (
        "the sign-in type no longer subclasses the transient one — the "
        "ordering trap this case pins has changed shape; re-derive it"
    )

    copy = ap.SIGN_IN_FAILED_NOTE.format(venue="MT5")

    async def _raise_sign_in_failed(venue, exchange, api_key_id=None):
        raise ap.AllocatorHoldingsSignInFailedError(copy)

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="mt5"
    )
    coro, payloads, _audit = _drive_allocator_sync(
        monkeypatch, key_row, fetch=_raise_sign_in_failed
    )
    result = await coro

    statuses = [p["sync_status"] for p in payloads if "sync_status" in p]
    assert statuses, f"expected a sync_status write; got {payloads!r}"
    assert statuses[-1] == ap.SIGN_IN_FAILED_SYNC_STATUS, (
        "the sign-in exception was written as its PARENT — either a shadowed "
        "arm was re-introduced or the class's `sync_status` attribute is gone. "
        f"Every sign-in failure now writes {statuses[-1]!r}, which is the "
        "17-day defect restored"
    )
    assert _sync_errors(payloads)[-1] == copy
    # 167 WR-04 — the queue disposition is NOT the parent's. A refused sign-in
    # must not climb the backoff ladder, because every rung re-runs the same
    # stored password against the one shared MT5 terminal (the D-08 harm). The
    # audit carries the same disposition the queue gets.
    assert result.error_kind == "permanent", (
        f"a refused sign-in returned error_kind={result.error_kind!r}: the job "
        "will retry the same wrong password against the shared terminal on "
        "every backoff rung"
    )
    assert _audit.call_args.kwargs["metadata"]["error_kind"] == "permanent"
    # 167 SFH-L1 / R2 IN-04 — the audit names the status that actually landed.
    assert (
        _audit.call_args.kwargs["metadata"]["sync_status_written"]
        == ap.SIGN_IN_FAILED_SYNC_STATUS
    )


@pytest.mark.asyncio
async def test_a_refused_sign_in_status_write_falls_back_to_error(
    monkeypatch, api_key_row_factory, caplog
):
    """167 SFH-H2 — the worker and the migration that admits `sign_in_failed`
    deploy SEPARATELY (Railway vs. the migration apply, with nothing ordering
    them). If `api_keys_sync_status_check` refuses the new value, a swallowed
    WARNING left the key reading its last healthy/'syncing' status: a broken
    key shown as fine.

    The fake `db_execute` RUNS the update (so the attempted payload is
    captured) and then raises the CHECK violation, the way PostgREST would.
    The handler must log at ERROR and fall back to the parent's write,
    `sync_status='error'`, keeping the true sign-in copy."""
    import logging

    from services import allocator_positions as ap
    from services import job_worker as jw

    copy = ap.SIGN_IN_FAILED_NOTE.format(venue="MT5")

    async def _raise_sign_in_failed(venue, exchange, api_key_id=None):
        raise ap.AllocatorHoldingsSignInFailedError(copy)

    db_calls: list[object] = []

    async def _check_rejects_first_write(fn):
        db_calls.append(fn)
        result = fn()
        if len(db_calls) == 1:
            raise RuntimeError(
                'new row for relation "api_keys" violates check constraint '
                '"api_keys_sync_status_check"'
            )
        return result

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="mt5"
    )
    coro, payloads, _audit = _drive_allocator_sync(
        monkeypatch, key_row, fetch=_raise_sign_in_failed
    )
    monkeypatch.setattr(jw, "db_execute", _check_rejects_first_write)

    with caplog.at_level(logging.DEBUG, logger=jw.logger.name):
        result = await coro

    statuses = [p["sync_status"] for p in payloads if "sync_status" in p]
    assert statuses == [ap.SIGN_IN_FAILED_SYNC_STATUS, "error"], (
        "a refused sign_in_failed write must be followed by the parent's "
        f"'error' write, or the key keeps a healthy status; got {statuses!r}"
    )
    assert _sync_errors(payloads)[-1] == copy, (
        "the fallback must keep the TRUE cause; the transport note would "
        "re-introduce the false one"
    )
    errors = [
        r for r in caplog.records
        if r.name == jw.logger.name and r.levelno >= logging.ERROR
        and "falling back" in r.getMessage()
    ]
    assert errors and errors[-1].exc_info is not None, (
        "the rejected write must be logged at ERROR with its traceback"
    )
    # 167 SFH-L1 / R2 IN-04 — the log names a CHECK rejection as one, and the
    # audit records that the key was downgraded to 'error'.
    assert "CHECK violation" in errors[-1].getMessage()
    assert "not a CHECK violation" not in errors[-1].getMessage()
    assert _audit.call_args.kwargs["metadata"]["sync_status_written"] == "error"
    # The disposition is unaffected by the fallback.
    assert result.error_kind == "permanent"


@pytest.mark.asyncio
async def test_a_sign_in_write_that_fails_for_another_reason_says_so(
    monkeypatch, api_key_row_factory, caplog
):
    """167 SFH-L1 / R2 IN-04 — the fallback still runs on a failure that is NOT
    a CHECK rejection (keeping a stale healthy status is the worse outcome), but
    the log must not call it one: a transport error here is ambiguous, because
    PostgREST may have committed the sign_in_failed write before the error
    reached us, and the fallback then overwrote it. The audit records the
    status that finally landed."""
    import logging

    from services import allocator_positions as ap
    from services import job_worker as jw

    copy = ap.SIGN_IN_FAILED_NOTE.format(venue="MT5")

    async def _raise_sign_in_failed(venue, exchange, api_key_id=None):
        raise ap.AllocatorHoldingsSignInFailedError(copy)

    db_calls: list[object] = []

    async def _first_write_times_out(fn):
        db_calls.append(fn)
        result = fn()
        if len(db_calls) == 1:
            raise TimeoutError("read timed out")
        return result

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="mt5"
    )
    coro, payloads, _audit = _drive_allocator_sync(
        monkeypatch, key_row, fetch=_raise_sign_in_failed
    )
    monkeypatch.setattr(jw, "db_execute", _first_write_times_out)

    with caplog.at_level(logging.DEBUG, logger=jw.logger.name):
        await coro

    statuses = [p["sync_status"] for p in payloads if "sync_status" in p]
    assert statuses == [ap.SIGN_IN_FAILED_SYNC_STATUS, "error"], statuses
    errors = [
        r for r in caplog.records
        if r.name == jw.logger.name and r.levelno >= logging.ERROR
        and "falling back" in r.getMessage()
    ]
    assert errors, "the failed write was not logged at ERROR"
    assert "not a CHECK violation (TimeoutError)" in errors[-1].getMessage(), (
        "a timeout was logged as if the CHECK constraint had refused the value; "
        "the operator is sent to the migration instead of the ambiguous write"
    )
    assert _audit.call_args.kwargs["metadata"]["sync_status_written"] == "error"


@pytest.mark.asyncio
async def test_a_refused_sign_in_write_whose_fallback_also_fails_is_loud(
    monkeypatch, api_key_row_factory, caplog
):
    """167 SFH-M3 — the "fallback ALSO failed" branch. Both writes are refused
    (the database is down, say), so the key keeps whatever status it had. That
    is the worst outcome this arm can produce, and nothing but the log can show
    it, so BOTH failures must be logged at ERROR with their traceback. The job
    disposition is still the sign-in subclass's own."""
    import logging

    from services import allocator_positions as ap
    from services import job_worker as jw

    copy = ap.SIGN_IN_FAILED_NOTE.format(venue="MT5")

    async def _raise_sign_in_failed(venue, exchange, api_key_id=None):
        raise ap.AllocatorHoldingsSignInFailedError(copy)

    async def _every_write_fails(fn):
        fn()
        raise RuntimeError("connection refused")

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="mt5"
    )
    coro, payloads, _audit = _drive_allocator_sync(
        monkeypatch, key_row, fetch=_raise_sign_in_failed
    )
    monkeypatch.setattr(jw, "db_execute", _every_write_fails)

    with caplog.at_level(logging.DEBUG, logger=jw.logger.name):
        result = await coro

    statuses = [p["sync_status"] for p in payloads if "sync_status" in p]
    assert statuses == [ap.SIGN_IN_FAILED_SYNC_STATUS, "error"], statuses
    ours = [r for r in caplog.records if r.name == jw.logger.name]
    also = [r for r in ours if "ALSO failed" in r.getMessage()]
    assert also, "the failed fallback write was not logged at all"
    assert also[-1].levelno == logging.ERROR, (
        f"the failed fallback was logged at {also[-1].levelname}: the key keeps "
        "a stale status and nothing alerts on it"
    )
    assert also[-1].exc_info is not None, "the fallback's traceback was dropped"
    first = [r for r in ours if "falling back" in r.getMessage()]
    assert first and first[-1].levelno == logging.ERROR
    assert first[-1].exc_info is not None
    # 167 SFH-L1 / R2 IN-04 — nothing landed, and the audit says so.
    assert _audit.call_args.kwargs["metadata"]["sync_status_written"] is None
    assert result.error_kind == "permanent"


def _raise_transient(copy):
    async def _fetch(venue, exchange, api_key_id=None):
        from services import allocator_positions as ap

        raise ap.AllocatorHoldingsSyncTransientError(copy)

    return _fetch


def _raise_rate_limited():
    async def _fetch(venue, exchange, api_key_id=None):
        raise ccxt.RateLimitExceeded("binance 429")

    return _fetch


def _raise_generic():
    async def _fetch(venue, exchange, api_key_id=None):
        raise RuntimeError("venue exploded")

    return _fetch


def _fetch_ok():
    async def _fetch(venue, exchange, api_key_id=None):
        return [], None

    return _fetch


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("make_fetch", "persist_fails", "expected_status"),
    [
        pytest.param(
            lambda: _raise_transient("MT5 terminal unreachable"),
            False,
            "error",
            id="parent-transient-error-write",
        ),
        pytest.param(_raise_rate_limited, False, "rate_limited", id="rate_limited-write"),
        pytest.param(_raise_generic, False, "error", id="generic-arm-write"),
        pytest.param(_fetch_ok, True, "error", id="persist-failure-stamp"),
    ],
)
async def test_every_failed_sync_status_write_in_the_poll_handler_is_an_error_log(
    monkeypatch, api_key_row_factory, caplog, make_fetch, persist_fails,
    expected_status,
):
    """167 SFH-M3 — every `sync_status` write in `run_poll_allocator_positions_job`
    that fails is logged at ERROR with its traceback. A lost write leaves the
    key on its previous status, which may read healthy or 'syncing' forever, and
    until this round four of these arms logged it at WARNING, which nothing
    alerts on. (The sign-in write and its fallback are pinned by the two cases
    above.)"""
    import logging

    from services import job_worker as jw

    async def _every_write_fails(fn):
        fn()
        raise RuntimeError("connection refused")

    persist = None
    if persist_fails:
        async def persist(supa, rows, allocator_id, api_key_id, asof):
            raise RuntimeError("persist failed")

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="binance"
    )
    coro, payloads, _audit = _drive_allocator_sync(
        monkeypatch, key_row, fetch=make_fetch(), persist=persist
    )
    monkeypatch.setattr(jw, "db_execute", _every_write_fails)
    # The 429 arm stamps last_429_at first; that is not a sync_status write.
    monkeypatch.setattr(jw, "_stamp_429", AsyncMock())

    with caplog.at_level(logging.DEBUG, logger=jw.logger.name):
        await coro

    statuses = [p["sync_status"] for p in payloads if "sync_status" in p]
    assert statuses and statuses[-1] == expected_status, statuses
    failed = [
        r for r in caplog.records
        if r.name == jw.logger.name
        and ("failed to stamp" in r.getMessage()
             or "failed to persist sync_status" in r.getMessage())
    ]
    assert failed, "the failed sync_status write was not logged at all"
    assert failed[-1].levelno == logging.ERROR, (
        f"a failed sync_status write was logged at {failed[-1].levelname}; the "
        "key keeps a stale status and nothing alerts on it"
    )
    assert failed[-1].exc_info is not None, "the traceback was dropped"


def test_sign_in_copy_is_not_the_unknown_status_FALLBACK(monkeypatch):
    """⛔ THE COPY-TABLE FALLBACK PIN (T-167-14), and it is fallback-SPECIFIC.

    MEASURED: `sync_error_copy` does
    `SYNC_ERROR_COPY_BY_STATUS.get(status, SYNC_ERROR_COPY_BY_STATUS["error"])`
    — by design, because a KeyError here would abort the very write that
    clears the UI's 'syncing' spinner. The cost of that design is that a
    status written WITHOUT its row renders the generic holdings-sync sentence
    and NOTHING SAYS SO.

    ⛔ A case that only asserted `status in SYNC_ERROR_COPY_BY_STATUS` cannot
    fail the way the fallback fails: it would go red on a KeyError the code
    never raises, and green on a `.get` default it never inspects. So this
    case asserts against the FALLBACK VALUE itself, and it proves the fallback
    is reachable at all (the control below) rather than assuming it.
    """
    from services.allocator_positions import (
        SIGN_IN_FAILED_NOTE,
        SIGN_IN_FAILED_SYNC_STATUS,
        SYNC_ERROR_COPY_BY_STATUS,
        sync_error_copy,
    )

    generic = SYNC_ERROR_COPY_BY_STATUS["error"].format(venue="MT5")

    # CONTROL: the fallback is live. Without this the assertion below could
    # pass because `sync_error_copy` stopped falling back at all, which would
    # be a different (and also untested) module.
    assert sync_error_copy("a-status-invented-later", "mt5") == generic

    text = sync_error_copy(SIGN_IN_FAILED_SYNC_STATUS, "mt5")
    assert text != generic, (
        "the new status fell through to the generic holdings-sync sentence — "
        "its SYNC_ERROR_COPY_BY_STATUS row is missing. The user is told we "
        "could not REACH the venue, for a credential the venue refused"
    )
    assert text == SIGN_IN_FAILED_NOTE.format(venue="MT5")
    # And the promise the phase exists to kill is absent from it.
    assert "retry" not in text.lower()


def test_sign_in_copy_names_the_remedy_that_works_verbatim():
    """167 WR-03 — THE LITERAL PIN, hand-typed and never derived from the
    constant it checks.

    The copy must name the action that FIXES a refused sign-in: replacing the
    credential. The old wording said "reconnect this account", and on the
    owner's card "Reconnect" re-runs the STORED credential, the one that just
    failed, so an owner who followed the copy could not fix the problem. Every
    other pin reads `SIGN_IN_FAILED_NOTE` itself, so without this one a rewording
    of the constant would pass all of them."""
    from services.allocator_positions import SIGN_IN_FAILED_NOTE

    assert SIGN_IN_FAILED_NOTE == (
        "Couldn't sign in to {venue} with these credentials — update them "
        "to resume syncing."
    )
    assert "reconnect" not in SIGN_IN_FAILED_NOTE.lower()


def test_every_status_this_module_can_write_has_its_own_copy_row():
    """THE ROSTER PIN — no future status may ship into the silent fallback.

    The status set is DERIVED from the module's own AST, never hand-listed:
    a hand-listed roster is a second list that falls out of step with the
    first, which is the class of defect this whole phase is made of. Two
    derivations, unioned:

      1. every string literal `_map_exception_to_sync_status` can RETURN
         (the ccxt mapping's whole output range);
      2. every top-level `*_SYNC_STATUS` constant (the typed-exception arms'
         statuses, which never pass through that function).

    ⛔ AST AND NOT A TEXT SCAN. This module's comments and docblocks NAME
    several statuses in prose — `_map_exception_to_sync_status`'s own docblock
    draws the mapping table, and the copy-table block comment quotes
    `'revoked'` — so a grep-shaped extractor would count prose as code. That
    is the self-invalidating-census class this repo has already paid for, and
    `ast.parse` is immune to it for free: comments never enter the tree.
    """
    import ast
    import inspect
    import re as _re
    from services import allocator_positions as ap

    tree = ast.parse(inspect.getsource(ap))

    statuses: set[str] = set()

    # (1) the mapping function's return range.
    mapper = next(
        (
            n
            for n in tree.body
            if isinstance(n, ast.FunctionDef)
            and n.name == "_map_exception_to_sync_status"
        ),
        None,
    )
    assert mapper is not None, (
        "the extractor cannot find _map_exception_to_sync_status — it is not "
        "reading the module it claims to read"
    )
    for node in ast.walk(mapper):
        if isinstance(node, ast.Return) and isinstance(node.value, ast.Constant):
            if isinstance(node.value.value, str):
                statuses.add(node.value.value)

    # (2) the typed-arm status constants.
    status_const = _re.compile(r"^[A-Z][A-Z0-9_]*_SYNC_STATUS$")
    for node in tree.body:
        if not (isinstance(node, ast.Assign) and len(node.targets) == 1):
            continue
        target = node.targets[0]
        if not (isinstance(target, ast.Name) and status_const.match(target.id)):
            continue
        value = getattr(ap, target.id, None)
        if isinstance(value, str):
            statuses.add(value)

    # (3) 167 WR-05 — the handler's single typed arm writes `exc.sync_status`,
    # so every class in the transient family is a writer. Read the attribute
    # off each class at RUNTIME: a future subclass declaring a literal status
    # (not a `*_SYNC_STATUS` constant) would be invisible to (2).
    family = [
        obj
        for obj in vars(ap).values()
        if isinstance(obj, type)
        and issubclass(obj, ap.AllocatorHoldingsSyncTransientError)
    ]
    assert len(family) >= 2, (
        "derivation (3) found fewer than the parent and its sign-in subclass"
    )
    statuses.update(cls.sync_status for cls in family)

    # Anti-vacuity: prove the extractor found a non-zero set, and that it saw
    # BOTH derivations rather than one of them silently returning nothing.
    assert statuses, "extracted ZERO writable statuses — the scan is blind"
    assert "revoked" in statuses, (
        "derivation (1) found nothing — the mapping function's returns are "
        "not being seen"
    )
    assert ap.SIGN_IN_FAILED_SYNC_STATUS in statuses, (
        "derivation (2) found nothing — the *_SYNC_STATUS constants are not "
        "being seen"
    )

    missing = sorted(s for s in statuses if s not in ap.SYNC_ERROR_COPY_BY_STATUS)
    assert missing == [], (
        "these statuses can be WRITTEN to api_keys.sync_status but have no "
        "SYNC_ERROR_COPY_BY_STATUS row, so sync_error_copy answers them with "
        f"the generic 'error' sentence, silently: {missing}"
    )


# ===========================================================================
# Phase 167.2.1.1.1.1 (MARKSOURCE) plan 04 — D-01 / D-05 / RESEARCH R-1: an OKX
# account's open profit reaches the legacy book ONCE.
#
# WHY (Rule 9 — intent): ccxt's `okx.parse_trading_balance` sets each currency's
# `total` to OKX's `eq`, and `eq = cashBal + upl`. The derivative rows already
# carry `upl` as `unrealized_pnl_usd`, which `holding_equity_contribution` adds
# to the allocator's AUM, so reading spot from `eq` counted the open profit twice
# (once in the USDT row, once in the derivative row). The oracle is the VENUE'S
# OWN EQUITY, typed by hand below: wallet + spot value + open profit, not a
# number copied off the code under test. The payload is hand-typed in the SHAPE
# of a recorded OKX balance with invented round numbers, and it goes through
# ccxt's REAL parser, so a parser change moves this test rather than a mock.
# ===========================================================================


def _okx_detail(ccy: str, cash_bal: str, upl: str, eq: str) -> dict:
    """One `data[0].details[*]` entry of OKX's /api/v5/account/balance."""
    return {
        "ccy": ccy,
        "cashBal": cash_bal,
        "upl": upl,
        "eq": eq,
        "availEq": eq,
        "availBal": cash_bal,
        "frozenBal": "0",
    }


def _okx_balance_payload(details: list[dict]) -> dict:
    return {"code": "0", "msg": "", "data": [{"uTime": "1777638170357", "details": details}]}


async def real_okx_parse_balance(payload: dict) -> dict:
    """ccxt's REAL ``okx.parse_trading_balance`` on ``payload``. No credentials,
    no network; the instance is closed in ``finally``."""
    import copy as _copy

    ex = ccxt.okx({})
    try:
        return ex.parse_trading_balance(_copy.deepcopy(payload))
    finally:
        await ex.close()


@pytest.mark.asyncio
async def test_okx_spot_rows_take_the_cash_balance(monkeypatch):
    """R-1 / D-01: the OKX spot quantity is the wallet `cashBal`, not ccxt's
    `eq`; spot value plus the derivative's open profit is the venue's equity
    ONCE (134000 typed: 100000 + 0.5 x 60000 + 4000), where the `eq` read gave
    138000."""
    from services import allocator_positions as ap
    from services.holding_equity import holding_equity_contribution

    parsed = await real_okx_parse_balance(
        _okx_balance_payload([
            _okx_detail("USDT", cash_bal="100000", upl="4000", eq="104000"),
            _okx_detail("BTC", cash_bal="0.5", upl="0", eq="0.5"),
        ])
    )
    # The premise of the override: ccxt really does read `eq`.
    assert parsed["total"]["USDT"] == 104000.0

    mock_exchange = AsyncMock()
    mock_exchange.id = "okx"
    mock_exchange.fetch_balance = AsyncMock(return_value=parsed)
    mock_exchange.fetch_tickers = AsyncMock(return_value={"BTC/USDT": {"last": 60000.0}})

    async def _one_perp(*_a, **_kw):
        return [
            {
                "symbol": "BTCUSDT",
                "side": "long",
                "size_base": 0.1,
                "size_usd": 6000.0,
                "entry_price": 20000.0,
                "mark_price": 60000.0,
                "unrealized_pnl": 4000.0,
                "exchange": "okx",
            }
        ]

    monkeypatch.setattr(ap, "fetch_positions", _one_perp)

    rows, warning = await fetch_allocator_holdings("okx", mock_exchange)
    assert warning is None

    spot = {r["symbol"]: r for r in rows if r["holding_type"] == "spot"}
    deriv = [r for r in rows if r["holding_type"] == "derivative"]
    assert spot["USDT"]["quantity"] == 100000.0
    assert spot["USDT"]["value_usd"] == 100000.0
    assert spot["BTC"]["value_usd"] == pytest.approx(30000.0)
    assert len(deriv) == 1 and deriv[0]["unrealized_pnl_usd"] == 4000.0

    contributions = [holding_equity_contribution(r) for r in rows]
    assert None not in contributions
    assert sum(c for c in contributions if c is not None) == pytest.approx(134000.0)


@pytest.mark.asyncio
async def test_okx_without_cash_balances_keeps_ccxt_totals(monkeypatch, caplog):
    """A balance with no parseable `cashBal` keeps ccxt's totals (the bare-dict
    behaviour every earlier test relies on) and says so in ONE warning log line
    that carries a count and no figure."""
    import logging

    from services import allocator_positions as ap

    mock_exchange = AsyncMock()
    mock_exchange.id = "okx"
    mock_exchange.fetch_balance = AsyncMock(
        return_value={"total": {"USDT": 4321.0, "BTC": 0.25}}
    )
    mock_exchange.fetch_tickers = AsyncMock(return_value={"BTC/USDT": {"last": 60000.0}})

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    with caplog.at_level(logging.WARNING, logger=ap.logger.name):
        rows, warning = await fetch_allocator_holdings("okx", mock_exchange)

    assert warning is None
    qty = {r["symbol"]: r["quantity"] for r in rows if r["holding_type"] == "spot"}
    assert qty == {"USDT": 4321.0, "BTC": 0.25}

    lines = [r.getMessage() for r in caplog.records if "cashBal" in r.getMessage()]
    assert len(lines) == 1, lines
    assert "2" in lines[0]
    for figure in ("4321", "0.25"):
        assert figure not in lines[0]


# ===========================================================================
# Phase 167.2.1.1.1.1 (MARKSOURCE) plan 04 — D-02 for the holdings poll
# (RESEARCH inventory row 5): a missing price is a NAMED GAP, never a measured
# $0; stable-value assets are 1.0 by the one rule the reconstruct anchor uses.
#
# WHY (Rule 9 — intent): `allocator_holdings.value_usd` feeds the allocator's AUM
# and the legacy curve. A balance whose ticker answered nothing used to be stored
# as `mark_price` 0.0 with no flag, indistinguishable from "this holds nothing", so
# the day silently under-reported the book. The gap encoding is `mark_price <= 0`
# (what `holding_marks` skips) plus `price_gap` in `raw_payload`, so a reader can
# tell a gap from a measured zero, and the user is told in fixed copy.
# ===========================================================================


def _gap_exchange(*, tickers=None, bulk_raises=False, single_raises=False) -> AsyncMock:
    """A binance-shaped mock holding 0.5 BTC and 1000 USDT whose ticker side is
    controlled. `single_raises` makes the per-symbol fallback fail too."""
    ex = AsyncMock()
    ex.id = "binance"
    ex.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    ex.fetch_balance = AsyncMock(return_value={"total": {"BTC": 0.5, "USDT": 1000.0}})
    if bulk_raises:
        ex.fetch_tickers = AsyncMock(side_effect=ccxt.ExchangeError("bulk not supported"))
    else:
        ex.fetch_tickers = AsyncMock(return_value=tickers if tickers is not None else {})
    if single_raises:
        ex.fetch_ticker = AsyncMock(side_effect=ccxt.ExchangeError("no such market"))
    else:
        ex.fetch_ticker = AsyncMock(return_value={})
    return ex


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "exchange_kwargs",
    [
        pytest.param({"tickers": {}}, id="bulk-omitted-the-symbol"),
        pytest.param({"tickers": {"BTC/USDT": {"last": None}}}, id="last-none"),
        pytest.param({"tickers": {"BTC/USDT": {"last": 0}}}, id="last-zero"),
        pytest.param({"tickers": {"BTC/USDT": {"last": -1.0}}}, id="last-negative"),
        pytest.param({"tickers": {"BTC/USDT": {"last": float("nan")}}}, id="last-nan"),
        pytest.param({"bulk_raises": True, "single_raises": True}, id="bulk-and-single-raised"),
    ],
)
async def test_price_rule_poll_gap_is_not_zero(monkeypatch, exchange_kwargs):
    """D-02: an asset whose ticker gives no usable `last` is a gap row, never a
    measured $0, and the user is told in fixed copy naming no symbol."""
    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    rows, warning = await fetch_allocator_holdings("binance", _gap_exchange(**exchange_kwargs))

    by_symbol = {r["symbol"]: r for r in rows}
    btc = by_symbol["BTC"]
    assert btc["quantity"] == 0.5
    assert btc["mark_price"] == 0.0
    assert btc["value_usd"] == 0.0
    assert btc["raw_payload"]["price_gap"] is True

    usdt = by_symbol["USDT"]
    assert usdt["mark_price"] == 1.0 and usdt["value_usd"] == 1000.0
    assert "price_gap" not in usdt["raw_payload"]

    assert warning == ap.SPOT_PRICE_GAP_NOTE.format(venue="Binance")
    assert "BTC" not in warning
    assert "bulk not supported" not in warning and "no such market" not in warning


@pytest.mark.asyncio
async def test_price_rule_poll_priced_asset_is_not_a_gap(monkeypatch):
    """The other direction: a usable `last` is a priced row with no gap flag and
    no warning, so the gap path cannot be reached by every asset."""
    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    rows, warning = await fetch_allocator_holdings(
        "binance", _gap_exchange(tickers={"BTC/USDT": {"last": 50000.0}})
    )
    btc = next(r for r in rows if r["symbol"] == "BTC")
    assert btc["mark_price"] == 50000.0
    assert btc["value_usd"] == pytest.approx(25000.0)
    assert "price_gap" not in btc["raw_payload"]
    assert warning is None


@pytest.mark.asyncio
async def test_poll_gap_and_derivative_failure_both_survive(monkeypatch):
    """When the derivative arm also failed, both sentences reach the user: the
    derivative note first, one space, then the gap note."""
    from services import allocator_positions as ap

    async def _down(*_a, **_kw):
        raise ccxt.ExchangeNotAvailable("down")

    monkeypatch.setattr(ap, "fetch_positions", _down)

    _rows, warning = await fetch_allocator_holdings("binance", _gap_exchange(tickers={}))
    assert warning == (
        ap.DERIVATIVE_FETCH_FAILED_NOTE.format(venue="Binance")
        + " "
        + ap.SPOT_PRICE_GAP_NOTE.format(venue="Binance")
    )


@pytest.mark.asyncio
async def test_poll_stable_value_assets_are_one(monkeypatch):
    """D-02 'one documented rule': USDE, PYUSD and USDB are valued at 1.0 with no
    ticker call, the rule the reconstruct anchor already applies. Without it a
    USDE balance with no USDE/USDT market would become a gap row every day."""
    from services import allocator_positions as ap

    ex = AsyncMock()
    ex.id = "binance"
    ex.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    ex.fetch_balance = AsyncMock(
        return_value={"total": {"USDE": 50.0, "PYUSD": 25.0, "USDB": 5.0}}
    )

    def _fail(*_a, **_kw):
        raise AssertionError("no ticker call is allowed for a stable-value asset")

    ex.fetch_tickers = AsyncMock(side_effect=_fail)
    ex.fetch_ticker = AsyncMock(side_effect=_fail)

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    rows, warning = await fetch_allocator_holdings("binance", ex)
    assert warning is None
    assert {r["symbol"]: (r["mark_price"], r["value_usd"]) for r in rows} == {
        "USDE": (1.0, 50.0),
        "PYUSD": (1.0, 25.0),
        "USDB": (1.0, 5.0),
    }
    ex.fetch_tickers.assert_not_called()
    ex.fetch_ticker.assert_not_called()


def test_spot_price_gap_note_is_product_copy():
    """Copy-class gate (151-UI-SPEC) for the new warning: one sentence, venue in
    product casing, no jargon, and no retry promise (CONTEXT D-10): a poll that
    finds no price gives no promise a later poll will. It is rendered verbatim
    in the browser."""
    from services.allocator_positions import SPOT_PRICE_GAP_NOTE

    text = SPOT_PRICE_GAP_NOTE.format(venue="OKX")
    assert text == "Couldn't read a price for some OKX balances."
    assert "retry" not in text
    assert " -- " not in text and " - " not in text
    assert text.endswith(".")
    assert text.count(".") == 1
    assert "{" not in text and "}" not in text
    for jargon in ("Error", "Exception", "None", "()", "_"):
        assert jargon not in text, f"leaks jargon {jargon!r}"


# ===========================================================================
# Phase 167.2.1.1.1.1 review round 1 — topic A (the holdings poll).
# WR-01 (OKX cashBal only when the derivative read succeeded), SF-M3 (the OKX
# cashBal extractor and the left-on-eq count are loud; only ccxt's own keys are
# overridden), SF-M4 (ticker failures are logged; a 429 propagates).
# ===========================================================================


@pytest.mark.asyncio
async def test_okx_derivative_failure_keeps_eq_so_open_profit_is_counted_once(monkeypatch):
    """WR-01: when the OKX positions read fails, the spot rows are the ONLY place
    the open profit can live, so they keep ccxt's `eq` (104000 = 100000 + 4000 upl).
    The `cashBal` override (100000) would sum the book short by the whole upl."""
    from services import allocator_positions as ap

    parsed = await real_okx_parse_balance(
        _okx_balance_payload([_okx_detail("USDT", cash_bal="100000", upl="4000", eq="104000")])
    )
    mock_exchange = AsyncMock()
    mock_exchange.id = "okx"
    mock_exchange.fetch_balance = AsyncMock(return_value=parsed)
    mock_exchange.fetch_tickers = AsyncMock(return_value={})

    async def _down(*_a, **_kw):
        raise ccxt.ExchangeNotAvailable("down")

    monkeypatch.setattr(ap, "fetch_positions", _down)

    rows, warning = await fetch_allocator_holdings("okx", mock_exchange)

    assert warning == ap.DERIVATIVE_FETCH_FAILED_NOTE.format(venue="OKX")
    assert [(r["symbol"], r["quantity"], r["value_usd"]) for r in rows] == [
        ("USDT", 104000.0, 104000.0)
    ]


@pytest.mark.asyncio
async def test_okx_cash_balance_override_ignores_a_currency_ccxt_does_not_know(monkeypatch):
    """SF-M3: OKX's raw `ccy` can differ from ccxt's common code (AE -> AET). A
    cashBal for a code absent from ccxt's totals must NOT add a phantom row."""
    from services import allocator_positions as ap

    mock_exchange = AsyncMock()
    mock_exchange.id = "okx"
    mock_exchange.fetch_balance = AsyncMock(
        return_value={
            "total": {"USDT": 104000.0, "AET": 5.0},
            "info": _okx_balance_payload([
                _okx_detail("USDT", cash_bal="100000", upl="4000", eq="104000"),
                _okx_detail("AE", cash_bal="5", upl="0", eq="5"),
            ]),
        }
    )
    mock_exchange.fetch_tickers = AsyncMock(return_value={"AET/USDT": {"last": 2.0}})

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    rows, _warning = await fetch_allocator_holdings("okx", mock_exchange)
    assert {r["symbol"]: r["quantity"] for r in rows} == {"USDT": 100000.0, "AET": 5.0}


def test_okx_cash_balance_parse_failure_names_the_exception_class(caplog):
    """SF-M3: a parse failure must not be indistinguishable from a missing field."""
    import logging

    from services import allocator_positions as ap

    with caplog.at_level(logging.WARNING, logger=ap.logger.name):
        assert ap._extract_okx_cash_balances({"data": ["not a dict"]}) == {}
    assert any("AttributeError" in r.getMessage() for r in caplog.records), [
        r.getMessage() for r in caplog.records
    ]


@pytest.mark.asyncio
async def test_okx_left_on_eq_is_logged_at_error(monkeypatch, caplog):
    """SF-M3: a currency left on `eq` means the double count can be back, so it
    is an ERROR (the level this module sends to Sentry), not a warning."""
    import logging

    from services import allocator_positions as ap

    mock_exchange = AsyncMock()
    mock_exchange.id = "okx"
    mock_exchange.fetch_balance = AsyncMock(return_value={"total": {"USDT": 4321.0}})
    mock_exchange.fetch_tickers = AsyncMock(return_value={})

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    with caplog.at_level(logging.WARNING, logger=ap.logger.name):
        await fetch_allocator_holdings("okx", mock_exchange)
    levels = [r.levelno for r in caplog.records if "cashBal" in r.getMessage()]
    assert levels == [logging.ERROR]


@pytest.mark.asyncio
async def test_bulk_ticker_failure_is_logged_with_the_exception_class(monkeypatch, caplog):
    """SF-M4: the bulk fetch_tickers fallback was silent."""
    import logging

    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    ex = _gap_exchange(bulk_raises=True)
    ex.fetch_ticker = AsyncMock(return_value={"last": 50000.0})
    with caplog.at_level(logging.WARNING, logger=ap.logger.name):
        rows, _ = await fetch_allocator_holdings("binance", ex)
    assert next(r for r in rows if r["symbol"] == "BTC")["mark_price"] == 50000.0
    assert any("ExchangeError" in r.getMessage() for r in caplog.records), [
        r.getMessage() for r in caplog.records
    ]


@pytest.mark.asyncio
async def test_per_symbol_ticker_failures_are_logged_once_with_count(monkeypatch, caplog):
    """SF-M4: the per-symbol `except: continue` was silent."""
    import logging

    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    with caplog.at_level(logging.WARNING, logger=ap.logger.name):
        await fetch_allocator_holdings(
            "binance", _gap_exchange(bulk_raises=True, single_raises=True)
        )
    lines = [r.getMessage() for r in caplog.records if "fetch_ticker " in r.getMessage()]
    assert len(lines) == 1, lines
    assert "1" in lines[0] and "ExchangeError" in lines[0]


@pytest.mark.asyncio
@pytest.mark.parametrize("where", ["bulk", "single"])
async def test_ticker_rate_limit_propagates_to_the_429_backoff(monkeypatch, where):
    """SF-M4: a 429 on a ticker read must reach the handler's RateLimitExceeded arm
    (which stamps the per-exchange cooldown), not be swallowed into a price gap."""
    from services import allocator_positions as ap

    async def _no_positions(*_a, **_kw):
        return []

    monkeypatch.setattr(ap, "fetch_positions", _no_positions)

    ex = _gap_exchange(bulk_raises=True)
    if where == "bulk":
        ex.fetch_tickers = AsyncMock(side_effect=ccxt.RateLimitExceeded("429"))
    else:
        ex.fetch_ticker = AsyncMock(side_effect=ccxt.RateLimitExceeded("429"))
    with pytest.raises(ccxt.RateLimitExceeded):
        await fetch_allocator_holdings("binance", ex)


# ---------------------------------------------------------------------------
# FX-04 (292-01): OKX spot and derivative rows carry a stored unit, or none
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_okx_spot_rows_carry_unit_bybit_does_not():
    """An OKX spot row names its asset code as its quantity unit; a Bybit row built by the
    same function carries no ``quantity_unit`` key at all."""
    parsed = await real_okx_parse_balance(
        _okx_balance_payload([
            _okx_detail("USDT", cash_bal="100", upl="0", eq="100"),
            _okx_detail("BTC", cash_bal="0.5", upl="0", eq="0.5"),
        ])
    )
    okx = AsyncMock()
    okx.id = "okx"
    okx.fetch_balance = AsyncMock(return_value=parsed)
    okx.fetch_tickers = AsyncMock(return_value={"BTC/USDT": {"last": 60000.0}})
    okx_rows, _ = await fetch_allocator_holdings("okx", okx)
    spot = {r["symbol"]: r for r in okx_rows if r["holding_type"] == "spot"}
    assert spot["BTC"]["quantity_unit"] == "BTC"
    assert spot["USDT"]["quantity_unit"] == "USDT"

    bybit = AsyncMock()
    bybit.id = "bybit"
    bybit.fetch_balance = AsyncMock(return_value={"total": {"BTC": 0.5}, "info": {}})
    bybit.fetch_tickers = AsyncMock(return_value={"BTC/USDT": {"last": 60000.0}})
    bybit_rows, _ = await fetch_allocator_holdings("bybit", bybit)
    bybit_spot = [r for r in bybit_rows if r["holding_type"] == "spot"]
    assert bybit_spot and all("quantity_unit" not in r for r in bybit_spot)


@pytest.mark.asyncio
@pytest.mark.parametrize("code", ["1INCH3L", "ABCDEFGHIJK"])
async def test_okx_spot_row_with_a_non_conforming_asset_code_writes_no_unit(code):
    """allocator_holdings_quantity_unit_code is ``^[A-Z]{2,10}$`` and one upsert carries a
    key's whole batch, so a code the CHECK rejects writes no unit and never fails the batch."""
    parsed = await real_okx_parse_balance(
        _okx_balance_payload([
            _okx_detail("BTC", cash_bal="0.5", upl="0", eq="0.5"),
            _okx_detail(code, cash_bal="10", upl="0", eq="10"),
        ])
    )
    okx = AsyncMock()
    okx.id = "okx"
    okx.fetch_balance = AsyncMock(return_value=parsed)
    okx.fetch_tickers = AsyncMock(return_value={
        "BTC/USDT": {"last": 60000.0}, f"{code}/USDT": {"last": 2.0},
    })
    rows, _ = await fetch_allocator_holdings("okx", okx)
    spot = {r["symbol"]: r for r in rows if r["holding_type"] == "spot"}
    assert set(spot) == {"BTC", code}  # nothing dropped, nothing raised
    assert spot["BTC"]["quantity_unit"] == "BTC"
    assert "quantity_unit" not in spot[code]


@pytest.mark.asyncio
async def test_okx_derivative_row_with_a_non_conforming_settle_writes_no_unit():
    """A market whose settle code fails the CHECK pattern gives a derivative row with no
    ``quantity_unit`` key; the row itself is still written in USD."""
    from services import allocator_positions as ap
    from tests.test_okx_inverse_positions import INST, POS, parse_okx

    markets, pos = parse_okx(INST, POS)
    # ccxt marks a market inverse only when settle == base, so a real market cannot carry a
    # bad settle AND be inverse; the market is edited to put the guard under test.
    markets = {pos["symbol"]: {**markets[pos["symbol"]], "settle": "1INCH3L"}}
    assert markets[pos["symbol"]]["inverse"] is True
    exchange = AsyncMock()
    exchange.id = "okx"
    exchange.markets = markets
    exchange.fetch_positions = AsyncMock(return_value=[pos])
    rows = await ap._fetch_derivative_rows("okx", exchange)
    assert len(rows) == 1
    assert "quantity_unit" not in rows[0]
    assert rows[0]["value_usd"] == pytest.approx(200.0)
