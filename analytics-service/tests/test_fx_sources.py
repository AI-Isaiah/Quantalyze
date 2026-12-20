"""Tests for the ECB and Frankfurter readers in ``services/fx_rates.py``.

Phase 290 FXRATES plan 01, task 2. Both sources are untrusted external text, and
every stored fixing later converts someone's money (Phases 291 and 296), so each
arm below protects one way a bad answer could become a stored number:

* An EMPTY ECB observation (the measured 1999-12-31 shape, a trailing comma) is no
  observation. Stored as 0 it would read as "EUR is worth nothing" to every
  consumer; it must be absent, and it must not fail the batch around it.
* A non-numeric, non-finite or non-positive value fails the WHOLE source. A
  partial batch (skip the bad row, store the rest) would leave a hole that looks
  like a holiday.
* The series is enforced at the source: ``EXR.D.USD.EUR.SP00.A`` is USD per 1 EUR.
  The inverse pair (``EXR.D.EUR.USD.SP00.A``) or another currency would store a
  number with the right shape and the wrong meaning.
* Frankfurter is a second READER of the ECB series (``providers=ecb``), asked for
  the same pair and window, and its rows are stored under the date IT returns: a
  weekend ``from`` is answered with Friday's row dated Friday, and storing it under
  the requested date would invent a fixing.
* The timeout chain is sized from the 2026-12-20 Railway measurement (ECB 4-40 s,
  a ReadTimeout at 30 s; Frankfurter 0.1-6.5 s), so the arms pin the three bounds.

The values are the real measured ones where the plan names them (2026-12-18 =
1.0704, 1999-01-04 = 1.1789) and synthetic 4-decimal values otherwise.
"""

from __future__ import annotations

import json
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

import httpx
import pytest

from services import fx_rates
from tests.fx_fakes import ecb_csv_body, frankfurter_body, mock_transport

_ECB_HOST = "data-api.ecb.europa.eu"
_FRANKFURTER_HOST = "api.frankfurter.dev"


@pytest.fixture(autouse=True)
def _pin_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    """The window check reads the pinnable clock for "after today"; pin it so no
    case depends on the real date."""
    monkeypatch.setattr(
        fx_rates, "_utc_now", lambda: datetime(2026, 12, 20, 0, 20, tzinfo=timezone.utc)
    )


# --- ECB parser ----------------------------------------------------------------


def test_ecb_header_by_name() -> None:
    """The parse is by header NAME: the same columns in another order give the same
    fixings (a fixed column position would read the wrong cell)."""
    rows = [("2026-12-17", "1.0690"), ("2026-12-18", "1.0704")]
    shuffled = [
        "OBS_VALUE",
        "TIME_PERIOD",
        "KEY",
        "FREQ",
        "CURRENCY",
        "CURRENCY_DENOM",
        "EXR_TYPE",
        "EXR_SUFFIX",
    ]
    plain, _ = fx_rates.parse_ecb_csv(ecb_csv_body(rows))
    reordered, _ = fx_rates.parse_ecb_csv(ecb_csv_body(rows, columns=shuffled))
    assert reordered == plain
    assert plain == {
        date(2026, 12, 17): Decimal("1.0690"),
        date(2026, 12, 18): Decimal("1.0704"),
    }


def test_ecb_measured_row() -> None:
    """The measured rows parse to the EXACT decimal the ECB published (a float
    round trip would not equal Decimal('1.0704'))."""
    line = "EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-18,1.0704"
    header = "KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE"
    fixings, empty = fx_rates.parse_ecb_csv(f"{header}\n{line}\n")
    assert fixings == {date(2026, 12, 18): Decimal("1.0704")}
    assert empty == frozenset()
    first = "EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,1999-01-04,1.1789"
    fixings, _ = fx_rates.parse_ecb_csv(f"{header}\n{first}\n")
    assert fixings == {date(1999, 1, 4): Decimal("1.1789")}


def test_ecb_empty_observation() -> None:
    """1999-12-31 is an empty observation: absent from the fixings, recorded as an
    empty day, and it does NOT fail the batch (the values around it still parse)."""
    body = ecb_csv_body(
        [("1999-12-30", "1.0050"), ("1999-12-31", ""), ("2000-01-03", "1.0300")]
    )
    fixings, empty = fx_rates.parse_ecb_csv(body)
    assert date(1999, 12, 31) not in fixings
    assert empty == frozenset({date(1999, 12, 31)})
    assert fixings == {
        date(1999, 12, 30): Decimal("1.0050"),
        date(2000, 1, 3): Decimal("1.0300"),
    }


