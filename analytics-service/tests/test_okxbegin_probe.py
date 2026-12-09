"""Phase 272 OKXARCHIVE plan 04 - tests for ``scripts/okxbegin_probe.py``.

The probe answers one question the OKX docs leave open (RESEARCH A3, TODO-03): how does
``GET /api/v5/trade/fills-history`` answer a ``begin`` older than its reach (an error, an empty
page, or a clip to the venue's own edge), and where exactly is that edge (three calendar months
or 90 days)? It runs once on the Railway backfill worker with a decrypted production key, so every
gate here has to be able to fail. Nothing here touches a venue or a database: the venue is a fake
that applies the venue's rule, and the fake is written independently of the probe (its edge
instants are typed by hand, never computed by the floor function or the probe's own arithmetic).

Why each group matters (Rule 9):
  * the walk: ``begin`` has to ride on EVERY page and ``after`` has to be the last ``billId`` (a
    different number space from ``tradeId``), or the probe measures its own request and not the
    venue. A reply that is not a list, or a row without a readable id or time, must read as a walk
    that did not finish: an empty natural end would read as "the venue has nothing".
  * the venue's answer: a BadRequest before any row IS the answer to an older ``begin``; the same
    class after rows, or an authentication refusal, says nothing about ``begin``.
  * the record: the output is pasted into a tracked file in a public repo, so the emitter refuses
    any key or value outside the vocabulary by PATH, never by value.
  * read-only: the probe runs against a PROD key. The view and the source pin each have to be able
    to fail, or they prove nothing.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import ccxt
import ccxt.async_support as ccxt_async
import pytest

import scripts.okxbegin_probe as op
from scripts.bybit_upnl_probe import FIELD_ABSENT
from services.exchange import get_and_clear_last_dq_flags
from services.okx_bills_chain import CallCeilingReached

_PROBE_SRC = Path(op.__file__).read_text(encoding="utf-8")

#: The pinned run instant, in December so the calendar edge (91 days back) and the 90-day rule
#: differ. Every figure below is typed by hand with its ISO form.
_RUN_AT = datetime(2026, 12, 10, 12, 0, 0, tzinfo=timezone.utc)
_NOW_MS = 1796904000000  # 2026-12-10T12:00:00Z
_RUN_DATE = "2026-12-10"
_DAY_MS = 86_400_000
#: 2026-09-10T12:00:00Z, three calendar months before the run: 91 days back.
_CALENDAR_EDGE_MS = 1789041600000
#: 2026-09-11T12:00:00Z, exactly 90 days back. Also where the shipped floor sits on this date.
_NINETY_EDGE_MS = 1789128000000
#: 2026-09-16T12:00:00Z, exactly 85 days back: a venue that reaches less than either rule.
_EIGHTY_FIVE_EDGE_MS = 1789560000000

_VENUE_MESSAGE = "venue-said-boom-secret-123"
_PLANTED_AMOUNT = "98765.4321"


@pytest.fixture(autouse=True)
def _clean_dq_buffer() -> None:
    """The DQ buffer is per asyncio task; start every test with it empty."""
    get_and_clear_last_dq_flags()


def _at(age_days: float) -> int:
    """The instant ``age_days`` before the run, in ms (a test fixture, not the code under test)."""
    return _NOW_MS - round(age_days * _DAY_MS)


def _fill(index: int, age_days: float, inst_type: str = "SWAP") -> dict[str, str]:
    """One synthetic OKX fill. The ``tradeId`` and ``billId`` are different number spaces on
    purpose: a walk that pages on the wrong one gets an empty page 2 and reads short."""
    return {
        "instType": inst_type,
        "instId": "BTC-USDT-SWAP",
        "tradeId": f"trade-{index:04d}",
        "billId": f"bill-{index:04d}",
        "ts": str(_at(age_days)),
        "fillPx": _PLANTED_AMOUNT,
        "fillSz": _PLANTED_AMOUNT,
        "side": "buy",
    }


_NO_REPLY: Any = object()


class _FakeOkx(ccxt_async.okx):  # type: ignore[misc]
    """A real ccxt OKX whose ``fills-history`` answers by the venue's rule, each request recorded.

    The venue serves fills newest first, 100 at most per page, ``after`` meaning "older than this
    bill id", and nothing older than ``edge_ms`` (a ``ts`` exactly at the edge is served). A
    ``begin`` older than the edge is answered by ``older_begin``: ``clip`` (served from the edge),
    ``empty`` (an empty ``data``) or ``error`` (a ccxt BadRequest). ``no_begin_window_ms`` makes a
    request without ``begin`` serve only that many ms back. ``raise_on(call_number, params)``
    returns an exception to raise on that call, ``reply`` replaces every answer, and
    ``stuck_cursor`` ignores ``after`` and repeats the first page, as a venue that never advances
    its cursor would."""

    def __init__(
        self,
        fills: list[dict[str, str]],
        *,
        edge_ms: int | None = None,
        older_begin: str = "clip",
        no_begin_window_ms: int | None = None,
        raise_on: Any = None,
        reply: Any = _NO_REPLY,
        stuck_cursor: bool = False,
    ) -> None:
        super().__init__()
        self.rateLimit = 0
        self.markets: dict[str, Any] = {}
        self._fills = sorted(fills, key=lambda f: int(f["ts"]), reverse=True)
        self._edge_ms = edge_ms
        self._older_begin = older_begin
        self._no_begin_window_ms = no_begin_window_ms
        self._raise_on = raise_on
        self._reply = reply
        self._stuck_cursor = stuck_cursor
        self.requests: list[dict[str, str]] = []
        self.private_get_trade_fills_history = self._history

    async def _history(self, params: dict[str, str]) -> dict[str, Any]:
        self.requests.append(dict(params))
        if self._raise_on is not None:
            exc = self._raise_on(len(self.requests), params)
            if exc is not None:
                raise exc
        if self._reply is not _NO_REPLY:
            return self._reply  # type: ignore[no-any-return]
        rows = [f for f in self._fills if f["instType"] == params["instType"]]
        begin = int(params["begin"]) if "begin" in params else None
        floor_ms = self._edge_ms
        if begin is not None and floor_ms is not None and begin < floor_ms:
            if self._older_begin == "empty":
                return {"code": "0", "msg": "", "data": []}
            if self._older_begin == "error":
                raise ccxt.BadRequest(_VENUE_MESSAGE)
            begin = floor_ms  # clip to the venue's own edge
        if begin is None:
            if self._no_begin_window_ms is not None:
                begin = _NOW_MS - self._no_begin_window_ms
            elif floor_ms is not None:
                begin = floor_ms
        if begin is not None:
            rows = [f for f in rows if int(f["ts"]) >= begin]
        after = params.get("after")
        if after and not self._stuck_cursor:
            ids = [f["billId"] for f in rows]
            rows = rows[ids.index(after) + 1 :] if after in ids else []
        page = rows[: min(int(params.get("limit", "100")), 100)]
        if self._stuck_cursor and page:
            page = [dict(f, billId="bill-stuck") for f in page]
        return {"code": "0", "msg": "", "data": [dict(f) for f in page]}


def _view(client: Any, ceiling: int = 150) -> Any:
    return op._shape_view(client, ceiling)


# ---------------------------------------------------------------------------
# Task 1: one shape-A walk becomes one validated record, through views that cannot write.
# ---------------------------------------------------------------------------

_A_BEGIN_MS = 1788782400000  # 2026-09-07T12:00:00Z, 94 days back


async def test_shape_a_walk_counts_what_the_venue_served() -> None:
    # Fills 5, 40, 80 and 90.5 days old are inside a 91-day venue; 91.5 and 92.5 are not. Shape A
    # asks from 94 days back, which the venue clips to its edge: it serves four fills, the oldest
    # whole-day age 90, and the one older than the shipped floor (90 days) is counted. The edge
    # comes from the fake's hand-typed instant, not from anything the probe computes.
    fills = [_fill(1, 5), _fill(2, 40), _fill(3, 80), _fill(4, 90.5), _fill(5, 91.5), _fill(6, 92.5)]
    client = _FakeOkx(fills, edge_ms=_CALENDAR_EDGE_MS)
    walk = await op.walk_shape(_view(client), _A_BEGIN_MS, _NOW_MS)

    assert walk["state"] == "complete"
    assert walk["answer"] == "rows"
    assert walk["failure_class"] == "none"
    assert walk["rows"] == 4
    assert walk["pages"] == 4  # SWAP's short page, then one empty page each for the other types
    assert walk["oldest_age_days"] == 90
    assert walk["rows_before_floor"] == 1
    assert walk["age_hist"] == "85:0,86:0,87:0,88:0,89:0,90:1,91:0,92:0,93:0"
    assert set(walk["_stamps"]) == {"trade-0001", "trade-0002", "trade-0003", "trade-0004"}
    # Every request carried begin, the instrument type and the page size.
    assert [r["instType"] for r in client.requests] == ["SWAP", "FUTURES", "SPOT", "MARGIN"]
    assert all(r["begin"] == str(_A_BEGIN_MS) and r["limit"] == "100" for r in client.requests)
    # One valid compact line comes out of the walk's printable fields.
    record = op._key_record("k1", _RUN_DATE, measured=True, **op.shape_fields("a", walk))
    parsed = json.loads(op.emit_record(record))
    assert parsed["a_rows"] == 4 and parsed["a_oldest_age_days"] == 90
    assert "_stamps" not in parsed


async def test_the_walk_sends_begin_on_every_page_and_pages_on_the_last_bill_id() -> None:
    # 250 SWAP fills need three pages. ``begin`` has to ride on all three (H-0666), and ``after``
    # on pages 2 and 3 has to be the last BILL id of the page before: the tradeId is another number
    # space, and the fake answers an unknown ``after`` with an empty page, so a mix-up reads short.
    fills = [_fill(i, 10 + i / 100) for i in range(250)]
    client = _FakeOkx(fills, edge_ms=_CALENDAR_EDGE_MS)
    walk = await op.walk_shape(_view(client), _A_BEGIN_MS, _NOW_MS)

    assert walk["state"] == "complete" and walk["rows"] == 250
    swap = [r for r in client.requests if r["instType"] == "SWAP"]
    assert len(swap) == 3 and "after" not in swap[0]
    assert swap[1]["after"] == "bill-0099" and swap[2]["after"] == "bill-0199"
    assert all(r["begin"] == str(_A_BEGIN_MS) for r in client.requests)


async def test_a_shape_without_begin_sends_none_on_any_page() -> None:
    client = _FakeOkx([_fill(i, 10 + i / 100) for i in range(150)], edge_ms=_CALENDAR_EDGE_MS)
    walk = await op.walk_shape(_view(client), None, _NOW_MS)

    assert walk["rows"] == 150
    assert all("begin" not in r for r in client.requests)


async def test_a_walk_cut_by_the_page_cap_is_incomplete_not_a_natural_end(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 250 fills with a cap of two pages: the third page is never read, so the 200 rows are a
    # lower bound. Reading that as complete would let a cut-short walk decide a verdict.
    monkeypatch.setattr(op, "INST_PAGE_CAP", 2)
    client = _FakeOkx([_fill(i, 10 + i / 100) for i in range(250)], edge_ms=_CALENDAR_EDGE_MS)
    walk = await op.walk_shape(_view(client), _A_BEGIN_MS, _NOW_MS)

    assert walk["state"] == "incomplete"
    assert walk["answer"] == "rows" and walk["rows"] == 200


async def test_a_full_page_whose_cursor_does_not_advance_is_incomplete() -> None:
    # A full page ending on the bill id it was sent leaves older rows unread: not a natural end.
    client = _FakeOkx(
        [_fill(i, 10 + i / 100) for i in range(250)], edge_ms=_CALENDAR_EDGE_MS, stuck_cursor=True
    )
    walk = await op.walk_shape(_view(client), _A_BEGIN_MS, _NOW_MS)

    assert walk["state"] == "incomplete"


@pytest.mark.parametrize(
    "reply",
    [
        None,
        {"code": "0"},
        {"code": "0", "data": None},
        {"code": "0", "data": "rows"},
        {"code": "0", "data": ["not-an-object"]},
        {"code": "0", "data": [{"billId": "b", "ts": "1796904000000"}]},  # no tradeId
        {"code": "0", "data": [{"tradeId": "t", "billId": "b"}]},  # no ts
        {"code": "0", "data": [{"tradeId": "t", "billId": "b", "ts": "yesterday"}]},
    ],
    ids=[
        "none", "no-data", "data-none", "data-string", "non-object-row", "no-trade-id", "no-ts",
        "unreadable-ts",
    ],
)
async def test_a_malformed_reply_is_a_failed_walk_never_an_empty_end(reply: Any) -> None:
    # The first page is the only one read: a reply that cannot be read must stop the shape as
    # failed, not as "the venue has nothing after this".
    client = _FakeOkx([], reply=reply)
    walk = await op.walk_shape(_view(client), _A_BEGIN_MS, _NOW_MS)

    assert walk["state"] == "failed"
    assert walk["answer"] in (FIELD_ABSENT, "rows")
    assert walk["answer"] != "empty"


@pytest.mark.parametrize("error_class", [ccxt.BadRequest, ccxt.ExchangeError])
async def test_a_refusal_before_any_row_is_the_venues_answer(error_class: type[Exception]) -> None:
    # OKX refusing an older ``begin`` IS the measurement: a finished shape, answer ``error``, with
    # the class and none of the venue's text.
    client = _FakeOkx([_fill(1, 5)], raise_on=lambda _n, _p: error_class(_VENUE_MESSAGE))
    walk = await op.walk_shape(_view(client), _A_BEGIN_MS, _NOW_MS)

    assert walk["state"] == "complete" and walk["answer"] == "error"
    assert walk["failure_class"] == error_class.__name__
    assert walk["rows"] == 0 and walk["oldest_age_days"] == FIELD_ABSENT
    assert _VENUE_MESSAGE not in json.dumps({k: v for k, v in walk.items() if k != "_stamps"})


async def test_a_refusal_after_rows_were_served_is_a_failed_walk() -> None:
    # SWAP serves its rows, then the next type is refused: the shape did not finish, so the
    # refusal says nothing about ``begin``.
    def _second_type_refused(_n: int, params: dict[str, str]) -> Exception | None:
        return ccxt.BadRequest(_VENUE_MESSAGE) if params["instType"] == "FUTURES" else None

    client = _FakeOkx([_fill(1, 5)], edge_ms=_CALENDAR_EDGE_MS, raise_on=_second_type_refused)
    walk = await op.walk_shape(_view(client), _A_BEGIN_MS, _NOW_MS)

    assert walk["state"] == "failed" and walk["answer"] == "rows"
    assert walk["failure_class"] == "BadRequest"


@pytest.mark.parametrize(
    "error, expected_class",
    [
        (ccxt.AuthenticationError(_VENUE_MESSAGE), "AuthenticationError"),
        (ccxt.PermissionDenied(_VENUE_MESSAGE), "PermissionDenied"),
        (ccxt.RateLimitExceeded(_VENUE_MESSAGE), "RateLimitExceeded"),
        (ccxt.NetworkError(_VENUE_MESSAGE), "NetworkError"),
    ],
    ids=["authentication", "permission", "rate-limit", "network"],
)
async def test_a_refusal_that_is_not_about_begin_is_a_failed_walk(
    error: Exception, expected_class: str
) -> None:
    # ccxt's AuthenticationError and PermissionDenied SUBCLASS ExchangeError, so an isinstance
    # test would read a revoked key as "OKX refuses an older begin" and the verdict would tell the
    # operator to keep a floor for the wrong reason. The class is read from the token instead.
    client = _FakeOkx([], raise_on=lambda _n, _p: error)
    walk = await op.walk_shape(_view(client), _A_BEGIN_MS, _NOW_MS)

    assert walk["state"] == "failed" and walk["answer"] == FIELD_ABSENT
    assert walk["failure_class"] == expected_class


async def test_a_spent_call_budget_reads_call_ceiling() -> None:
    client = _FakeOkx([_fill(1, 5)], edge_ms=_CALENDAR_EDGE_MS)
    walk = await op.walk_shape(_view(client, 1), _A_BEGIN_MS, _NOW_MS)

    assert walk["state"] == "call_ceiling"
    assert len(client.requests) == 1  # the venue never saw the call past the budget


async def test_a_quiet_venue_reads_empty_not_error() -> None:
    walk = await op.walk_shape(_view(_FakeOkx([], edge_ms=_CALENDAR_EDGE_MS)), _A_BEGIN_MS, _NOW_MS)

    assert walk["state"] == "complete" and walk["answer"] == "empty"
    assert walk["rows"] == 0 and walk["age_hist"] == "85:0,86:0,87:0,88:0,89:0,90:0,91:0,92:0,93:0"


# --- The emitter ------------------------------------------------------------


def test_a_default_key_record_is_valid_and_prints_one_compact_line() -> None:
    record = op._key_record("k1", _RUN_DATE)

    line = op.emit_record(record)

    assert json.loads(line) == record
    assert "\n" not in line
    assert record["measured"] is False
    assert record["a_answer"] == FIELD_ABSENT  # not measured is a word, never 0


def test_emit_record_refuses_an_undeclared_key_by_path_not_value() -> None:
    record = op._key_record("k1", _RUN_DATE)
    record["extra_venue_text"] = _VENUE_MESSAGE

    with pytest.raises(ValueError) as caught:
        op.emit_record(record)

    assert "extra_venue_text" in str(caught.value)
    assert _VENUE_MESSAGE not in str(caught.value)


@pytest.mark.parametrize(
    "key, bad",
    [
        ("a_answer", _VENUE_MESSAGE),  # a raw string where a closed token is declared
        ("a_state", "maybe"),
        ("a_rows", 1.5),  # a float where a count is declared
        ("a_rows", -1),
        ("a_rows", True),
        ("a_pages", "12"),
        ("a_oldest_age_days", 90.5),  # whole days only
        ("a_failure_class", _VENUE_MESSAGE),
        ("a_age_hist", "85:1,86:0"),  # not the fixed format
        ("label", "k1-" + _VENUE_MESSAGE),
        ("measured", 1),  # an int is not a bool
    ],
)
def test_emit_record_refuses_a_value_outside_the_vocabulary_by_path(key: str, bad: Any) -> None:
    record = op._key_record("k1", _RUN_DATE)
    record[key] = bad

    with pytest.raises(ValueError) as caught:
        op.emit_record(record)

    assert key in str(caught.value)
    assert _VENUE_MESSAGE not in str(caught.value)


# --- Read-only by construction ---------------------------------------------


class _Inner:
    id = "okx"
    rateLimit = 0

    def __init__(self) -> None:
        self.hits: list[str] = []

    async def private_get_trade_fills_history(self, params: dict[str, str]) -> dict[str, Any]:
        self.hits.append("get")
        return {"data": []}

    async def private_post_account_bills_history_archive(self, params: dict[str, str]) -> dict[str, Any]:
        self.hits.append("post")
        return {}

    async def create_order(self, *_a: Any) -> dict[str, Any]:
        self.hits.append("order")
        return {}

    async def withdraw(self, *_a: Any) -> dict[str, Any]:
        self.hits.append("withdraw")
        return {}

    async def transfer(self, *_a: Any) -> dict[str, Any]:
        self.hits.append("transfer")
        return {}

    async def cancel_order(self, *_a: Any) -> dict[str, Any]:
        self.hits.append("cancel")
        return {}


@pytest.mark.parametrize(
    "name",
    [
        "private_post_account_bills_history_archive",
        "private_post_trade_order",
        "create_order",
        "withdraw",
        "transfer",
        "cancel_order",
        "edit_order",
    ],
)
def test_the_view_refuses_write_methods(name: str) -> None:
    inner = _Inner()
    view = op._shape_view(inner, 10)

    with pytest.raises(AttributeError):
        getattr(view, name)

    assert inner.hits == []


async def test_the_view_counts_a_get_and_refuses_the_call_past_its_ceiling() -> None:
    inner = _Inner()
    view = op._shape_view(inner, 1)

    await view.private_get_trade_fills_history({})
    with pytest.raises(CallCeilingReached):
        await view.private_get_trade_fills_history({})

    assert inner.hits == ["get"]  # the venue never saw the second
    assert view.ceiling_reached is True


_WRITE_NAMES = (
    r"private_post_|create_order|cancel_order|withdraw\(|transfer\(|\.insert\(|\.upsert\(|"
    r"\.delete\(|\.rpc\(|enqueue"
)


def test_the_probe_source_names_no_write_method() -> None:
    assert re.search(_WRITE_NAMES, _PROBE_SRC) is None


def test_the_write_name_pin_can_fail() -> None:
    # The pin is only worth something if it fires on a string that does contain a write name.
    assert re.search(_WRITE_NAMES, "await exchange.private_post_trade_order(params)") is not None
    assert re.search(_WRITE_NAMES, "client.table('x').insert(row)") is not None
    assert re.search(_WRITE_NAMES, "await view.withdraw(code, amount)") is not None
    assert re.search(_WRITE_NAMES, "await queue.enqueue(job)") is not None
