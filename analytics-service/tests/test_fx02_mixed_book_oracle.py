"""291 FX-02, SC-1: a USD, a BTC and a EUR key in one book, summed by hand.

A fourth key in GBP, which has no price source, is named in ``key_omissions`` and adds
nothing: the EUR key left that list, a unit nobody can price did not.

Each key goes through the real key-mode derive over the offline MT5 transport, and the three
persisted rows go through the real allocator compose job. Every expected figure below is typed
from the arithmetic, never computed by the code under test:

  USD key    100000 USD                                       = 100000
  BTC key    1.0 BTC at the 60000 close of 2026-12-20          =  60000
  EUR key    50000 EUR at the 1.08 ECB fixing of 2026-12-18    =  54000
  book, last day                                               = 214000

The day before the last one the EUR fixing was 1.07 (50000 x 1.07 = 53500), so the book stood
at 213500 and the last day's book return is 500 / 213500, from the exchange rate alone.

The derives run on Monday 2026-12-21: the latest completed day is Sunday the 20th, which has a
BTC close of its own and takes Friday's ECB fixing.
"""
from __future__ import annotations

from typing import Any
from unittest.mock import patch

import pytest

from tests.test_allocator_equity_writer_basis import _compose_job
from tests.test_derive_allocator_equity_job import (
    _EUR_FIXINGS,
    _EUR_NOW,
    _btc_key_deal,
    _csv_rows_by_date,
    _derive_mt5_key,
    _eur_fixings_reader,
    _persisted_ki_payload,
)
from tests.test_mt5_derive_branch import (  # noqa: F401  (autouse: clears the terminal registry)
    _btc_closes_on,
    _reset_mt5_terminal_locks,
)

_DEALS = [_btc_key_deal((2026, 12, day), 0.0) for day in (15, 16, 17, 18)]
_BTC_CLOSES = tuple((f"2026-12-{day}", 60_000.0) for day in range(14, 21))
_FIVE_KEYS = {"api_key_id", "level_usd", "priced_through", "reading_day", "basis"}


async def _member(
    monkeypatch: pytest.MonkeyPatch, key_id: str, currency: str, equity: float
) -> dict[str, Any]:
    """One key's derive, as the compose job will read it: its own return rows and its own
    ``key_inputs`` payload. Every derive sees both price sources, as production does."""
    account = {"equity": equity, "balance": equity, "currency": currency, "login": 123456}
    with patch("services.fx_rates.read_eur_fixings", new=_eur_fixings_reader(_EUR_FIXINGS)):
        result, capture = await _derive_mt5_key(
            monkeypatch,
            account,
            deals=_DEALS,
            btc_closes=_btc_closes_on(*_BTC_CLOSES),
            now=_EUR_NOW,
        )
    assert result.outcome.name == "DONE", (result.error_kind, result.error_message)
    return {
        "id": key_id,
        "returns": _csv_rows_by_date(capture),
        "api_key": {"exchange": "mt5"},
        "payload": _persisted_ki_payload(capture),
    }


@pytest.mark.asyncio
async def test_mixed_book_usd_btc_eur_sums_by_hand(monkeypatch: pytest.MonkeyPatch) -> None:
    """100000 + 1.0 x 60000 + 50000 x 1.08 = 214000."""
    members = [
        await _member(monkeypatch, "K-usd", "USD", 100_000.0),
        await _member(monkeypatch, "K-btc", "BTC", 1.0),
        await _member(monkeypatch, "K-eur", "EUR", 50_000.0),
        await _member(monkeypatch, "K-gbp", "GBP", 40_000.0),
    ]

    payload = await _compose_job(members)

    assert payload["curve"][-1]["date"] == "2026-12-18"
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(214_000.0, abs=1e-6)
    terminals = {t["api_key_id"]: t for t in payload["key_terminals"]}
    assert {key: t["level_usd"] for key, t in terminals.items()} == {
        "K-usd": pytest.approx(100_000.0, abs=1e-6),
        "K-btc": pytest.approx(60_000.0, abs=1e-6),
        "K-eur": pytest.approx(54_000.0, abs=1e-6),
    }
    native = ("native_unit", "native_level", "rate_usd", "rate_day")
    assert [terminals["K-eur"].get(f) for f in native] == [
        "EUR", 50_000.0, 1.08, "2026-12-18"
    ]
    assert [terminals["K-btc"].get(f) for f in native] == [
        "BTC", 1.0, 60_000.0, "2026-12-20"
    ]
    assert set(terminals["K-usd"]) == _FIVE_KEYS
    # The book's own return series, the one performance and risk read, carries the converted
    # EUR leg: (214000 - 213500) / 213500.
    last_return = payload["returns"][-1]
    assert last_return["date"] == "2026-12-18"
    assert last_return["r"] == pytest.approx(500.0 / 213_500.0, abs=1e-12)
    # Only the unit nobody can price is left out, and the EUR key is not named.
    assert payload["key_omissions"] == [{"api_key_id": "K-gbp", "reason": "native_unit"}]
    assert "unpriced_native_keys" not in payload
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
