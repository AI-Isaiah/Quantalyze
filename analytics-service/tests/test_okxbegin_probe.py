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


# ---------------------------------------------------------------------------
# Task 2: three shapes, the stored band, a total verdict, reproduced against modelled venues.
# ---------------------------------------------------------------------------

from datetime import timedelta  # noqa: E402
from types import SimpleNamespace  # noqa: E402

from scripts.walletoffset_probe import ReadOnlySupabase  # noqa: E402

#: 2026-08-12T12:00:00Z, 120 days back: a venue whose reach is older than shape A's ``begin``.
_ONE_TWENTY_EDGE_MS = 1786536000000


def _base_readings(**overrides: Any) -> dict[str, Any]:
    """A complete, informative reading in which only the calendar rule is consistent."""
    readings: dict[str, Any] = {
        "a_state": "complete",
        "b_state": "complete",
        "c_state": "complete",
        "a_answer": "rows",
        "b_answer": "rows",
        "a_failure_class": "none",
        "informative": True,
        "edge_proven": True,
        "calendar_rule_consistent": True,
        "ninety_rule_consistent": False,
    }
    readings.update(overrides)
    return readings


#: Every row of the verdict table as a hand-typed reading and its expected token.
_VERDICT_ROWS: list[tuple[str, dict[str, Any], str]] = [
    ("row1-a-incomplete", {"a_state": "incomplete"}, "undecided"),
    ("row1-b-failed", {"b_state": "failed"}, "undecided"),
    ("row1-c-call-ceiling", {"c_state": "call_ceiling"}, "undecided"),
    ("row1-not-informative", {"informative": False}, "undecided"),
    ("row1-informative-absent", {"informative": FIELD_ABSENT}, "undecided"),
    ("row1-state-absent", {"a_state": FIELD_ABSENT}, "undecided"),
    ("row2-refuses-bad-request", {"a_answer": "error", "a_failure_class": "BadRequest"}, "refuses_older_begin"),
    ("row2-refuses-exchange-error", {"a_answer": "error", "a_failure_class": "ExchangeError"}, "refuses_older_begin"),
    ("row2-error-permission-denied", {"a_answer": "error", "a_failure_class": "PermissionDenied"}, "undecided"),
    ("row2-error-but-b-empty", {"a_answer": "error", "a_failure_class": "BadRequest", "b_answer": "empty"}, "undecided"),
    ("row3-empties", {"a_answer": "empty"}, "empties_older_begin"),
    ("row3-both-empty", {"a_answer": "empty", "b_answer": "empty"}, "undecided"),
    ("row4-unproven", {"edge_proven": False}, "edge_unproven"),
    ("row5-calendar", {}, "edge_is_calendar_three_months"),
    (
        "row6-ninety",
        {"calendar_rule_consistent": False, "ninety_rule_consistent": True},
        "edge_is_ninety_days",
    ),
    (
        "row7-both",
        {"calendar_rule_consistent": True, "ninety_rule_consistent": True},
        "edge_rules_indistinguishable",
    ),
    (
        "row8-neither",
        {"calendar_rule_consistent": False, "ninety_rule_consistent": False},
        "edge_matches_neither",
    ),
    ("row9-proof-absent", {"edge_proven": FIELD_ABSENT}, "undecided"),
    ("row9-a-failed-answer-absent", {"a_answer": FIELD_ABSENT}, "undecided"),
    ("row9-one-rule-absent", {"ninety_rule_consistent": FIELD_ABSENT}, "undecided"),
    ("row9-proof-without-flags", {"calendar_rule_consistent": FIELD_ABSENT, "ninety_rule_consistent": FIELD_ABSENT}, "undecided"),
]


@pytest.mark.parametrize(
    "overrides, expected",
    [(o, e) for _id, o, e in _VERDICT_ROWS],
    ids=[i for i, _o, _e in _VERDICT_ROWS],
)
def test_floor_verdict_is_total_over_its_inputs(overrides: dict[str, Any], expected: str) -> None:
    assert op.floor_verdict(_base_readings(**overrides)) == expected
    assert expected in op.FLOOR_VERDICTS


def test_every_verdict_token_is_reached_by_some_row_of_the_table() -> None:
    # A token no row reaches is a verdict nobody checked.
    assert {expected for _i, _o, expected in _VERDICT_ROWS} == set(op.FLOOR_VERDICTS)


@pytest.mark.parametrize("garbage", [None, {}, [], "x", {"a_state": object()}, {"informative": True}])
def test_floor_verdict_never_raises_and_reads_undecided_on_garbage(garbage: Any) -> None:
    assert op.floor_verdict(garbage) == "undecided"