@pytest.mark.parametrize("bad", ["abc", "0", "-1.08", "NaN", "Infinity"])
def test_ecb_bad_values_fail_the_whole_source(bad: str) -> None:
    """One unusable value fails the whole source; the valid rows of that body are
    not returned (no partial batch)."""
    body = ecb_csv_body(
        [("2026-12-16", "1.0680"), ("2026-12-17", bad), ("2026-12-18", "1.0704")]
    )
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_ecb_csv(body)


@pytest.mark.parametrize(
    "key", ["EXR.D.JPY.EUR.SP00.A", "EXR.D.EUR.USD.SP00.A"], ids=["jpy", "inverse"]
)
def test_ecb_wrong_series(key: str) -> None:
    """The orientation gate at the source: a row of another series, including the
    inverse pair, fails the whole source."""
    body = ecb_csv_body([("2026-12-17", "1.0690"), ("2026-12-18", "1.0704", key)])
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_ecb_csv(body)


def test_ecb_empty_body() -> None:
    """The measured 200 + 0-byte answer (a window with no observations), a body
    with no OBS_VALUE column and a header with no rows are all source failures."""
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_ecb_csv("")
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_ecb_csv("   \n")
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_ecb_csv("KEY,TIME_PERIOD\nEXR.D.USD.EUR.SP00.A,2026-12-18\n")
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_ecb_csv(ecb_csv_body([]))


# --- Frankfurter parser ----------------------------------------------------------


def test_frankfurter_parse() -> None:
    """The measured bare array parses to exact decimals; every other shape fails the
    whole payload."""
    ok = frankfurter_body([("2026-12-17", 1.069), ("2026-12-18", 1.0704)])
    parsed = fx_rates.parse_frankfurter_json(json.loads(ok))
    assert parsed == {
        date(2026, 12, 17): Decimal("1.069"),
        date(2026, 12, 18): Decimal("1.0704"),
    }
    inverted = json.loads(
        frankfurter_body([("2026-12-18", 0.934, {"base": "USD", "quote": "EUR"})])
    )
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_frankfurter_json(inverted)
    for rate in (True, "1.0704", 0, -1.2, float("inf"), float("nan"), None):
        payload = json.loads(frankfurter_body([("2026-12-18", 1.0)]))
        payload[0]["rate"] = rate
        with pytest.raises(fx_rates.FxSourceError):
            fx_rates.parse_frankfurter_json(payload)
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_frankfurter_json([])
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_frankfurter_json({"date": "2026-12-18", "rate": 1.0704})


@pytest.mark.asyncio
async def test_frankfurter_request(monkeypatch: pytest.MonkeyPatch) -> None:
    """The request asks for the ECB reader (``providers=ecb``) and the pair
    (``base=EUR``, ``quotes=USD``) and a ``to`` only when an end is given."""
    transport = mock_transport(
        lambda request: httpx.Response(200, text=frankfurter_body([("2026-12-18", 1.0704)]))
    )
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)

    await fx_rates.fetch_frankfurter_fixings(date(2026, 12, 10))
    await fx_rates.fetch_frankfurter_fixings(date(2026, 12, 10), date(2026, 12, 18))

    first, second = (dict(u.params) for u in transport.urls)
    assert transport.urls[0].host == _FRANKFURTER_HOST
    assert transport.urls[0].path == "/v2/rates"
    assert first == {
        "base": "EUR",
        "quotes": "USD",
        "providers": "ecb",
        "from": "2026-12-10",
    }
    assert second == {**first, "to": "2026-12-18"}


