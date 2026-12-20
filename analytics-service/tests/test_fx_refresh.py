"""Tests for POST /api/fx-refresh (analytics-service/routers/cron.py) and the
refresh chain behind it (analytics-service/services/fx_rates.py).

Phase 290 FXRATES plan 01. The ECB EUR/USD reference fixing
(``EXR.D.USD.EUR.SP00.A``, USD per 1 EUR) is stored every night by its own job,
kept apart from the BTC refresh so an FX failure pages as FX
(``FX_REFRESH_FAILED``) and not as "BTC stale".

WHY each arm exists (intent, not behaviour):

* The tracer pins the whole path on the REAL Easter 2026 calendar (Good Friday
  2026-04-03 and Easter Monday 2026-04-06 are TARGET closing days, so the ECB
  publishes nothing on them): the window starts from the newest EUR fixing and
  NOT from the BTC rows that sit in the same table, the values are stored as the
  ECB publishes them (USD per 1 EUR, never inverted: one inversion makes EUR 100k
  read as USD 92.6k), the ECB's write overwrites a stored row with its value (Frankfurter's never does), and
  the 200 body is read back
  from the table. The rates are synthetic 4-decimal values on that calendar.
* The clock is PINNED IN THE PAST (``_NOW``): a handler that read the real clock
  would compute a yesterday months after every seeded row and answer 500, so the
  pin itself proves the handler reads the pinnable clock.
* The middleware arm proves the route sits under ``/api`` where the global
  ``X-Service-Key`` guard runs: a request without the key must never reach the
  refresh (anyone could otherwise make the service hit the ECB host).
* The deadline arm proves a refresh that outlives its bound is a 500, never a 503
  (a 503 trips the shared TypeScript breaker, and a stale FX feed must not be
  able to do that).
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from fastapi.testclient import TestClient

from routers import cron as cron_mod
from services import fx_rates
from tests.app_factory import build_test_app
from tests.fx_fakes import (
    FakeFxStore,
    RecordingTransport,
    ecb_csv_body,
    frankfurter_body,
    mock_transport,
)

ROUTE = "/api/fx-refresh"

# Tuesday after Easter Monday 2026, 00:20Z. In the PAST on purpose (see the
# module docstring).
_NOW = datetime(2026, 4, 7, 0, 20, tzinfo=timezone.utc)

# Synthetic 4-decimal rates on the real TARGET calendar (label: NOT ECB values).
_RATES = {
    "2026-03-23": "1.0801",
    "2026-03-24": "1.0812",
    "2026-03-25": "1.0823",
    "2026-03-26": "1.0834",
    "2026-03-27": "1.0845",
    "2026-03-30": "1.0856",
    "2026-03-31": "1.0867",
    "2026-04-01": "1.0878",
    "2026-04-02": "1.0889",
}
_STORED_DAYS = [
    "2026-03-23",
    "2026-03-24",
    "2026-03-25",
    "2026-03-26",
    "2026-03-27",
    "2026-03-30",
    "2026-03-31",
]
_ECB_DAYS = [
    "2026-03-24",
    "2026-03-25",
    "2026-03-26",
    "2026-03-27",
    "2026-03-30",
    "2026-03-31",
    "2026-04-01",
    "2026-04-02",
]


def _seed_easter(store: FakeFxStore) -> None:
    """EUR on the seven weekdays 2026-03-23..2026-03-31 and BTC rows that are NEWER
    than any EUR row (2026-04-05 and 2026-04-06), so a window or a read-back that
    ignores the symbol is visible."""
    store.seed([("EUR", d, _RATES[d]) for d in _STORED_DAYS])
    store.seed([("BTC", "2026-04-05", "66000.5"), ("BTC", "2026-04-06", "66500.25")])


def _ecb_ok_handler(days: list[str]) -> Any:
    body = ecb_csv_body([(d, _RATES[d]) for d in days])

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=body, headers={"content-type": "text/csv"})

    return handler


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch) -> FakeFxStore:
    fake = FakeFxStore()
    monkeypatch.setattr(fx_rates, "get_supabase", lambda: fake)
    monkeypatch.setattr(fx_rates, "_utc_now", lambda: _NOW)
    return fake


@pytest.fixture
def client(store: FakeFxStore) -> Iterator[TestClient]:
    app = build_test_app(cron_mod.router)
    yield TestClient(app, raise_server_exceptions=False)


def _install(
    monkeypatch: pytest.MonkeyPatch, handler: Any
) -> RecordingTransport:
    transport = mock_transport(handler)
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)
    return transport


def test_tracer_easter_2026_stores_the_ecb_fixings_and_answers_from_the_table(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The whole slice: window from the EUR rows only, values stored unchanged,
    overwriting upsert, 200 body read back from the table."""
    _seed_easter(store)
    btc_before = store.snapshot("BTC")
    transport = _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "symbol": "EUR",
        "through": "2026-04-02",
        "points": 8,
        "source": "ecb",
    }
    # One ECB request, aimed at the newest EUR fixing (03-31) minus 7 days. The
    # BTC rows are newer (04-06): a window computed from them would start on
    # 2026-03-30 (04-06 minus 7), not 2026-03-24.
    assert len(transport.urls) == 1
    url = transport.urls[0]
    assert url.host == "data-api.ecb.europa.eu"
    assert url.path == "/service/data/EXR/D.USD.EUR.SP00.A"
    params = dict(url.params)
    assert params["format"] == "csvdata"
    assert params["detail"] == "dataonly"
    assert params["startPeriod"] == "2026-03-24"
    # The two new fixings are stored with the CSV values, unchanged (USD per 1
    # EUR, never inverted).
    for day in ("2026-04-01", "2026-04-02"):
        stored = store.value("EUR", day)
        assert stored is not None, day
        assert Decimal(str(stored)) == Decimal(_RATES[day]), day
    # The BTC rows are byte-identical.
    assert store.snapshot("BTC") == btc_before
    # One overwriting upsert (the source's current value wins), EUR rows only.
    assert len(store.upserts) == 1
    assert store.upsert_kwargs[0] == {
        "on_conflict": "symbol,date",
        "ignore_duplicates": False,
    }
    assert {r["symbol"] for r in store.upserts[0]} == {"EUR"}