@pytest.mark.parametrize(
    "overrides, expected",
    [
        # An incomplete shape beside a refused older begin: row 1 outranks row 2.
        ({"c_state": "incomplete", "a_answer": "error", "a_failure_class": "BadRequest"}, "undecided"),
        # Not informative beside both rules consistent: row 1 outranks row 7.
        ({"informative": False, "ninety_rule_consistent": True}, "undecided"),
        # Both rules consistent reads the both-rules token, never either single-rule token.
        ({"calendar_rule_consistent": True, "ninety_rule_consistent": True}, "edge_rules_indistinguishable"),
        # A refused older begin beside a proof claim: row 2 outranks row 4.
        (
            {"a_answer": "error", "a_failure_class": "BadRequest", "edge_proven": False},
            "refuses_older_begin",
        ),
        # An emptied older begin beside a calendar-consistent claim: row 3 outranks row 5.
        ({"a_answer": "empty"}, "empties_older_begin"),
    ],
    ids=["incomplete-over-refuse", "not-informative-over-both", "both-not-single", "refuse-over-unproven", "empty-over-calendar"],
)
def test_floor_verdict_precedence(overrides: dict[str, Any], expected: str) -> None:
    assert op.floor_verdict(_base_readings(**overrides)) == expected


@pytest.mark.parametrize(
    "now_ms, expected_ms",
    [
        (1796904000000, 1789041600000),  # 2026-12-10T12:00:00Z -> 2026-09-10T12:00:00Z
        (1780185600000, 1772236800000),  # 2026-05-31T00:00:00Z -> 2026-02-28T00:00:00Z (clamped)
        (1843344000000, 1835395200000),  # 2028-05-31T00:00:00Z -> 2028-02-29T00:00:00Z (leap)
        (1799994600250, 1792045800250),  # 2027-01-15T06:30:00.250Z -> 2026-10-15T06:30:00.250Z (wrap)
        (1774915200000, 1767139200000),  # 2026-03-31T00:00:00Z -> 2025-12-31T00:00:00Z
        (1781567999999, 1773619199999),  # 2026-06-15T23:59:59.999Z -> 2026-03-15T23:59:59.999Z
    ],
    ids=["december", "month-end-clamp", "leap-february", "year-wrap-with-ms", "march-31", "last-ms"],
)
def test_the_calendar_edge_is_three_calendar_months(now_ms: int, expected_ms: int) -> None:
    assert op._calendar_edge_ms(now_ms) == expected_ms


def test_the_pinned_run_date_separates_the_two_rules() -> None:
    # On 10 December the calendar edge is 91 days back and the shipped floor (the edge plus a day)
    # is 90, so the run can tell the rules apart. The probe's own edge differs from the floor by
    # exactly the day the floor adds.
    assert op._calendar_edge_ms(_NOW_MS) == _CALENDAR_EDGE_MS
    assert _NINETY_EDGE_MS - _CALENDAR_EDGE_MS == _DAY_MS


# --- A fake read-only database, shaped like the three tables the probe reads ------------------

_KEY_ONE = "fake-key-id-one"
_KEY_SIBLING = "fake-key-id-sibling"
_KEY_DECOY = "fake-key-id-decoy"
_ACCOUNT = "fake-account-one"
_USER_ONE = "fake-user-id-one"
_CIPHER = "planted-cipher-text-zzz"


class _FakeQuery:
    """A select builder over one fake table: eq, in_, gte, lt, order and range, then execute."""

    def __init__(self, data: list[dict[str, Any]], owner: _FakeSupabase) -> None:
        self._data = [dict(r) for r in data]
        self._owner = owner
        self._filters: list[Any] = []
        self._in_calls = 0
        self._order: str | None = None
        self._range: tuple[int, int] | None = None

    def select(self, *_a: Any, **_k: Any) -> _FakeQuery:
        return self

    def eq(self, column: str, value: Any) -> _FakeQuery:
        self._filters.append(lambda r: r.get(column) == value)
        return self

    def in_(self, column: str, values: list[Any]) -> _FakeQuery:
        self._in_calls += 1
        self._owner.max_in_per_query = max(self._owner.max_in_per_query, self._in_calls)
        self._filters.append(lambda r: r.get(column) in values)
        return self

    def gte(self, column: str, value: str) -> _FakeQuery:
        bound = datetime.fromisoformat(value)
        self._filters.append(lambda r: datetime.fromisoformat(r[column]) >= bound)
        return self

    def lt(self, column: str, value: str) -> _FakeQuery:
        bound = datetime.fromisoformat(value)
        self._filters.append(lambda r: datetime.fromisoformat(r[column]) < bound)
        return self

    def order(self, column: str, **_k: Any) -> _FakeQuery:
        self._order = column
        return self

    def range(self, start: int, end: int) -> _FakeQuery:
        self._range = (start, end)
        return self

    def execute(self) -> Any:
        self._owner.executed += 1
        if self._owner.fail_on == self._table:
            raise RuntimeError(_VENUE_MESSAGE)
        data = [r for r in self._data if all(f(r) for f in self._filters)]
        if self._order is not None:
            column = self._order
            data = sorted(data, key=lambda r: str(r.get(column)))
        if self._range is not None:
            data = data[self._range[0] : self._range[1] + 1]
        return SimpleNamespace(data=data)

    _table = ""

    def insert(self, *_a: Any, **_k: Any) -> _FakeQuery:
        self._owner.writes.append("insert")
        return self


