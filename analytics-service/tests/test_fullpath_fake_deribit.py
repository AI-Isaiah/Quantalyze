"""The Python half of the full-path test, runnable without a database or a browser.

It proves that the fake exchange speaks to the real ccxt client through the product's own proxy
setting, that the real permission check tells the two keys apart, and that the real ledger, NAV
and metrics code arrive at figures worked out by hand. The whole chain runs in CI:
``e2e/full-path.spec.ts``.
"""

from __future__ import annotations

import json
import threading
from collections.abc import Iterator
from datetime import date
from pathlib import Path
from typing import Any

import ccxt.async_support as ccxt
import certifi
import pandas as pd
import pytest

from services.broker_dailies import combine_native_ledger
from services.csv_validator import validate_csv
from services.deribit_ingest import (
    assert_ledger_complete,
    build_deribit_native_ledger,
    fetch_deribit_native_account_state,
)
from services.exchange import aclose_exchange, create_exchange, validate_key_permissions
from services.metrics import compute_all_metrics
from tests import fullpath_fake_deribit as fake

LAST_DAY = date(2026, 4, 11)
CSV = Path(__file__).resolve().parents[2] / "e2e" / "fixtures" / "full-path-returns.csv"


@pytest.fixture
def venue(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    server, cert = fake.make_server(0, LAST_DAY, tmp_path)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    # ccxt trusts certifi's file and nothing else, so hand it a copy with our certificate added.
    trusted = tmp_path / "trusted.pem"
    trusted.write_bytes(Path(certifi.where()).read_bytes() + b"\n" + cert.read_bytes())
    monkeypatch.setattr(certifi, "where", lambda: str(trusted))
    monkeypatch.setenv("WORKER_EGRESS_PROXY_URL", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setenv("WORKER_EGRESS_PROXY_APPLIES_TO_CCXT", "true")
    yield
    server.shutdown()
    server.server_close()


async def _validate(client_id: str, secret: str) -> dict[str, Any]:
    exchange = create_exchange("deribit", client_id, secret)
    try:
        return await validate_key_permissions(exchange)
    finally:
        await aclose_exchange(exchange)


async def test_only_the_read_only_key_with_its_own_secret_is_accepted(venue: None) -> None:
    good = await _validate("fullpath-read-only", "fullpath-read-only-secret")
    assert (good["valid"], good["read_only"], good["error_code"]) == (True, True, None)

    can_trade = await _validate("fullpath-can-trade", "fullpath-can-trade-secret")
    assert (can_trade["valid"], can_trade["read_only"]) == (False, False)
    assert can_trade["error_code"] == "TRADE_SCOPE"

    wrong_secret = await _validate("fullpath-read-only", "another-secret")
    assert wrong_secret["valid"] is False


async def test_no_other_host_is_reachable_through_the_fake(venue: None) -> None:
    exchange = create_exchange("binance", "not-a-key", "not-a-secret")
    try:
        with pytest.raises(ccxt.BaseError) as refused:
            await exchange.fetch_time()
        assert getattr(refused.value.__cause__, "status", None) == 502
    finally:
        await aclose_exchange(exchange)


async def test_statement_figures(venue: None) -> None:
    """By hand, from the statement in ``fullpath_fake_deribit`` (100 return days, 2 to 101):

    total     1.10 x 0.90 x 1.05 x 0.99 - 1                    = +0.029105
    max loss  peak 1.10 on day 11, 0.99 on day 21: 0.99/1.10-1 = -0.10
    Sharpe    sum 0.04, mean 0.0004; squares 0.0100 + 0.0100 + 0.0025 + 0.0001 = 0.0226
              variance (0.0226 - 100 x 0.0004^2) / 99 = 0.022584 / 99 = 0.00022812, root 0.0151037
              0.0004 / 0.0151037 x sqrt(365) = 0.0264836 x 19.10497  = 0.50597
    Counting the second deposit (10,395) as profit would make the total about +110 %.
    """
    exchange = create_exchange("deribit", "fullpath-read-only", "fullpath-read-only-secret")
    try:
        state = await fetch_deribit_native_account_state(exchange)
        ledger, completeness = await build_deribit_native_ledger(exchange, account_state=state)
        assert_ledger_complete(completeness)
    finally:
        await aclose_exchange(exchange)
    returns, _meta = combine_native_ledger(ledger, completeness.indexable_currencies)
    returns = returns.dropna()

    assert len(returns) == 100
    assert returns.index[-1].date() == LAST_DAY
    metrics = compute_all_metrics(returns, periods_per_year=365).metrics_json
    assert metrics["cumulative_return"] == pytest.approx(0.029105, abs=1e-6)
    assert metrics["max_drawdown"] == pytest.approx(-0.10, abs=1e-6)
    assert metrics["sharpe"] == pytest.approx(0.50597, abs=1e-4)


def test_csv_figures() -> None:
    """By hand, from ``e2e/fixtures/full-path-returns.csv`` (100 days, 1 January to 10 April 2026):
    day 10 +20 %, day 20 -10 %, day 30 -5 %, day 100 +2 %, every other day 0.

    total     1.20 x 0.90 x 0.95 x 1.02 - 1                    = +0.04652
    max loss  from the peak on day 10: 0.90 x 0.95 - 1         = -0.145
    Sharpe    sum 0.07, mean 0.0007; squares 0.0400 + 0.0100 + 0.0025 + 0.0004 = 0.0529
              variance (0.0529 - 100 x 0.0007^2) / 99 = 0.052851 / 99 = 0.00053385, root 0.0231052
              0.0007 / 0.0231052 x sqrt(365) = 0.0302962 x 19.10497  = 0.57881
    """
    answer = validate_csv(CSV.read_bytes(), "daily_returns")
    assert answer["ok"] is True, json.dumps(answer, default=str)[:500]
    rows = answer["daily_returns_series"]
    assert len(rows) == 100
    assert str(rows[-1]["date"])[:10] == "2026-04-10"
    returns = pd.Series(
        [r["daily_return"] for r in rows], index=pd.DatetimeIndex([r["date"] for r in rows])
    )
    metrics = compute_all_metrics(returns, periods_per_year=365).metrics_json
    assert metrics["cumulative_return"] == pytest.approx(0.04652, abs=1e-6)
    assert metrics["max_drawdown"] == pytest.approx(-0.145, abs=1e-6)
    assert metrics["sharpe"] == pytest.approx(0.57881, abs=1e-4)