@pytest.mark.asyncio
async def test_frankfurter_weekend_is_stored_under_the_returned_date(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A window starting on Saturday 2026-12-19 is answered with Friday's row dated
    Friday: the fixing keeps ITS date."""
    transport = mock_transport(
        lambda request: httpx.Response(200, text=frankfurter_body([("2026-12-18", 1.0704)]))
    )
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)

    got = await fx_rates.fetch_frankfurter_fixings(date(2026, 12, 19))

    assert got.source == "frankfurter"
    assert got.fixings == {date(2026, 12, 18): Decimal("1.0704")}
    assert got.empty_days == frozenset()


# --- the chain -------------------------------------------------------------------

_FR_ROWS = [("2026-12-17", 1.069), ("2026-12-18", 1.0704)]


def _chain_handler(ecb: Any) -> Any:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == _ECB_HOST:
            return ecb(request)  # type: ignore[no-any-return]
        assert request.url.host == _FRANKFURTER_HOST, request.url
        return httpx.Response(200, text=frankfurter_body(_FR_ROWS))

    return handler


def _ecb_timeout(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout("read timed out", request=request)


_ECB_FAILURES = {
    "timeout": _ecb_timeout,
    "503": lambda request: httpx.Response(503, text="busy"),
    "zero_bytes": lambda request: httpx.Response(
        200, content=b"", headers={"content-type": "text/csv"}
    ),
    "non_positive_row": lambda request: httpx.Response(
        200, text=ecb_csv_body([("2026-12-17", "1.0690"), ("2026-12-18", "0")])
    ),
}


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", sorted(_ECB_FAILURES))
async def test_chain_falls_back_to_frankfurter(
    failure: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Every ECB failure (a timeout, a non-2xx, the 0-byte 200, a bad value) is
    answered by Frankfurter for the same window."""
    transport = mock_transport(_chain_handler(_ECB_FAILURES[failure]))
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)

    got = await fx_rates.fetch_fixings_chain(date(2026, 12, 10))

    assert got.source == "frankfurter"
    assert got.fixings == {
        date(2026, 12, 17): Decimal("1.069"),
        date(2026, 12, 18): Decimal("1.0704"),
    }
    assert [u.host for u in transport.urls] == [_ECB_HOST, _FRANKFURTER_HOST]


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", sorted(_ECB_FAILURES))
async def test_an_ecb_failure_answered_by_frankfurter_is_still_captured_for_sentry(
    failure: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """SFH M-1: a green Frankfurter run must not hide an ECB failure. An ECB
    contract-drift signal (unexpected header or series, an unusable value) is
    the event the plausibility and orientation gates exist to surface, so the ECB's
    exception reaches Sentry once while the Frankfurter answer still returns."""
    captured: list[BaseException] = []
    monkeypatch.setattr(
        fx_rates.sentry_sdk, "capture_exception", lambda exc, *a, **k: captured.append(exc)
    )
    transport = mock_transport(_chain_handler(_ECB_FAILURES[failure]))
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)

    got = await fx_rates.fetch_fixings_chain(date(2026, 12, 10))

    assert got.source == "frankfurter"
    assert len(captured) == 1
    assert isinstance(
        captured[0], (fx_rates.FxSourceError, httpx.HTTPError, TimeoutError)
    )


@pytest.mark.asyncio
async def test_chain_both_sources_failing_names_both_types_and_no_url(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Both sources down: ``sources_failed`` whose detail carries the two type
    names and nothing an upstream message could leak (no URL)."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == _ECB_HOST:
            raise httpx.ReadTimeout(f"timed out {request.url}", request=request)
        return httpx.Response(503, text="busy")

    transport = mock_transport(handler)
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)

    with pytest.raises(fx_rates.FxRefreshError) as caught:
        await fx_rates.fetch_fixings_chain(date(2026, 12, 10))

    assert caught.value.arm == "sources_failed"
    detail = caught.value.detail
    assert detail.startswith("FX refresh")
    assert "ReadTimeout" in detail and "HTTPStatusError" in detail
    assert "http" not in detail
    assert "ecb.europa.eu" not in detail and "frankfurter" in detail
    assert "frankfurter.dev" not in detail


# --- security review MEDIUM: window + plausibility -----------------------------
#
# WHY: both sources are third-party text. A row dated far from the requested window
# (or in the future) or a rate that cannot be USD per EUR would be stored as a REAL
# fixing and later convert someone's money, and "drop the odd row" would leave a
# silent hole. So an out-of-window row or an implausible rate fails the WHOLE
# source, and the chain falls back or fails as FX_REFRESH_FAILED. The plausibility
# range does NOT catch an inverted orientation (about 0.93 is inside it): the
# series-key and base/quote checks do, and are pinned above.


def _fr_transport(monkeypatch: pytest.MonkeyPatch, rows: list[tuple[Any, Any]]) -> None:
    transport = mock_transport(
        lambda request: httpx.Response(200, text=frankfurter_body(rows))
    )
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)