class _FakeSupabase:
    def __init__(self, tables: dict[str, list[dict[str, Any]]], fail_on: str = "") -> None:
        self._tables = tables
        self.fail_on = fail_on
        self.tables_touched: list[str] = []
        self.writes: list[str] = []
        self.executed = 0
        self.max_in_per_query = 0

    def table(self, name: str) -> _FakeQuery:
        self.tables_touched.append(name)
        query = _FakeQuery(self._tables.get(name, []), self)
        query._table = name
        return query


def _iso(ms: int) -> str:
    return (datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=ms)).isoformat()


def _key_row(key_id: str = _KEY_ONE, **o: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": key_id, "user_id": _USER_ONE, "exchange": "okx", "is_active": True,
        "disconnected_at": None, "sync_status": "complete", "created_at": "2026-01-01T00:00:00+00:00",
        "venue_account_id": _ACCOUNT, "api_key_encrypted": _CIPHER,
    }
    row.update(o)
    return row


def _trade(fill_id: str | None, ms: int, strategy: str = "s1", **o: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": f"{strategy}-{fill_id}-{ms}", "strategy_id": strategy, "exchange": "okx",
        "is_fill": True, "exchange_fill_id": fill_id, "timestamp": _iso(ms),
    }
    row.update(o)
    return row