@pytest.mark.asyncio
async def test_missing_service_key_is_refused_by_the_middleware(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The route is under /api, so the global key guard refuses a caller without
    the key and the refresh is never awaited."""
    import main

    monkeypatch.setattr(main, "SERVICE_KEY", "a-real-service-key-value")
    mock = AsyncMock(
        return_value={"symbol": "EUR", "through": "2026-04-02", "points": 1, "source": "ecb"}
    )
    monkeypatch.setattr(fx_rates, "refresh_eur_fixings", mock)

    transport = httpx.ASGITransport(app=main.app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        resp = await ac.post(ROUTE)

    assert resp.status_code == 401, resp.text
    mock.assert_not_awaited()


def test_refresh_past_its_deadline_answers_500_and_captures(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """A refresh that outlives its deadline is a 500 (never a 503) in the FX
    envelope, logged and captured once, so the service answers before the
    TypeScript seam gives up. The refresh sleeps a bounded 1.0 s and then returns a
    VALID body, so a neutered run (no deadline) finishes with a 200 instead of
    hanging."""
    monkeypatch.setattr(cron_mod, "_FX_REFRESH_DEADLINE_S", 0.05)

    async def _slow(today: Any) -> dict[str, Any]:
        await asyncio.sleep(1.0)
        return {"symbol": "EUR", "through": "2026-04-02", "points": 1, "source": "ecb"}

    monkeypatch.setattr(fx_rates, "refresh_eur_fixings", _slow)
    capture = MagicMock()
    monkeypatch.setattr(cron_mod.sentry_sdk, "capture_exception", capture)

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503
    envelope = resp.json()["detail"]
    assert envelope["code"] == "FX_REFRESH_FAILED"
    assert envelope["retryable"] is False
    assert envelope["dependency"] is None
    assert envelope["detail"].startswith("FX refresh")
    assert "deadline" in envelope["detail"]
    assert any("deadline" in r.getMessage() for r in caplog.records)
    capture.assert_called_once()
    assert isinstance(capture.call_args.args[0], TimeoutError)


# --- Task 2: Frankfurter fallback, a bad batch, the timeout chain ----------------


def test_route_frankfurter_answers_when_the_ecb_times_out(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A Good Friday window start (2026-04-03: the newest stored fixing is Friday
    2026-04-10, minus 7 days) with the ECB timing out: Frankfurter answers, its
    first row (2026-04-02) PRECEDES the requested start and is stored under its own
    date, and the read-back reaches back to it."""
    monkeypatch.setattr(fx_rates, "_utc_now", lambda: datetime(2026, 4, 14, 0, 20, tzinfo=timezone.utc))
    fr = [
        ("2026-04-02", 1.0889),
        ("2026-04-07", 1.0900),
        ("2026-04-08", 1.0911),
        ("2026-04-09", 1.0922),
        ("2026-04-10", 1.0933),
        ("2026-04-13", 1.0944),
    ]
    # Everything Frankfurter returns EXCEPT 04-13 is already stored with its value.
    store.seed([("EUR", d, v) for d, v in fr[:-1]])
    store.seed([("BTC", "2026-04-13", "66000.5")])

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "data-api.ecb.europa.eu":
            raise httpx.ReadTimeout("read timed out", request=request)
        return httpx.Response(200, text=frankfurter_body(fr))

    transport = _install(monkeypatch, handler)

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "symbol": "EUR",
        "through": "2026-04-13",
        "points": 6,
        "source": "frankfurter",
    }
    assert [u.host for u in transport.urls] == [
        "data-api.ecb.europa.eu",
        "api.frankfurter.dev",
    ]
    assert dict(transport.urls[1].params)["from"] == "2026-04-03"
    assert store.value("EUR", "2026-04-13") == 1.0944
    # The read-back began at the earliest RETURNED date, not the requested one.
    reads = [
        c for call in store.selects for c in call if c[0] == "gte" and c[1] == "date"
    ]
    assert reads and reads[-1][2] == "2026-04-02"


