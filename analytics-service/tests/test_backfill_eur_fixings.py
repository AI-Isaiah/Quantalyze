"""Tests for analytics-service/scripts/backfill_eur_fixings.py (Phase 290 FXRATES, plan 04).

WHY THE SCRIPT EXISTS
---------------------
The nightly job (``POST /api/fx-refresh``) only fetches a short recent window. The
whole ECB EUR/USD fixing history (1999-01-04 onwards, about 7.2k rows) is written
ONCE by this operator script, through the same parsers and the same writer (the ECB
overwrites, Frankfurter is insert-only) the nightly job uses. Every currency conversion in Phases 291 and 296 reads
that history, so a wrong value stored here is a wrong amount shown to a client for
every day the value covers. The script is a PROD write; its own gates are the only
thing between a bad source answer and that history.

WHAT THESE TESTS PROTECT
------------------------
* The fetch is one window per calendar year (a full-history ECB request timed out
  at 90 s from Railway), each window ECB first with two attempts and Frankfurter as
  that window's fallback. The tracer pins the exact request windows.
* After writing, EVERY fetched fixing is read back and compared as a Decimal. A
  stored value that differs (a write the table did not keep) or is absent (a write
  that answered success and stored nothing) exits 1.
* A day the ECB answers with an empty value is absent from the table, never 0. The
  script counts the ECB's empty days and exits 1 if any has a stored row. A window
  only Frankfurter answered cannot prove that (Frankfurter omits empty
  observations), so it is reported as NOT PROVEN and exits 1.
* Every unproven outcome has its OWN ``FAIL:`` line, so one condition cannot hide
  behind another's exit code.
* ``--dry-run`` reads and plans; it makes no request and no write.
* Writes go in chunks of at most 1000 rows.
* Output is dates and counts only: the script runs against PROD and its output is
  pasted into tracked planning notes in a public repo.

The values are the real measured ones where the plan names them (1999-01-04 =
1.1789, and 1999-12-31 is an empty observation) and synthetic 4-decimal values
otherwise. No test reaches the network: every fetch goes through a mock transport.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import httpx
import pytest

from scripts import backfill_eur_fixings as bf
from services import fx_rates
from tests.fx_fakes import (
    FakeFxStore,
    RecordingTransport,
    ecb_csv_body,
    frankfurter_body,
    mock_transport,
)

_ECB_HOST = "data-api.ecb.europa.eu"
_FRANKFURTER_HOST = "api.frankfurter.dev"
_NOW = datetime(2000, 6, 30, 12, 0, tzinfo=timezone.utc)

# 1999 window: 1999-01-04 is the measured first fixing, 1999-12-31 the measured
# empty observation. The other values are synthetic.
_ROWS_1999 = [
    ("1999-01-04", "1.1789"),
    ("1999-01-05", "1.1760"),
    ("1999-12-30", "1.0050"),
    ("1999-12-31", ""),
]
_ROWS_2000 = [("2000-01-03", "1.0300"), ("2000-06-29", "0.9510")]
_FIVE_DATES = [
    "1999-01-04",
    "1999-01-05",
    "1999-12-30",
    "2000-01-03",
    "2000-06-29",
]
_FIXTURE_VALUES = ["1.1789", "1.1760", "1.0050", "1.0300", "0.9510"]
_ALLOWED_PREFIXES = (
    "before:",
    "after:",
    "plan:",
    "window=",
    "compared=",
    "sample:",
    "ok:",
    "FAIL:",
    "empty-observation check:",
)

Step = str | Exception | httpx.Response


def _handler(
    ecb: dict[int, list[Step]] | None = None,
    frankfurter: dict[int, list[Step]] | None = None,
) -> Callable[[httpx.Request], httpx.Response]:
    """A transport handler keyed on host plus the window's start year.

    Each year maps to a list of scripted attempts, consumed one per request (the
    last one repeats). A string is a 200 body, an Exception is raised, a Response
    is returned. A request for a window the test did not script is a test bug (or
    a wrong window plan in the script) and raises AssertionError.
    """
    scripts = {_ECB_HOST: ecb or {}, _FRANKFURTER_HOST: frankfurter or {}}
    queues = {host: {y: list(v) for y, v in s.items()} for host, s in scripts.items()}

    def handle(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        params = request.url.params
        if host == _ECB_HOST:
            year = int(params["startPeriod"][:4])
        elif host == _FRANKFURTER_HOST:
            year = int(params["from"][:4])
        else:
            raise AssertionError(f"unexpected host {host}")
        queue = queues[host].get(year)
        if not queue:
            raise AssertionError(f"unexpected request: {host} window {year}")
        step = queue.pop(0) if len(queue) > 1 else queue[0]
        if isinstance(step, Exception):
            raise step
        if isinstance(step, httpx.Response):
            return step
        return httpx.Response(200, text=step)

    return handle


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch) -> FakeFxStore:
    fake = FakeFxStore()
    monkeypatch.setattr(fx_rates, "get_supabase", lambda: fake)
    monkeypatch.setattr(bf, "get_supabase", lambda: fake)
    monkeypatch.setattr(fx_rates, "_utc_now", lambda: _NOW)
    # An unscripted transport would reach the network; the default handler refuses.
    monkeypatch.setattr(
        fx_rates, "_fx_transport", lambda: mock_transport(_handler())
    )
    return fake


def _serve(
    monkeypatch: pytest.MonkeyPatch,
    ecb: dict[int, list[Step]] | None = None,
    frankfurter: dict[int, list[Step]] | None = None,
) -> RecordingTransport:
    transport = mock_transport(_handler(ecb, frankfurter))
    monkeypatch.setattr(fx_rates, "_fx_transport", lambda: transport)
    return transport


def _lines(capsys: pytest.CaptureFixture[str]) -> list[str]:
    return capsys.readouterr().out.splitlines()


def _first(lines: list[str], prefix: str) -> str:
    found = [ln for ln in lines if ln.startswith(prefix)]
    assert found, f"no {prefix!r} line in {lines}"
    return found[0]


def _seed_btc(store: FakeFxStore) -> dict[str, float]:
    store.seed([("BTC", "1999-12-30", 7000.0), ("BTC", "2000-01-03", 7100.0)])
    return store.snapshot("BTC")


def _stored(store: FakeFxStore, iso: str) -> Decimal | None:
    raw = store.value("EUR", iso)
    return None if raw is None else Decimal(str(raw))


# --------------------------------------------------------------------------- tracer


async def test_tracer_writes_history_year_by_year_and_proves_it_value_for_value(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The tracer: windows 1999 and 2000 -> write -> read every row back -> exit 0,
    with the empty 1999-12-31 absent and BTC untouched."""
    btc_before = _seed_btc(store)
    transport = _serve(
        monkeypatch,
        ecb={1999: [ecb_csv_body(_ROWS_1999)], 2000: [ecb_csv_body(_ROWS_2000)]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 0, lines
    # The per-year windows: exactly these two requests, no full-history request.
    windows = [
        (u.params["startPeriod"], u.params["endPeriod"]) for u in transport.urls
    ]
    assert windows == [("1999-01-01", "1999-12-31"), ("2000-01-01", "2000-06-30")]
    # Every fetched fixing is stored with exactly the ECB's string as a Decimal.
    assert store.dates("EUR") == _FIVE_DATES
    for iso, raw in [
        *[(i, v) for i, v in _ROWS_1999 if v],
        *_ROWS_2000,
    ]:
        assert _stored(store, iso) == Decimal(raw), iso
    assert store.value("EUR", "1999-12-31") is None  # empty observation: absent, not 0
    assert store.snapshot("BTC") == btc_before
    assert "before: oldest=none newest=none rows=0" in lines
    assert "window=1999 source=ecb rows=3 empty=1" in lines
    assert "window=2000 source=ecb rows=2 empty=0" in lines
    assert "after: oldest=1999-01-04 newest=2000-06-29 rows=5" in lines
    assert (
        "compared=5 mismatched=0 missing=0 ecb_empty_days=1 stored_on_empty_days=0"
        in lines
    )
    assert "sample: 1999-01-04 stored" in lines
    assert "sample: 2000-06-29 stored" in lines
    assert not any(ln.startswith("FAIL:") for ln in lines)


async def test_a_stored_value_that_differs_from_the_ecb_is_overwritten(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The stored value must equal what the source publishes now: the write
    overwrites a wrong value already stored, so the run proves it and exits 0."""
    store.seed([("EUR", "1999-01-04", 1.1790)])
    _serve(
        monkeypatch,
        ecb={1999: [ecb_csv_body(_ROWS_1999)], 2000: [ecb_csv_body(_ROWS_2000)]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 0, lines
    assert (
        "compared=5 mismatched=0 missing=0 ecb_empty_days=1 stored_on_empty_days=0"
        in lines
    )
    assert _stored(store, "1999-01-04") == Decimal("1.1789")


async def test_a_frankfurter_window_never_overwrites_a_stored_row(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """R2-WR-01: only the ECB overwrites. 2000-01-03 is stored at another value and
    the ECB cannot answer 2000, so Frankfurter does: its value is NOT written over
    the stored row, the stored value stays, and the script's own checks report it
    (a mismatch, plus NOT PROVEN for the window): exit 1."""
    store.seed([("EUR", "2000-01-03", 1.0301)])
    _serve(
        monkeypatch,
        ecb={
            1999: [ecb_csv_body(_ROWS_1999)],
            2000: [httpx.ReadTimeout("slow"), httpx.Response(503)],
        },
        frankfurter={2000: [frankfurter_body([("2000-01-03", 1.03), ("2000-06-29", 0.951)])]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 1
    assert _stored(store, "2000-01-03") == Decimal("1.0301")
    assert _stored(store, "2000-06-29") == Decimal("0.9510")  # a new date IS inserted
    assert [k["ignore_duplicates"] for k in store.upsert_kwargs] == [False, True]
    assert (
        "compared=5 mismatched=1 missing=0 ecb_empty_days=1 stored_on_empty_days=0"
        in lines
    )
    fails = [ln for ln in lines if ln.startswith("FAIL:")]
    assert any("2000-01-03" in ln for ln in fails), fails


async def test_an_ecb_window_overwrites_a_stored_row(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The counterpart: the same stored 2000-01-03 row with the ECB answering the
    window is replaced by the ECB's value (``ignore_duplicates`` False), exit 0."""
    store.seed([("EUR", "2000-01-03", 1.0301)])
    _serve(
        monkeypatch,
        ecb={1999: [ecb_csv_body(_ROWS_1999)], 2000: [ecb_csv_body(_ROWS_2000)]},
    )

    code = await bf.main([])

    assert code == 0, _lines(capsys)
    assert _stored(store, "2000-01-03") == Decimal("1.0300")
    assert [k["ignore_duplicates"] for k in store.upsert_kwargs] == [False]


async def test_a_stored_value_the_write_did_not_replace_exits_1(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """A write that answers success and leaves the old, differing value in place
    (the fake drops every write): the all-rows compare is what catches it: exit 1,
    the date and the count named, and neither value printed."""
    store.seed([("EUR", "1999-01-04", 1.1790)])
    store.drop_writes = True
    _serve(
        monkeypatch,
        ecb={1999: [ecb_csv_body(_ROWS_1999)], 2000: [ecb_csv_body(_ROWS_2000)]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 1
    assert (
        "compared=5 mismatched=1 missing=4 ecb_empty_days=1 stored_on_empty_days=0"
        in lines
    )
    fails = [ln for ln in lines if ln.startswith("FAIL:")]
    assert any("1 " in ln and "1999-01-04" in ln for ln in fails), fails
    assert "1.179" not in "\n".join(lines)
    assert _stored(store, "1999-01-04") == Decimal("1.179")


async def test_two_windows_returning_one_date_at_different_values_write_nothing(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """WR-02: the 1999 window and the 2000 window both return 2000-01-03, at two
    values (a holiday ``from`` answered with the prior fixing can do this). The
    script cannot decide which is the fixing, so it must not write the first one it
    saw and call the rest a conflict afterwards: exit 1 with its own FAIL line (a
    date and a count, never a value) BEFORE any write, and the table stays empty."""
    _serve(
        monkeypatch,
        ecb={
            1999: [ecb_csv_body([*_ROWS_1999, ("2000-01-03", "1.0301")])],
            2000: [ecb_csv_body(_ROWS_2000)],
        },
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 1, lines
    fail = _first(lines, "FAIL:")
    assert "2000-01-03" in fail and "1 " in fail
    assert "1.0301" not in "\n".join(lines) and "1.0300" not in "\n".join(lines)
    assert store.upserts == []
    assert store.dates("EUR") == []


async def test_a_stored_row_no_source_returned_exits_1(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """WR-03: the proof must hold in both directions. A stray EUR row on a Saturday
    (1999-01-09, a day the ECB never publishes) is served by ``rate_for_day`` as a
    real fixing, so a table holding one is not "equal to the ECB": exit 1, the date
    named, and no ``ok:`` line."""
    store.seed([("EUR", "1999-01-09", 1.1111)])
    _serve(
        monkeypatch,
        ecb={1999: [ecb_csv_body(_ROWS_1999)], 2000: [ecb_csv_body(_ROWS_2000)]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 1, lines
    fail = _first(lines, "FAIL:")
    assert "1999-01-09" in fail and "1 " in fail
    assert "1.1111" not in "\n".join(lines)
    assert not any(ln.startswith("ok:") for ln in lines)


# ----------------------------------------------------------------- the unproven arms


async def test_dry_run_reads_and_plans_but_neither_fetches_nor_writes(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The first PROD step is a dry run: an empty EUR table is the expected state
    (printed, not refused), and nothing is requested or written."""
    transport = _serve(monkeypatch)

    code = await bf.main(["--dry-run"])

    lines = _lines(capsys)
    assert code == 0
    assert transport.urls == []
    assert store.upserts == []
    assert "before: oldest=none newest=none rows=0" in lines
    assert "plan: windows=2 first=1999 last=2000" in lines
    assert "plan: dry-run, no fetch and no write" in lines
    assert not any(ln.startswith(("after:", "window=", "compared=")) for ln in lines)


async def test_the_first_ecb_attempt_may_time_out_and_the_second_answers(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """A single ECB timeout from Railway must not push a window to the fallback:
    the ECB gets two attempts per window, because only the ECB can prove an empty
    day absent."""
    transport = _serve(
        monkeypatch,
        ecb={
            1999: [httpx.ReadTimeout("slow"), ecb_csv_body(_ROWS_1999)],
            2000: [ecb_csv_body(_ROWS_2000)],
        },
        frankfurter={1999: [frankfurter_body([("1999-01-04", 1.1789)])]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 0, lines
    assert "window=1999 source=ecb rows=3 empty=1" in lines
    ecb_1999 = [
        u
        for u in transport.urls
        if u.host == _ECB_HOST and u.params["startPeriod"].startswith("1999")
    ]
    assert len(ecb_1999) == 2
    assert not any(u.host == _FRANKFURTER_HOST for u in transport.urls)


async def test_a_window_only_frankfurter_answered_is_stored_but_not_proven(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """Frankfurter omits empty observations, so a Frankfurter-only window cannot
    show the ECB's empty days are absent. Its rows are kept (a rerun
    can prove them) but the run exits 1 and names the year."""
    _serve(
        monkeypatch,
        ecb={
            1999: [ecb_csv_body(_ROWS_1999)],
            2000: [httpx.ReadTimeout("slow"), httpx.Response(503)],
        },
        frankfurter={2000: [frankfurter_body([("2000-01-03", 1.03), ("2000-06-29", 0.951)])]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 1
    assert "window=2000 source=frankfurter rows=2 empty=0" in lines
    assert "empty-observation check: NOT PROVEN for windows 2000" in lines
    assert store.dates("EUR") == _FIVE_DATES  # the rows were kept
    assert (
        "compared=5 mismatched=0 missing=0 ecb_empty_days=1 stored_on_empty_days=0"
        in lines
    )


async def test_a_window_no_source_answered_exits_1_with_its_own_fail_line(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """A hole in the history must not look like a holiday: a window nobody answered
    exits 1 on its own FAIL line (not merely through the NOT PROVEN line)."""
    _serve(
        monkeypatch,
        ecb={1999: [httpx.ReadTimeout("slow")], 2000: [ecb_csv_body(_ROWS_2000)]},
        frankfurter={1999: [httpx.ConnectError("down")]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 1
    assert "window=1999 source=none rows=0 empty=0" in lines
    assert "FAIL: 1 window(s) answered by no source (1999)" in lines
    assert store.dates("EUR") == ["2000-01-03", "2000-06-29"]  # the other window stands


async def test_an_ecb_empty_day_with_a_stored_row_exits_1(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The stored-as-zero defect: 1999-12-31 is an empty ECB observation, and a row
    for it (here a 0 from a bad earlier write) would read as 'EUR is worth nothing'
    to every consumer. The script must see it and refuse."""
    store.seed([("EUR", "1999-12-31", 0.0)])
    _serve(
        monkeypatch,
        ecb={1999: [ecb_csv_body(_ROWS_1999)], 2000: [ecb_csv_body(_ROWS_2000)]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 1
    assert (
        "compared=5 mismatched=0 missing=0 ecb_empty_days=1 stored_on_empty_days=1"
        in lines
    )
    assert any(
        ln.startswith("FAIL:") and "empty" in ln and "1999-12-31" in ln for ln in lines
    )


async def test_a_write_that_answers_success_and_stores_nothing_exits_1(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """A short write: the upsert says OK and the table holds nothing. Only the
    read-back sees it."""
    store.drop_writes = True
    _serve(
        monkeypatch,
        ecb={1999: [ecb_csv_body(_ROWS_1999)], 2000: [ecb_csv_body(_ROWS_2000)]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 1
    assert (
        "compared=5 mismatched=0 missing=5 ecb_empty_days=1 stored_on_empty_days=0"
        in lines
    )
    assert any(
        ln.startswith("FAIL:") and "not stored" in ln and "1999-01-04" in ln
        for ln in lines
    )


async def test_a_failed_write_is_named_and_stops_before_the_read_back(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """A raising write is reported by type name (an upstream message can carry a
    URL) and ends the run; a swallowed write would go on to report 'missing' and
    hide the cause."""
    store.upsert_error = RuntimeError("boom https://example.invalid/rest/v1")
    _serve(
        monkeypatch,
        ecb={1999: [ecb_csv_body(_ROWS_1999)], 2000: [ecb_csv_body(_ROWS_2000)]},
    )

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 1
    assert "FAIL: write raised RuntimeError" in lines
    assert not any(ln.startswith(("after:", "compared=", "ok:")) for ln in lines)
    assert not any("example.invalid" in ln for ln in lines)


async def test_writes_go_in_chunks_of_at_most_1000_rows(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """Eleven years of weekdays (about 2.9k rows) must reach the table in bounded
    requests: an oversized upsert is refused or truncated by PostgREST."""
    monkeypatch.setattr(
        fx_rates, "_utc_now", lambda: datetime(2009, 12, 31, 12, 0, tzinfo=timezone.utc)
    )
    ecb: dict[int, list[Step]] = {}
    expected = 0
    for year in range(1999, 2010):
        rows: list[tuple[str, str]] = []
        day = date(year, 1, 1)
        while day <= date(year, 12, 31):
            if day.weekday() < 5:
                rows.append((day.isoformat(), f"{1.0 + (expected % 50) / 1000:.4f}"))
                expected += 1
            day += timedelta(days=1)
        ecb[year] = [ecb_csv_body(rows)]
    _serve(monkeypatch, ecb=ecb)

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 0, lines[-6:]
    assert expected > 2500
    assert len(store.dates("EUR")) == expected
    assert len(store.upserts) >= 3
    assert all(len(chunk) <= 1000 for chunk in store.upserts)
    assert sum(len(chunk) for chunk in store.upserts) == expected


async def test_an_unverifiable_row_count_raises_instead_of_printing_zero(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A count that comes back None (header absent) cannot be told from 'empty'; the
    first state is legitimately empty, so the refusal must be explicit."""
    store.count_absent = True
    transport = _serve(monkeypatch)

    with pytest.raises(RuntimeError, match="count came back None"):
        await bf.main(["--dry-run"])

    assert transport.urls == []


async def test_a_rerun_over_a_complete_table_writes_nothing_new_and_exits_0(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The remedy for a NOT PROVEN window is to rerun, so a rerun over data it
    already wrote must be a success with the same row count, not a failure."""
    _serve(
        monkeypatch,
        ecb={1999: [ecb_csv_body(_ROWS_1999)], 2000: [ecb_csv_body(_ROWS_2000)]},
    )
    assert await bf.main([]) == 0
    capsys.readouterr()
    snapshot = store.snapshot("EUR")

    code = await bf.main([])

    lines = _lines(capsys)
    assert code == 0, lines
    assert _first(lines, "before:").endswith("rows=5")
    assert _first(lines, "after:").endswith("rows=5")
    assert store.snapshot("EUR") == snapshot


async def test_output_is_dates_and_counts_only(
    store: FakeFxStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The script runs against PROD and its output is pasted into tracked notes in
    a public repo: no URL, no key, no rate value, and only the known line shapes
    (including the line for a failed attempt)."""
    _serve(
        monkeypatch,
        ecb={
            1999: [httpx.ReadTimeout("slow"), ecb_csv_body(_ROWS_1999)],
            2000: [ecb_csv_body(_ROWS_2000)],
        },
    )

    code = await bf.main([])

    out = capsys.readouterr().out
    assert code == 0, out
    assert "failed ReadTimeout" in out  # the attempt line is part of what is checked
    assert "http" not in out and "://" not in out and "supabase" not in out.lower()
    for value in _FIXTURE_VALUES:
        assert value not in out, value
    for line in out.splitlines():
        assert line.startswith(_ALLOWED_PREFIXES), line


def test_the_window_plan_is_one_window_per_year_ending_today() -> None:
    """The plan is exactly one window per calendar year from 1999, the last one
    ending today; never one full-history request."""
    plan = bf._windows(date(2001, 3, 9))
    assert plan == [
        (date(1999, 1, 1), date(1999, 12, 31)),
        (date(2000, 1, 1), date(2000, 12, 31)),
        (date(2001, 1, 1), date(2001, 3, 9)),
    ]