def _tables(trades: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    return {
        "api_keys": [
            _key_row(),
            _key_row(_KEY_SIBLING),  # the same OKX account under a second login
            _key_row(_KEY_DECOY, venue_account_id="fake-account-other"),
        ],
        "strategies": [
            {"id": "s1", "api_key_id": _KEY_ONE},
            {"id": "s2", "api_key_id": _KEY_SIBLING},
            {"id": "s-decoy", "api_key_id": _KEY_DECOY},
        ],
        "trades": trades,
    }


def _fills_at(ages: list[float]) -> list[dict[str, str]]:
    """One venue fill per age; the first is a SPOT fill so more than one instrument type is read."""
    return [_fill(i, age, "SPOT" if i == 0 else "SWAP") for i, age in enumerate(ages)]


def _stored_from(fills: list[dict[str, str]]) -> list[dict[str, Any]]:
    """The account stores every fill the venue holds, keyed by the venue's ``tradeId``."""
    return [_trade(f["tradeId"], int(f["ts"])) for f in fills]


async def _measure(
    fills: list[dict[str, str]],
    *,
    trades: list[dict[str, Any]] | None = None,
    db: _FakeSupabase | None = None,
    **venue: Any,
) -> dict[str, Any]:
    client = _FakeOkx(fills, **venue)
    database = db if db is not None else _FakeSupabase(_tables(_stored_from(fills) if trades is None else trades))
    values: dict[str, Any] = await op.measure_key(client, ReadOnlySupabase(database), _key_row(), _NOW_MS)
    return values


# A venue modelled independently of the probe: it only knows its edge instant and what it does
# with an older begin. Ages are days before the run; each venue-held fill is also stored.
_MATRIX_CASES: list[tuple[str, list[float], dict[str, Any], str]] = [
    # Edge three calendar months back (91 days). A fill 90.5 days old is served, one 91.5 is not.
    (
        "calendar", [5, 40, 80, 89.5, 90.5, 91.5, 92.5],
        {"edge_ms": _CALENDAR_EDGE_MS, "older_begin": "clip"}, "edge_is_calendar_three_months",
    ),
    # Edge 90 days back: the fill 90.5 days old is NOT served, so the calendar rule is out.
    (
        "ninety", [5, 40, 80, 89.5, 90.5, 91.5, 92.5],
        {"edge_ms": _NINETY_EDGE_MS, "older_begin": "clip"}, "edge_is_ninety_days",
    ),
    # No stored fill between 90 and 91 days: the calendar venue is consistent with both rules.
    (
        "indistinguishable", [5, 40, 80, 89.5, 91.5, 92.5],
        {"edge_ms": _CALENDAR_EDGE_MS, "older_begin": "clip"}, "edge_rules_indistinguishable",
    ),
    (
        "empties", [5, 40, 80, 89.5, 90.5, 91.5, 92.5],
        {"edge_ms": _CALENDAR_EDGE_MS, "older_begin": "empty"}, "empties_older_begin",
    ),
    (
        "refuses", [5, 40, 80, 89.5, 90.5, 91.5, 92.5],
        {"edge_ms": _CALENDAR_EDGE_MS, "older_begin": "error"}, "refuses_older_begin",
    ),
    # Shape A's begin (94 days) is inside a 120-day venue: it serves the whole band, so no
    # stored fill older than its oldest went unserved and the edge is not proven.
    (
        "unproven", [5, 40, 80, 89.5, 91.5, 92.5],
        {"edge_ms": _ONE_TWENTY_EDGE_MS, "older_begin": "clip"}, "edge_unproven",
    ),
    # A quiet account: nothing aged 88 days or more anywhere.
    ("quiet", [5, 40, 80], {"edge_ms": _CALENDAR_EDGE_MS, "older_begin": "clip"}, "undecided"),
    # A venue that reaches only 85 days: neither rule fits, and the stored band proves it.
    (
        "neither", [5, 40, 80, 86.5, 88.5, 89.5],
        {"edge_ms": _EIGHTY_FIVE_EDGE_MS, "older_begin": "clip"}, "edge_matches_neither",
    ),
]


@pytest.mark.parametrize(
    "ages, venue, expected",
    [(a, v, e) for _i, a, v, e in _MATRIX_CASES],
    ids=[i for i, _a, _v, _e in _MATRIX_CASES],
)
async def test_every_verdict_is_reproduced_against_a_modelled_venue(
    ages: list[float], venue: dict[str, Any], expected: str
) -> None:
    values = await _measure(_fills_at(ages), **venue)

    assert values["verdict"] == expected
    assert values["a_state"] == values["b_state"] == values["c_state"] == "complete"
    # The record the readings build is one valid line carrying nothing finer than a whole day.
    line = op.emit_record(op._key_record("k1", _RUN_DATE, measured=True, **values))
    assert re.search(r"[0-9]{6,}", line) is None
    assert "trade-" not in line and "bill-" not in line and _PLANTED_AMOUNT not in line


async def test_the_calendar_venue_readings_are_whole_days_and_booleans() -> None:
    values = await _measure(
        _fills_at([5, 40, 80, 89.5, 90.5, 91.5, 92.5]), edge_ms=_CALENDAR_EDGE_MS, older_begin="clip"
    )

    assert values["floor_age_days"] == 90 and values["calendar_edge_age_days"] == 91
    assert values["rules_distinguishable"] is True
    assert values["a_rows"] == 5 and values["a_oldest_age_days"] == 90 and values["a_rows_before_floor"] == 1
    assert values["b_rows"] == 4 and values["b_rows_before_floor"] == 0
    assert values["c_rows"] == 5
    assert values["stored_band_rows"] == 4  # 89.5, 90.5, 91.5 and 92.5 days old
    assert values["stored_band_served_a"] == 2 and values["stored_band_served_b"] == 1
    assert values["stored_band_served_c"] == 2
    assert values["edge_proven"] is True
    assert values["edge_after_days"] == 90 and values["edge_before_days"] == 91
    assert values["calendar_rule_consistent"] is True and values["ninety_rule_consistent"] is False
    assert values["informative"] is True and values["c_short_window"] is False


async def test_the_ninety_day_venue_leaves_the_calendar_rule_inconsistent() -> None:
    values = await _measure(
        _fills_at([5, 40, 80, 89.5, 90.5, 91.5, 92.5]), edge_ms=_NINETY_EDGE_MS, older_begin="clip"
    )

    assert values["edge_after_days"] == 89 and values["edge_before_days"] == 90
    assert values["calendar_rule_consistent"] is False and values["ninety_rule_consistent"] is True
    # Shape B sends exactly the 90-day edge: not older than the venue's reach, so it serves rows.
    assert values["b_answer"] == "rows" and values["b_rows"] == 4


async def test_a_refused_older_begin_leaves_the_edge_readings_absent_and_keeps_b_and_c() -> None:
    values = await _measure(
        _fills_at([5, 40, 80, 89.5, 90.5]),
        edge_ms=_CALENDAR_EDGE_MS, older_begin="error",
    )

    assert values["a_answer"] == "error" and values["a_failure_class"] == "BadRequest"
    assert values["a_rows"] == 0 and values["a_oldest_age_days"] == FIELD_ABSENT
    assert values["edge_proven"] == FIELD_ABSENT and values["calendar_rule_consistent"] == FIELD_ABSENT
    assert values["b_answer"] == "rows" and values["c_answer"] == "rows"
    assert values["verdict"] == "refuses_older_begin"
    assert _VENUE_MESSAGE not in json.dumps(values)


async def test_a_short_no_begin_window_is_a_boolean_not_a_verdict() -> None:
    # C reaches 7 days while A and B reach 90: recorded as c_short_window, verdict unchanged.
    values = await _measure(
        _fills_at([5, 40, 80, 89.5, 90.5, 91.5, 92.5]),
        edge_ms=_CALENDAR_EDGE_MS, older_begin="clip", no_begin_window_ms=7 * _DAY_MS,
    )

    assert values["c_short_window"] is True
    assert values["c_oldest_age_days"] == 5
    assert values["verdict"] == "edge_is_calendar_three_months"


async def test_a_shape_that_did_not_finish_leaves_the_verdict_undecided() -> None:
    # Shape C is cut off by a network failure: the other two shapes would decide, but a verdict
    # drawn beside an unfinished shape is not evidence.
    values = await _measure(
        _fills_at([5, 40, 80, 89.5, 90.5, 91.5, 92.5]),
        edge_ms=_CALENDAR_EDGE_MS, older_begin="clip",
        raise_on=lambda _n, p: ccxt.NetworkError(_VENUE_MESSAGE) if "begin" not in p else None,
    )

    assert values["c_state"] == "failed" and values["c_failure_class"] == "NetworkError"
    assert values["a_state"] == values["b_state"] == "complete"
    assert values["verdict"] == "undecided"


async def test_a_spent_shape_budget_reads_call_ceiling_and_the_others_still_run(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(op, "A_CEILING", 2)
    values = await _measure(
        _fills_at([5, 40, 80, 89.5, 90.5, 91.5, 92.5]), edge_ms=_CALENDAR_EDGE_MS, older_begin="clip"
    )

    assert values["a_state"] == "call_ceiling"
    assert values["b_state"] == "complete" and values["c_state"] == "complete"
    assert values["verdict"] == "undecided"


async def test_the_stored_band_reads_only_this_accounts_okx_fills_in_the_band() -> None:
    # Decoys that must NOT enter the ground truth, each placed so that counting it would change
    # the edge: an unserved older fill of ANOTHER account, a legacy summary row (is_fill false), a
    # fill stored for another exchange, a fill in no strategy of the account. The sibling login's
    # strategy stores the 91.5-day fill a second time: one fill, one count.
    fills = _fills_at([5, 40, 80, 89.5, 90.5, 91.5, 92.5])
    trades = _stored_from(fills) + [
        _trade(fills[5]["tradeId"], int(fills[5]["ts"]), strategy="s2"),
        _trade("decoy-other-account", _at(90.7), strategy="s-decoy"),
        _trade("decoy-summary-row", _at(90.8), is_fill=False),
        _trade("decoy-other-exchange", _at(90.6), exchange="binance"),
        _trade("decoy-no-strategy", _at(90.9), strategy="s-unknown"),
    ]
    db = _FakeSupabase(_tables(trades))
    values = await _measure(fills, db=db, edge_ms=_CALENDAR_EDGE_MS, older_begin="clip")

    assert values["stored_band_rows"] == 4
    assert values["edge_before_days"] == 91
    assert values["verdict"] == "edge_is_calendar_three_months"
    # Read only: select on the three tables, one in_ per query, nothing written.
    assert db.writes == []
    assert set(db.tables_touched) == {"api_keys", "strategies", "trades"}
    assert db.max_in_per_query == 1


async def test_a_key_with_no_venue_account_reads_its_own_strategies_only() -> None:
    fills = _fills_at([5, 89.5, 91.5, 92.5])
    db = _FakeSupabase(_tables(_stored_from(fills)))
    client = _FakeOkx(fills, edge_ms=_CALENDAR_EDGE_MS)

    values = await op.measure_key(
        client, ReadOnlySupabase(db), _key_row(venue_account_id=None), _NOW_MS
    )

    assert values["stored_band_rows"] == 3
    assert "api_keys" not in db.tables_touched  # no account to look siblings up by


async def test_an_unreadable_stored_band_makes_every_stored_reading_absent_not_zero() -> None:
    fills = _fills_at([5, 40, 80, 89.5, 90.5, 91.5, 92.5])
    db = _FakeSupabase(_tables(_stored_from(fills)), fail_on="trades")
    values = await _measure(fills, db=db, edge_ms=_CALENDAR_EDGE_MS, older_begin="clip")

    for key in ("stored_band_rows", "stored_band_served_a", "edge_proven", "edge_before_days"):
        assert values[key] == FIELD_ABSENT
    assert values["a_state"] == "complete"
    assert values["verdict"] == "undecided"
    assert _VENUE_MESSAGE not in json.dumps(values)


async def test_a_stored_band_past_the_page_cap_is_unavailable_not_short(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Four band rows with a page of two and a cap of one page: the read never sees a short page.
    monkeypatch.setattr(op, "_BAND_PAGE", 2)
    monkeypatch.setattr(op, "_BAND_MAX_PAGES", 1)
    values = await _measure(
        _fills_at([5, 40, 80, 89.5, 90.5, 91.5, 92.5]), edge_ms=_CALENDAR_EDGE_MS, older_begin="clip"
    )

    assert values["stored_band_rows"] == FIELD_ABSENT
    assert values["verdict"] == "undecided"


async def test_a_stored_fill_without_an_id_makes_the_band_unavailable() -> None:
    fills = _fills_at([5, 89.5, 91.5, 92.5])
    values = await _measure(
        fills, trades=[*_stored_from(fills), _trade(None, _at(90.5))],
        edge_ms=_CALENDAR_EDGE_MS, older_begin="clip",
    )

    assert values["stored_band_rows"] == FIELD_ABSENT


async def test_the_stored_band_is_paged_in_a_stable_order() -> None:
    # 2,500 stored fills need three pages of 1,000: every fill is read exactly once.
    fills = [_fill(i, 90.5 + i / 100_000) for i in range(2500)]
    values = await _measure(fills, edge_ms=_CALENDAR_EDGE_MS, older_begin="clip")

    assert values["stored_band_rows"] == 2500


# ---------------------------------------------------------------------------
# Task 3: the run loop, the summary, the exit codes, the fingerprint and the redaction gate.
# ---------------------------------------------------------------------------


class _Harness:
    """Everything ``run()`` reaches for, patched in one place and recorded."""

    def __init__(
        self,
        key_rows: list[dict[str, Any]],
        clients: list[Any],
        trades: list[dict[str, Any]] | None = None,
    ) -> None:
        tables = _tables(trades or [])
        tables["api_keys"] = key_rows
        tables["strategies"] = [{"id": "s1", "api_key_id": _KEY_ONE}]
        self.supabase = _FakeSupabase(tables)
        self.clients = list(clients)
        self.decrypted: list[Any] = []
        self.closed: list[Any] = []

    def install(self, monkeypatch: pytest.MonkeyPatch) -> None:
        async def _db_execute(fn: Any) -> Any:
            return fn()

        def _decrypt(row: dict[str, Any], _kek: bytes) -> tuple[str, str, None]:
            self.decrypted.append(row.get("id"))
            return ("fake-k", "fake-s", None)

        def _make_client(_venue: str, *_a: Any) -> Any:
            return self.clients[len(self.decrypted) - 1]

        async def _aclose(exchange: Any) -> None:
            self.closed.append(exchange)

        monkeypatch.setattr(op, "_utc_now", lambda: _RUN_AT)
        monkeypatch.setattr("services.db.get_supabase", lambda: self.supabase)
        monkeypatch.setattr("services.db.db_execute", _db_execute)
        monkeypatch.setattr("services.encryption.get_kek", lambda: b"fake-kek")
        monkeypatch.setattr("services.encryption.decrypt_credentials", _decrypt)
        monkeypatch.setattr("services.job_worker._make_exchange_client", _make_client)
        monkeypatch.setattr("services.exchange.aclose_exchange", _aclose)


def _lines(capsys: pytest.CaptureFixture[str]) -> tuple[list[dict[str, Any]], str]:
    captured = capsys.readouterr()
    return [json.loads(line) for line in captured.out.splitlines() if line.strip()], captured.err


_DECIDED_AGES = [5.0, 40.0, 80.0, 89.5, 90.5, 91.5, 92.5]


def _decided_client() -> tuple[Any, list[dict[str, Any]]]:
    """A calendar-rule venue and the account's stored copy of what it holds: a decided verdict."""
    fills = _fills_at(_DECIDED_AGES)
    return _FakeOkx(fills, edge_ms=_CALENDAR_EDGE_MS, older_begin="clip"), _stored_from(fills)


async def test_run_end_to_end_prints_one_key_line_per_key_and_a_summary_that_counts_them(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    client, trades = _decided_client()
    revoked = _key_row("fake-key-id-two", sync_status="revoked")
    harness = _Harness([_key_row(), revoked], [client], trades)
    harness.install(monkeypatch)

    exit_code = await op.run()

    records, err = _lines(capsys)
    assert [r["record"] for r in records] == ["key", "key", "summary"]
    key, skipped, summary = records
    assert key["label"] == "k1" and key["measured"] is True and key["venue"] == "okx"
    assert key["verdict"] == "edge_is_calendar_three_months"
    assert skipped["label"] == "k2" and skipped["unmeasurable_reason"] == "key_not_eligible"
    assert skipped["verdict"] == FIELD_ABSENT
    # The printed key lines are counted by the summary: the orchestrator checks this equality.
    assert summary == {
        "record": "summary", "run_date": _RUN_DATE, "keys_total": 2, "keys_eligible": 1,
        "keys_measured": 1, "keys_unmeasurable": 0, "shapes_incomplete": 0,
        "verdict": "edge_is_calendar_three_months",
    }
    assert exit_code == op.EXIT_OK
    # Decrypted once (the revoked key never), client closed, nothing written.
    assert harness.decrypted == [_KEY_ONE]
    assert harness.closed == [client]
    assert harness.supabase.writes == []
    assert set(harness.supabase.tables_touched) <= {"api_keys", "strategies", "trades"}
    blob = json.dumps(records) + err
    for needle in (_KEY_ONE, _USER_ONE, _CIPHER, "fake-k", "fake-s", _ACCOUNT):
        assert needle not in blob


async def test_run_a_key_that_fails_outside_the_shapes_prints_its_class_only(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    harness = _Harness([_key_row()], [object()])
    harness.install(monkeypatch)

    def _boom(*_a: Any) -> Any:
        raise ccxt.AuthenticationError(_VENUE_MESSAGE)

    monkeypatch.setattr("services.encryption.decrypt_credentials", _boom)

    exit_code = await op.run()

    records, err = _lines(capsys)
    assert exit_code == op.EXIT_FAILED
    assert records[0]["unmeasurable_reason"] == "failure" and records[0]["measured"] is False
    assert records[-1]["keys_unmeasurable"] == 1
    assert "k1 failed: AuthenticationError" in err
    assert _VENUE_MESSAGE not in json.dumps(records) + err


async def test_run_closes_the_client_when_the_measurement_itself_raises(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    client, trades = _decided_client()
    harness = _Harness([_key_row()], [client], trades)
    harness.install(monkeypatch)

    async def _boom(*_a: Any) -> dict[str, Any]:
        raise RuntimeError(_VENUE_MESSAGE)

    monkeypatch.setattr(op, "measure_key", _boom)

    exit_code = await op.run()

    records, err = _lines(capsys)
    assert exit_code == op.EXIT_FAILED and harness.closed == [client]
    assert "k1 failed: RuntimeError" in err and _VENUE_MESSAGE not in json.dumps(records) + err


@pytest.mark.parametrize(
    "key_rows",
    [[], [_key_row(sync_status="revoked")]],
    ids=["no-keys", "only-an-ineligible-key"],
)
async def test_run_that_measured_no_key_exits_1(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], key_rows: list[dict[str, Any]]
) -> None:
    # PROD holds one OKX account. If its key were revoked before the run, "every eligible key was
    # measured" is vacuously true; an exit 0 with no measurement is a pass with no evidence.
    harness = _Harness(key_rows, [])
    harness.install(monkeypatch)

    exit_code = await op.run()

    records, err = _lines(capsys)
    summary = records[-1]
    assert summary["record"] == "summary" and summary["keys_measured"] == 0
    assert summary["keys_unmeasurable"] == 0 and summary["verdict"] == "undecided"
    assert exit_code == op.EXIT_FAILED
    assert err.strip() == "refused: no eligible key was measured"
    assert harness.decrypted == []


async def test_run_a_quiet_key_exits_1_on_the_verdict_alone(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # The key is eligible, measured, and every shape completed; the account simply holds nothing
    # aged 88 days or more, so the verdict is undecided. A quiet account never reads as a pass.
    fills = _fills_at([5, 40, 80])
    client = _FakeOkx(fills, edge_ms=_CALENDAR_EDGE_MS, older_begin="clip")
    _Harness([_key_row()], [client], _stored_from(fills)).install(monkeypatch)

    exit_code = await op.run()

    records, _err = _lines(capsys)
    key, summary = records
    assert key["measured"] is True and key["informative"] is False
    assert key["a_state"] == key["b_state"] == key["c_state"] == "complete"
    assert summary["keys_measured"] == 1 and summary["keys_unmeasurable"] == 0
    assert summary["shapes_incomplete"] == 0 and summary["verdict"] == "undecided"
    assert exit_code == op.EXIT_FAILED


async def test_run_a_shape_that_did_not_finish_exits_1(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(op, "INST_PAGE_CAP", 1)  # 150 SWAP fills cannot be read in one page
    fills = [_fill(i, 10 + i / 100) for i in range(150)]
    client = _FakeOkx(fills, edge_ms=_CALENDAR_EDGE_MS, older_begin="clip")
    _Harness([_key_row()], [client], _stored_from(fills)).install(monkeypatch)

    exit_code = await op.run()

    records, _err = _lines(capsys)
    assert records[-1]["shapes_incomplete"] == 3
    assert exit_code == op.EXIT_FAILED


def _measured_record(verdict: str, **overrides: Any) -> dict[str, Any]:
    values: dict[str, Any] = {
        "a_state": "complete", "b_state": "complete", "c_state": "complete", "verdict": verdict,
    }
    values.update(overrides)
    return op._key_record("k1", _RUN_DATE, measured=True, **values)


def test_the_summary_verdict_is_the_common_verdict_or_undecided() -> None:
    same = op.summarize([_measured_record("edge_is_ninety_days"), _measured_record("edge_is_ninety_days")], _RUN_DATE)
    split = op.summarize([_measured_record("edge_is_ninety_days"), _measured_record("edge_is_calendar_three_months")], _RUN_DATE)
    none = op.summarize([op._unmeasured_record("k1", _RUN_DATE)], _RUN_DATE)

    assert same["verdict"] == "edge_is_ninety_days"
    assert split["verdict"] == "undecided"
    assert none["verdict"] == "undecided" and none["keys_measured"] == 0
    assert none["keys_eligible"] == 0  # an ineligible key is not counted against the run
    for summary in (same, split, none):
        op.emit_record(summary)  # every summary validates


def test_the_summary_counts_unfinished_shapes_and_unmeasurable_eligible_keys() -> None:
    records = [
        _measured_record("undecided", b_state="incomplete", c_state="failed"),
        op._unmeasured_record("k2", _RUN_DATE, RuntimeError(_VENUE_MESSAGE)),
        op._unmeasured_record("k3", _RUN_DATE),
    ]

    summary = op.summarize(records, _RUN_DATE)

    assert summary["keys_total"] == 3 and summary["keys_eligible"] == 2
    assert summary["keys_measured"] == 1 and summary["keys_unmeasurable"] == 1
    assert summary["shapes_incomplete"] == 2


def _forbidden_needles(fills: list[dict[str, str]]) -> list[str]:
    """Every identifier, amount and raw time a venue row carries: none may reach stdout."""
    needles = [_PLANTED_AMOUNT, "98765"]
    for fill in fills:
        needles.extend([fill["tradeId"], fill["billId"], fill["ts"], fill["instId"]])
    return needles


async def test_a_planted_amount_never_reaches_stdout(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # (1) Every fill of a full run carries the planted amount and a raw time; a second key's venue
    # refuses every request with the planted venue message. Neither reaches stdout or stderr.
    fills = _fills_at(_DECIDED_AGES)
    good = _FakeOkx(fills, edge_ms=_CALENDAR_EDGE_MS, older_begin="clip")
    refusing = _FakeOkx(fills, raise_on=lambda _n, _p: ccxt.BadRequest(_VENUE_MESSAGE))
    second = _key_row("fake-key-id-two")
    harness = _Harness([_key_row(), second], [good, refusing], _stored_from(fills))
    harness.install(monkeypatch)

    await op.run()

    captured = capsys.readouterr()
    blob = captured.out + captured.err
    for needle in _forbidden_needles(fills):
        assert needle not in blob
    assert _VENUE_MESSAGE not in blob

    # (2) A reading that carries the amount into a count key (the slip a future change could make)
    # is refused by the emitter and reaches no output line.
    leaky_client, trades = _decided_client()
    _Harness([_key_row()], [leaky_client], trades).install(monkeypatch)

    async def _leaky(*_a: Any) -> dict[str, Any]:
        return {"a_rows": float(_PLANTED_AMOUNT)}

    monkeypatch.setattr(op, "measure_key", _leaky)

    with pytest.raises(ValueError) as caught:
        await op.run()

    leaked = capsys.readouterr()
    assert "a_rows" in str(caught.value)
    assert "98765" not in str(caught.value) + leaked.out + leaked.err


async def test_stdout_carries_only_declared_records_and_no_raw_time(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # The emitter is the only way out: every stdout line is a whole declared record, and no line
    # holds a figure as fine as a raw millisecond time (13 digits) or an id-length digit run.
    client, trades = _decided_client()
    _Harness([_key_row()], [client], trades).install(monkeypatch)

    await op.run()

    out = capsys.readouterr().out
    lines = [line for line in out.splitlines() if line.strip()]
    assert len(lines) == 2
    for line in lines:
        assert line.startswith('{"')
        assert re.search(r"[0-9]{6,}", line) is None
        parsed = json.loads(line)
        want = op.KEY_RECORD_KEYS if parsed["record"] == "key" else op.SUMMARY_RECORD_KEYS
        assert set(parsed) == set(want)


# --- The fingerprint and main ------------------------------------------------


def test_deploy_fingerprint_is_one_line_and_moves_with_the_vocabulary(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    line = op.deploy_fingerprint()

    assert line.startswith("okxbegin ")
    assert "\n" not in line
    # The reviewed line itself: the orchestrator compares the worker's printed line with it, so a
    # record-vocabulary change must move this literal in the same commit.
    assert line == "okxbegin 0 1 45 8 8 4"
    parts = line.split()
    assert parts[3] == str(len(op.KEY_RECORD_KEYS)) and parts[4] == str(len(op.SUMMARY_RECORD_KEYS))
    assert parts[5] == str(len(op.FLOOR_VERDICTS)) and parts[6] == str(len(op.SHAPE_STATES))
    monkeypatch.setattr(op, "KEY_RECORD_KEYS", (*op.KEY_RECORD_KEYS, "a_new_key"))
    assert op.deploy_fingerprint() != line


def test_main_prints_the_exception_type_only_on_a_run_level_failure(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import logging

    async def _boom() -> int:
        raise RuntimeError(_VENUE_MESSAGE)

    monkeypatch.setattr(op, "run", _boom)
    try:
        assert op.main([]) == op.EXIT_FAILED
    finally:
        logging.disable(logging.NOTSET)

    captured = capsys.readouterr()
    assert captured.err.strip() == "failed: RuntimeError"
    assert _VENUE_MESSAGE not in captured.out + captured.err


def test_main_takes_no_argument() -> None:
    # No argument means no identifier is ever typed on the worker's start command.
    with pytest.raises(SystemExit) as caught:
        op.main(["k1"])

    assert caught.value.code == 2