def test_route_bad_batch_writes_nothing(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A batch with one non-positive row and Frankfurter down is a 500 and NOT A
    SINGLE row of the batch is written (no partial batch)."""
    _seed_easter(store)
    before = dict(store.store)
    body = ecb_csv_body(
        [("2026-04-01", _RATES["2026-04-01"]), ("2026-04-02", "0")]
    )

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "data-api.ecb.europa.eu":
            return httpx.Response(200, text=body)
        return httpx.Response(503, text="busy")

    _install(monkeypatch, handler)

    resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.json()["detail"]["code"] == "FX_REFRESH_FAILED"
    assert store.store == before
    assert store.upserts == []


def test_chain_sizing_is_pinned_to_the_railway_measurement() -> None:
    """The chain is sized from the 2026-12-20 measurement from inside the PROD
    container: ECB uncached requests took 4-40 s (one 39.8 s, one ReadTimeout at
    30 s, the full history 90 s); Frankfurter took 0.1-6.5 s. So the ECB total bound
    must exceed about 45 s, Frankfurter's can be short, and the service deadline
    must leave room for the fallback and the three database calls (otherwise it
    cancels Frankfurter before it runs)."""
    assert fx_rates.ECB_TIMEOUT_S >= 45.0
    assert fx_rates.FRANKFURTER_TIMEOUT_S <= 15.0
    assert cron_mod._FX_REFRESH_DEADLINE_S >= (
        fx_rates.ECB_TIMEOUT_S + fx_rates.FRANKFURTER_TIMEOUT_S + 15.0
    )


# --- Task 3: every failure arm is a 500 FX_REFRESH_FAILED -------------------------
#
# WHY: the cron runner only alarms on a non-2xx, and the alarm must read as FX. So
# every arm answers HTTP 500 in the FX envelope (never 503: the shared TypeScript
# breaker counts only a 503), is captured to Sentry exactly once, and puts only type
# names, dates and counts in its detail and its logs: an upstream message can carry
# a URL, and a rate value in a log of a public repo's PROD output is noise at best.
# Each injected error carries an https:// URL in its message, so the "no http"
# assertions can fail.

_EXTRA_RATES = {
    "2026-04-07": "1.0900",
    "2026-04-08": "1.0911",
    "2026-04-09": "1.0922",
}
_ALL_RATE_STRINGS = sorted({*_RATES.values(), *_EXTRA_RATES.values(), "1.0999"})


def _capture(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    capture = MagicMock()
    monkeypatch.setattr(cron_mod.sentry_sdk, "capture_exception", capture)
    return capture


def _fx_failure(
    resp: Any, capture: MagicMock, caplog: pytest.LogCaptureFixture, *, prefix: str = "FX refresh"
) -> str:
    """The shared contract of every failure arm; returns the detail sentence."""
    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503
    envelope = resp.json()["detail"]
    assert envelope["code"] == "FX_REFRESH_FAILED"
    assert envelope["retryable"] is False
    assert envelope["dependency"] is None
    detail: str = envelope["detail"]
    assert detail.startswith(prefix), detail
    capture.assert_called_once()
    messages = [r.getMessage() for r in caplog.records if r.name == "quantalyze.analytics"]
    assert messages, "the failure was not logged"
    for text in [detail, *messages]:
        assert "http" not in text, text
        for rate in _ALL_RATE_STRINGS:
            assert rate not in text, text
    return detail


def _post(client: TestClient, caplog: pytest.LogCaptureFixture) -> Any:
    with caplog.at_level("DEBUG", logger="quantalyze.analytics"):
        return client.post(ROUTE)


def test_sources_failed_is_a_500_and_changes_nothing(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _seed_easter(store)
    before = dict(store.store)
    capture = _capture(monkeypatch)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "data-api.ecb.europa.eu":
            raise httpx.ReadTimeout(f"timed out {request.url}", request=request)
        return httpx.Response(503, text="busy")

    _install(monkeypatch, handler)

    detail = _fx_failure(_post(client, caplog), capture, caplog)

    assert "no source answered" in detail
    assert store.store == before


def test_store_read_failed_never_asks_the_ecb(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The newest-date read (the FIRST select) fails: no window can be computed, so
    the ECB is not asked and the detail says the read, not the source, failed."""
    _seed_easter(store)
    store.fail_select_n = 1
    capture = _capture(monkeypatch)
    transport = _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    detail = _fx_failure(_post(client, caplog), capture, caplog)

    assert "reading the newest stored EUR fixing raised" in detail
    assert transport.urls == []


def test_write_failed(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _seed_easter(store)
    store.upsert_error = RuntimeError("write failed https://example.invalid/rest/v1")
    capture = _capture(monkeypatch)
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    detail = _fx_failure(_post(client, caplog), capture, caplog)

    assert "writing the fixings raised RuntimeError" in detail


def test_read_back_failed_is_told_apart_from_a_failed_newest_read(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The newest-date probe (select 1) and the ECB's pre-write read (select 2)
    succeed and the read-back's first page (select 3) fails: the write may have
    landed, so the answer is "unverified"."""
    _seed_easter(store)
    store.fail_select_n = 3
    capture = _capture(monkeypatch)
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    detail = _fx_failure(
        _post(client, caplog), capture, caplog, prefix="FX refresh unverified"
    )

    assert "reading the fixings back raised RuntimeError" in detail


def test_a_differing_stored_value_is_overwritten_with_the_sources_current_one(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """SFH M-3 / WR-01: the stored value must equal what the source publishes now.
    The store holds 2026-04-01 with a value that differs from the ECB's (a revision,
    or a fallback value the ECB later disagreed with). An insert-only write kept it,
    paged for about 7 nights and then went quiet with the wrong rate still stored;
    the upsert overwrites it, so the refresh repairs the row and answers 200."""
    _seed_easter(store)
    store.seed([("EUR", "2026-04-01", "1.0999")])
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    stored = store.value("EUR", "2026-04-01")
    assert stored is not None
    assert Decimal(str(stored)) == Decimal(_RATES["2026-04-01"])


def test_a_differing_row_the_table_did_not_overwrite_pages_and_keeps_its_value(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The read-back mismatch arm now means "the write was not kept": the upsert
    answers success but the table still holds the old, differing 2026-04-01 value
    (and never stored 2026-04-02). The refresh pages, never a silent 200."""
    _seed_easter(store)
    store.seed([("EUR", "2026-04-01", "1.0999")])
    store.drop_writes = True
    capture = _capture(monkeypatch)
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    detail = _fx_failure(_post(client, caplog), capture, caplog, prefix="FX refresh mismatch")

    assert "2026-04-01" in detail
    assert "2 of 8" in detail
    assert store.value("EUR", "2026-04-01") == 1.0999


def test_the_pre_write_read_failing_is_a_named_500_and_writes_nothing(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """SFH M-R2-1: the ECB write is preceded by a read of the stored rows it may
    replace (select 2). If that read fails, the trace cannot be made, so the run
    stops BEFORE the write and names the read, not the source or the write."""
    _seed_easter(store)
    before = dict(store.store)
    store.fail_select_n = 2
    capture = _capture(monkeypatch)
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    detail = _fx_failure(_post(client, caplog), capture, caplog)

    assert "reading the stored EUR fixings before the write raised RuntimeError" in detail
    assert store.upserts == []
    assert store.store == before


def _capture_messages(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    messages = MagicMock()
    monkeypatch.setattr(fx_rates.sentry_sdk, "capture_message", messages)
    return messages


def test_an_ecb_overwrite_that_changes_a_stored_value_is_traced_once_without_a_rate(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """SFH M-R2-1: the overwrite is the repair, but a changed stored rate must leave
    a trace. Two stored rows differ from the ECB's answer (2026-03-31 and
    2026-04-01): still a 200 with the ECB's values stored, exactly ONE warning
    capture carrying the count, the source and the first date, and no rate value in
    the capture or in any log line."""
    _seed_easter(store)
    store.seed([("EUR", "2026-03-31", "1.0777"), ("EUR", "2026-04-01", "1.0999")])
    messages = _capture_messages(monkeypatch)
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    resp = _post(client, caplog)

    assert resp.status_code == 200, resp.text
    for day in ("2026-03-31", "2026-04-01"):
        assert Decimal(str(store.value("EUR", day))) == Decimal(_RATES[day])
    messages.assert_called_once()
    text = messages.call_args.args[0]
    assert messages.call_args.kwargs == {"level": "warning"}
    assert "2 stored fixing(s)" in text
    assert "ecb" in text
    assert "2026-03-31" in text
    texts = [text, *(r.getMessage() for r in caplog.records)]
    assert any(t == text for t in texts[1:]), "the warning was not logged"
    for t in texts:
        for rate in [*_ALL_RATE_STRINGS, "1.0777"]:
            assert rate not in t, t


def test_an_ecb_answer_equal_to_the_stored_rows_leaves_no_trace(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The ECB re-fetches the last 7 days every night: rows that already equal its
    answer are the normal case and must not page or warn."""
    _seed_easter(store)
    messages = _capture_messages(monkeypatch)
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    messages.assert_not_called()


def test_a_frankfurter_night_never_replaces_a_stored_ecb_value(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """R2-WR-01: only the ECB overwrites. A stored ECB row (2026-04-02 = 1.0889)
    with the ECB timing out and Frankfurter returning that date at another value is
    a loud 500 naming frankfurter, and the stored ECB value is still there."""
    monkeypatch.setattr(
        fx_rates, "_utc_now", lambda: datetime(2026, 4, 14, 0, 20, tzinfo=timezone.utc)
    )
    store.seed([("EUR", "2026-04-02", "1.0889")])
    store.seed(
        [("EUR", d, v) for d, v in [("2026-04-07", 1.0900), ("2026-04-10", 1.0933)]]
    )
    fr = [
        ("2026-04-02", 1.15),
        ("2026-04-07", 1.0900),
        ("2026-04-10", 1.0933),
        ("2026-04-13", 1.0944),
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "data-api.ecb.europa.eu":
            raise httpx.ReadTimeout("read timed out", request=request)
        return httpx.Response(200, text=frankfurter_body(fr))

    _install(monkeypatch, handler)
    messages = _capture_messages(monkeypatch)
    capture = _capture(monkeypatch)

    resp = _post(client, caplog)

    assert resp.status_code == 500, resp.text
    envelope = resp.json()["detail"]
    assert envelope["code"] == "FX_REFRESH_FAILED"
    detail: str = envelope["detail"]
    assert detail.startswith("FX refresh mismatch"), detail
    assert "from frankfurter" in detail
    assert "2026-04-02" in detail
    assert store.value("EUR", "2026-04-02") == 1.0889
    # Two captures: the ECB failure Frankfurter covered for (SFH M-1) and the
    # mismatch itself.
    assert [type(c.args[0]).__name__ for c in capture.call_args_list] == [
        "ReadTimeout",
        "FxRefreshError",
    ]
    # Frankfurter is insert-only, so no pre-write trace read or warning exists.
    messages.assert_not_called()


def test_only_the_ecb_overwrites_a_stored_row(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The write mode is pinned per source: the Frankfurter fallback upserts with
    ``ignore_duplicates: True`` (insert-only), the ECB with ``False``."""
    monkeypatch.setattr(
        fx_rates, "_utc_now", lambda: datetime(2026, 4, 14, 0, 20, tzinfo=timezone.utc)
    )
    fr = [("2026-04-07", 1.0900), ("2026-04-13", 1.0944)]

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "data-api.ecb.europa.eu":
            raise httpx.ReadTimeout("read timed out", request=request)
        return httpx.Response(200, text=frankfurter_body(fr))

    store.seed([("EUR", "2026-04-10", 1.0933)])
    _install(monkeypatch, handler)

    assert client.post(ROUTE).status_code == 200
    assert [k["ignore_duplicates"] for k in store.upsert_kwargs] == [True]


def test_a_write_the_table_did_not_keep_is_never_a_200(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The upsert answers success and stores nothing (a silently dropped write):
    only the read-back can tell, so the answer is the mismatch 500."""
    _seed_easter(store)
    store.drop_writes = True
    capture = _capture(monkeypatch)
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    detail = _fx_failure(_post(client, caplog), capture, caplog, prefix="FX refresh mismatch")

    assert "2 of 8" in detail
    assert store.value("EUR", "2026-04-02") is None


@pytest.mark.parametrize("bad", [0.0, -1.0, 9.0], ids=["zero", "negative", "implausible"])
def test_a_corrupt_stored_row_dated_yesterday_never_satisfies_the_alarm(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture, bad: float,
) -> None:
    """SFH M-2: yesterday (2026-04-06) holds a stored value no consumer can use,
    on a date the source did not return. Read raw, it would satisfy the alarm
    (``rate_for_day`` accepts 0.0) while every consumer raises on it, so the refresh
    refuses with the date named (never the value)."""
    _seed_easter(store)
    store.seed([("EUR", "2026-04-06", bad)])
    capture = _capture(monkeypatch)
    # The newest stored row is 04-06, so the window starts 03-30; the source
    # answers none of yesterday.
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS[4:]))

    detail = _fx_failure(_post(client, caplog), capture, caplog)

    assert detail == "FX refresh failed: stored EUR fixing 2026-04-06 is unusable"


def test_newest_fixing_over_the_limit_pages_and_the_easter_control_passes(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The 4-day rule on the real Easter calendar. Newest fixing Thursday
    2026-04-02: a run on Tuesday 2026-04-07 needs a rate for Monday 04-06 (4 days,
    the longest legitimate gap) and answers 200. The SAME data a day later needs
    Tuesday 04-07 (5 days: the ECB has not published 04-07) and answers 500."""
    _seed_easter(store)
    capture = _capture(monkeypatch)
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    assert client.post(ROUTE).status_code == 200  # positive control, 2026-04-07
    capture.assert_not_called()

    monkeypatch.setattr(
        fx_rates, "_utc_now", lambda: datetime(2026, 4, 8, 0, 20, tzinfo=timezone.utc)
    )
    detail = _fx_failure(
        _post(client, caplog), capture, caplog, prefix="FX refresh stale"
    )

    assert "2026-04-02" in detail and "2026-04-07" in detail
    assert "limit 4 days" in detail


def test_unexpected_exception_is_a_500_in_the_fx_envelope(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """A programming error must still page as FX (not a bare framework 500), with
    the type name only: its own message carries a URL here."""
    capture = _capture(monkeypatch)
    monkeypatch.setattr(
        fx_rates,
        "refresh_eur_fixings",
        AsyncMock(side_effect=RuntimeError("boom https://example.invalid/secret")),
    )

    detail = _fx_failure(_post(client, caplog), capture, caplog)

    assert detail == "FX refresh failed: RuntimeError"


def test_first_run_asks_for_the_last_fourteen_days(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """No EUR row yet (only BTC): the job asks for a short recent window (today
    minus 14 days), not for history (the backfill script writes that)."""
    monkeypatch.setattr(
        fx_rates, "_utc_now", lambda: datetime(2026, 4, 10, 0, 20, tzinfo=timezone.utc)
    )
    store.seed([("BTC", "2026-04-08", "66000.5")])
    rates = {**_RATES, **_EXTRA_RATES}
    days = ["2026-03-27", "2026-03-30", "2026-03-31", "2026-04-01", "2026-04-02",
            "2026-04-07", "2026-04-08", "2026-04-09"]
    body = ecb_csv_body([(d, rates[d]) for d in days])
    transport = _install(
        monkeypatch, lambda request: httpx.Response(200, text=body)
    )

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert dict(transport.urls[0].params)["startPeriod"] == "2026-03-27"
    assert resp.json()["through"] == "2026-04-09"
    assert resp.json()["points"] == 8


def test_a_fixing_dated_today_counts(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A manual POST after the 16:00Z publication: the ECB returns today's own
    fixing and it is a REAL fixing (unlike BTC's partial today-row), so `through`
    is today."""
    monkeypatch.setattr(
        fx_rates, "_utc_now", lambda: datetime(2026, 4, 2, 16, 0, tzinfo=timezone.utc)
    )
    _seed_easter(store)
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert resp.json()["through"] == "2026-04-02"


def test_a_weekend_run_with_nothing_new_is_a_200(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Easter Sunday 00:20Z: the ECB returns only fixings already stored, so no row
    is inserted. That is a healthy run (the newest fixing, Thursday 04-02, is two
    days older than yesterday), so it answers 200 and `points` still counts the
    fixings the SOURCE returned (not rows inserted)."""
    monkeypatch.setattr(
        fx_rates, "_utc_now", lambda: datetime(2026, 4, 5, 0, 20, tzinfo=timezone.utc)
    )
    store.seed([("EUR", d, _RATES[d]) for d in _ECB_DAYS])
    before = dict(store.store)
    _install(monkeypatch, _ecb_ok_handler(_ECB_DAYS))

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "symbol": "EUR",
        "through": "2026-04-02",
        "points": 8,
        "source": "ecb",
    }
    assert store.store == before


def test_the_clock_is_read_once_before_the_fetch(
    client: TestClient, store: FakeFxStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The clock advances past midnight DURING the fetch (2026-04-07 -> 04-08). The
    alarm must still judge the yesterday of the FIRST read (04-06, 4 days: a 200);
    a second read would demand 04-07 (5 days) and page falsely."""
    _seed_easter(store)
    body = ecb_csv_body([(d, _RATES[d]) for d in _ECB_DAYS])

    def handler(request: httpx.Request) -> httpx.Response:
        monkeypatch.setattr(
            fx_rates, "_utc_now", lambda: datetime(2026, 4, 8, 0, 20, tzinfo=timezone.utc)
        )
        return httpx.Response(200, text=body)

    _install(monkeypatch, handler)

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert resp.json()["through"] == "2026-04-02"