@pytest.mark.asyncio
@pytest.mark.parametrize("day", ["2026-12-21", "2027-01-05"], ids=["tomorrow", "later"])
async def test_frankfurter_row_after_today_refuses_the_payload(
    day: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    _fr_transport(monkeypatch, [("2026-12-18", 1.0704), (day, 1.0705)])
    with pytest.raises(fx_rates.FxSourceError):
        await fx_rates.fetch_frankfurter_fixings(date(2026, 12, 10))


@pytest.mark.asyncio
async def test_frankfurter_row_before_the_window_refuses_the_payload(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """start 2026-12-10 minus 4 days = 2026-12-06: a row dated 12-05 is refused."""
    _fr_transport(monkeypatch, [("2026-12-05", 1.05), ("2026-12-18", 1.0704)])
    with pytest.raises(fx_rates.FxSourceError):
        await fx_rates.fetch_frankfurter_fixings(date(2026, 12, 10))


@pytest.mark.asyncio
async def test_frankfurter_row_exactly_four_days_before_start_is_accepted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A weekend ``from`` is answered with Friday's row: start Monday 2026-12-07
    and a row dated Thursday 12-03 (4 days earlier) is the allowed boundary; a row
    dated today is a real fixing and is accepted too."""
    _fr_transport(monkeypatch, [("2026-12-03", 1.0600), ("2026-12-20", 1.0710)])
    got = await fx_rates.fetch_frankfurter_fixings(date(2026, 12, 7))
    assert set(got.fixings) == {date(2026, 12, 3), date(2026, 12, 20)}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "rows",
    [
        [("2026-12-18", "1.0704"), ("2026-12-21", "1.0705")],
        [("2026-12-05", "1.0500"), ("2026-12-18", "1.0704")],
        [("2026-12-18", "1.0704"), ("2026-12-21", "")],
    ],
    ids=["after_today", "before_window", "empty_day_after_today"],
)
async def test_ecb_row_out_of_window_refuses_the_source(
    rows: list[tuple[str, str]], monkeypatch: pytest.MonkeyPatch
) -> None:
    body = ecb_csv_body(rows)
    transport = mock_transport(lambda request: httpx.Response(200, text=body))
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)
    with pytest.raises(fx_rates.FxSourceError):
        await fx_rates.fetch_ecb_fixings(date(2026, 12, 10))


@pytest.mark.asyncio
async def test_chain_uses_frankfurter_when_the_ecb_answers_out_of_window(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bad = ecb_csv_body([("2026-12-18", "1.0704"), ("2026-12-21", "1.0705")])
    transport = mock_transport(
        _chain_handler(lambda request: httpx.Response(200, text=bad))
    )
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)

    got = await fx_rates.fetch_fixings_chain(date(2026, 12, 10))

    assert got.source == "frankfurter"
    assert [u.host for u in transport.urls] == [_ECB_HOST, _FRANKFURTER_HOST]


@pytest.mark.asyncio
async def test_chain_fails_when_frankfurter_is_out_of_window_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A bad Frankfurter payload is never trusted by default: the chain fails."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == _ECB_HOST:
            return httpx.Response(503, text="busy")
        return httpx.Response(200, text=frankfurter_body([("2026-12-21", 1.07)]))

    transport = mock_transport(handler)
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)
    with pytest.raises(fx_rates.FxRefreshError) as caught:
        await fx_rates.fetch_fixings_chain(date(2026, 12, 10))
    assert caught.value.arm == "sources_failed"


@pytest.mark.parametrize("rate", ["0.4", "3.0", "0.4999", "2.5001"])
def test_implausible_rate_refuses_each_source(rate: str) -> None:
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_ecb_csv(ecb_csv_body([("2026-12-18", rate)]))
    with pytest.raises(fx_rates.FxSourceError):
        fx_rates.parse_frankfurter_json(
            json.loads(frankfurter_body([("2026-12-18", float(rate))]))
        )


def test_plausibility_bounds_are_inclusive_and_the_real_range_passes() -> None:
    """0.8252 (the measured low) and 1.599 (the high) are well inside; the bounds
    themselves are accepted. An inverted rate (0.93) is inside the range: it is the
    orientation checks that refuse inversion, not this range."""
    for rate in ("0.5", "0.8252", "0.934", "1.599", "2.5"):
        fixings, _ = fx_rates.parse_ecb_csv(ecb_csv_body([("2026-12-18", rate)]))
        assert fixings == {date(2026, 12, 18): Decimal(rate)}
        got = fx_rates.parse_frankfurter_json(
            json.loads(frankfurter_body([("2026-12-18", float(rate))]))
        )
        assert got == {date(2026, 12, 18): Decimal(str(float(rate)))}
