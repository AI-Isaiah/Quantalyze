"""Phase 272 OKXARCHIVE TODO-03: the read-only, counts-only OKX ``begin`` reach probe.

OKX documents ``GET /api/v5/trade/fills-history`` as serving "the last 3 months" and says nothing
about a ``begin`` older than that (an error, an empty answer, or a clip to the venue's own edge),
nor whether "3 months" is calendar months or 90 days (RESEARCH A3, the OKX page as read on
2026-12-09 for that research; this module's author did not re-fetch it). The repo's fills floor,
``_okx_fills_begin_floor_ms``, was therefore set from a documented reading, never measured. A key
decrypts only inside the worker (Phase 186 D-01), so this is a reviewed script that the phase
orchestrator runs once on the Railway backfill worker, modelled on ``scripts/bybitreads_probe.py``
and ``scripts/derivegaps_probe.py``. It measures the VENUE, not the repo's reader: a probe that
called the reader would stop measuring the venue the moment the reader changes.

WHAT IT MEASURES, per eligible OKX key (labels ``k1..kN``). Three request shapes, each a full walk
over the repo's fill instrument types with a page size of 100, ``after`` set to the last bill id
from page two on, and ``begin`` sent on EVERY page of shapes A and B (without it OKX falls back to
a short default window on later pages, which is what shape C measures):

  * A, ``begin`` = now minus 94 days (older than the venue's reach on every date);
  * B, ``begin`` = the shipped floor, taken from ``_okx_fills_begin_floor_ms``;
  * C, no ``begin``.

Per shape: the venue's ANSWER (``rows``, ``empty`` or ``error``), whether the walk FINISHED
(``state``), the row and page counts, the whole-day age of the oldest served fill, the rows older
than the shipped floor and a fixed-format histogram of served fills aged 85 to 93 whole days.
A ccxt ``BadRequest`` or ``ExchangeError`` raised before the shape served any row IS the venue's
answer to that ``begin``: state ``complete``, answer ``error``. Any other exception, or one of
those two after rows were served, is a walk that did not finish. A walk that ends on its page cap
is ``incomplete``, a spent call budget is ``call_ceiling``.

GROUND TRUTH. The account's STORED OKX fills in the band from now minus 94 days up to now minus 85
days are read through the read-only database view and matched to the venue's rows by
``exchange_fill_id`` equal to the row's ``tradeId``. A stored fill older than shape A's oldest
served fill and not served by A proves the venue (not the account's history) stopped A: that is
the venue's edge, bracketed between that fill and A's oldest. Two candidate edge rules are checked
at millisecond precision inside the process: the calendar rule (now minus three calendar months,
by this module's own arithmetic, never by the floor function) and the 90-day rule. Only booleans
and whole-day ages leave the process, because a whole-day age alone is off by one against an edge
instant.

THE VERDICT (``floor_verdict``, pure and total, first match wins; the plan-06 floor action in
brackets):

  1. ``undecided``: any shape state is not ``complete``, or the reading is not informative
     (some shape served a fill aged at least 88 whole days, or the stored band holds one).
     [no floor change; stop and report]
  2. ``refuses_older_begin``: A answered ``error`` (BadRequest or ExchangeError) and B answered
     rows. [keep]
  3. ``empties_older_begin``: A answered ``empty`` and B answered rows. [keep]
  4. ``edge_unproven``: A answered rows and no stored fill older than A's oldest served fill went
     unserved. [keep]
  5. ``edge_is_calendar_three_months``: the calendar rule is consistent and the 90-day rule is not.
     [move: drop the one added day]
  6. ``edge_is_ninety_days``: the 90-day rule is consistent and the calendar rule is not. [keep,
     record it]
  7. ``edge_rules_indistinguishable``: both rules are consistent. [keep, record: the later rule
     wherever one run cannot tell them apart]
  8. ``edge_matches_neither``: A answered rows, the edge is proven and neither rule is consistent.
     [keep, record the interval]
  9. otherwise ``undecided``.

A rule is consistent when A's oldest served fill is no older than the rule's edge AND the youngest
stored-but-unserved fill older than it is older than the rule's edge. A short no-``begin`` window
(C reaching under 30 days while A or B reach at least 85) is the boolean ``c_short_window``, not a
verdict.

REDACTION CONTRACT (the output is pasted into a tracked file in a public repo): labels ``k1..kN``,
counts, booleans, whole-day ages and closed-vocabulary tokens. No amount, id, symbol, account,
venue text or timestamp finer than the run date. The only path to stdout is ``emit_record``, which
refuses any key outside the declared records and any value outside the declared vocabulary, then
re-checks with ``assert_sanitized``. "Not measured" is the word ``field-absent``, never 0. Logging
is switched off for the run, and a failure prints the exception TYPE only. Rows are counted in
memory, never printed.

READ-ONLY. The database is obtained once, through ``ReadOnlySupabase`` (select only). Every venue
call goes through ``ReadOnlyRecordingExchange``: it resolves implicit GET methods and a closed list
of read methods only, counts each call and stops at its ceiling. Each shape has its own view and
ceiling, so one shape that spends its budget does not starve the others. Nothing here places an
order, applies for an archive or moves funds; ``tests/test_okxbegin_probe.py`` pins that on this
file's own text.

USAGE. No arguments, so no identifier is ever typed. The orchestrator runs it once on the Railway
backfill worker through a temporary start-command wrapper, reads the lines from the service log and
pastes only the lines that start with an opening brace and a quote (one per key, then one summary).
Before the run, the worker's deployed copy proves it is the reviewed one:
``python -c 'import scripts.okxbegin_probe as p; print(p.deploy_fingerprint())'`` prints one line
that must equal the line computed at the reviewed commit.

EXIT CODES
----------
  0  at least one eligible key was measured, every eligible key was measured, every shape
     completed and the summary verdict is not ``undecided``
  1  no eligible key was measured, any eligible key could not be measured, any shape did not
     complete, the verdict is ``undecided`` (a quiet account never reads as a pass), or any other
     failure (the exception TYPE only on stderr)
"""

from __future__ import annotations

import argparse
import asyncio
import calendar
import json
import logging
import re
import sys
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Final

from scripts.bybit_upnl_probe import FAILURE_CLASSES, FIELD_ABSENT
from scripts.derivegaps_probe import (
    UNMEASURABLE_REASONS,
    ReadOnlyRecordingExchange,
    failure_token,
)
from scripts.deribit_ground_truth import assert_sanitized
from scripts.walletoffset_probe import ReadOnlySupabase
from services.allocator_equity_derive import eligible_key_predicate
from services.exchange import _OKX_FILL_INST_TYPES, _okx_fills_begin_floor_ms

EXIT_OK: Final[int] = 0
EXIT_FAILED: Final[int] = 1

# ---------------------------------------------------------------------------
# Budgets and day constants. Module constants (not Final) so a test can lower them.
# ---------------------------------------------------------------------------

#: Calls per shape view: one walk over four instrument types of about 13 pages for the
#: discuss-time account, plus one empty page per empty type; 150 leaves room for a busier account.
A_CEILING: int = 150
B_CEILING: int = 150
C_CEILING: int = 150

#: Pages read per instrument type. A type that still has a full page after its pages reads
#: ``incomplete``: its counts would be a lower bound.
INST_PAGE_CAP: int = 30

_DAY_MS: Final[int] = 24 * 60 * 60 * 1000
#: Shape A's ``begin``, in days before the run. Older than the venue's reach on every date.
A_BEGIN_DAYS: Final[int] = 94
#: The stored band is the fills aged from ``A_BEGIN_DAYS`` up to (not including) this many days.
BAND_MIN_AGE_DAYS: Final[int] = 85
#: A reading is informative only when some fill aged at least this many whole days exists.
INFORMATIVE_MIN_AGE_DAYS: Final[int] = 88
#: C reaching less than this many days while A or B reach ``BAND_MIN_AGE_DAYS`` is a short window.
SHORT_WINDOW_DAYS: Final[int] = 30

#: The age histogram covers these whole-day ages, one count each, in a fixed format.
HIST_FIRST_AGE: Final[int] = 85
HIST_LAST_AGE: Final[int] = 93

_METHOD: Final[str] = "private_get_trade_fills_history"
_PAGE_LIMIT: Final[str] = "100"
_PAGE_SIZE: Final[int] = 100

# ---------------------------------------------------------------------------
# The closed record vocabulary, declared once and used by the validator and the builders.
# ---------------------------------------------------------------------------

SHAPES: Final[tuple[str, ...]] = ("a", "b", "c")
SHAPE_STATES: Final[tuple[str, ...]] = ("complete", "incomplete", "failed", "call_ceiling")
SHAPE_ANSWERS: Final[tuple[str, ...]] = ("rows", "empty", "error")
#: The eight verdicts; row 9 of the table repeats ``undecided``.
FLOOR_VERDICTS: Final[tuple[str, ...]] = (
    "undecided",
    "refuses_older_begin",
    "empties_older_begin",
    "edge_unproven",
    "edge_is_calendar_three_months",
    "edge_is_ninety_days",
    "edge_rules_indistinguishable",
    "edge_matches_neither",
)

#: The failure classes that, raised before a shape served any row, are the venue's own answer to
#: its ``begin``. Every other class (an authentication or permission refusal, a rate limit, a
#: network failure) is a walk that did not finish: it says nothing about ``begin``.
_ANSWER_ERROR_CLASSES: Final[tuple[str, ...]] = ("BadRequest", "ExchangeError")

_MAX_KEYS: Final[int] = 999
_LABEL_RE = re.compile(r"^k[0-9]{1,3}$")
_DATE_RE = re.compile(r"^20[0-9]{2}-[0-9]{2}-[0-9]{2}$")
_HIST_RE = re.compile(
    "^" + ",".join(f"{age}:[0-9]+" for age in range(HIST_FIRST_AGE, HIST_LAST_AGE + 1)) + "$"
)

_SHAPE_FIELDS: Final[tuple[str, ...]] = (
    "state",
    "answer",
    "failure_class",
    "rows",
    "pages",
    "oldest_age_days",
    "rows_before_floor",
    "age_hist",
)


def _shape_keys(prefix: str) -> tuple[str, ...]:
    return tuple(f"{prefix}_{name}" for name in _SHAPE_FIELDS)


_KEY_HEADER_KEYS: Final[tuple[str, ...]] = (
    "record",
    "label",
    "venue",
    "run_date",
    "measured",
    "unmeasurable_reason",
)

#: Run-level readings, taken after the three shapes and the stored band.
_RUN_LEVEL_KEYS: Final[tuple[str, ...]] = (
    "floor_age_days",
    "calendar_edge_age_days",
    "rules_distinguishable",
    "stored_band_rows",
    "stored_band_served_a",
    "stored_band_served_b",
    "stored_band_served_c",
    "edge_proven",
    "edge_after_days",
    "edge_before_days",
    "calendar_rule_consistent",
    "ninety_rule_consistent",
    "informative",
    "c_short_window",
    "verdict",
)

KEY_RECORD_KEYS: Final[tuple[str, ...]] = (
    *_KEY_HEADER_KEYS,
    *(key for shape in SHAPES for key in _shape_keys(shape)),
    *_RUN_LEVEL_KEYS,
)

SUMMARY_RECORD_KEYS: Final[tuple[str, ...]] = (
    "record",
    "run_date",
    "keys_total",
    "keys_eligible",
    "keys_measured",
    "keys_unmeasurable",
    "shapes_incomplete",
    "verdict",
)


def _is_bool(x: Any) -> bool:
    return isinstance(x, bool)


def _is_bool_or_absent(x: Any) -> bool:
    return isinstance(x, bool) or (isinstance(x, str) and x == FIELD_ABSENT)


def _is_count(x: Any) -> bool:
    return isinstance(x, int) and not isinstance(x, bool) and x >= 0


def _is_count_or_absent(x: Any) -> bool:
    return _is_count(x) or (isinstance(x, str) and x == FIELD_ABSENT)


def _is_str_matching(pattern: re.Pattern[str]) -> Callable[[Any], bool]:
    return lambda x: isinstance(x, str) and pattern.match(x) is not None


def _is_one_of(allowed: Sequence[str]) -> Callable[[Any], bool]:
    return lambda x: isinstance(x, str) and x in allowed


def _is_token_or_absent(allowed: Sequence[str]) -> Callable[[Any], bool]:
    return _is_one_of((*allowed, FIELD_ABSENT))


def _is_hist_or_absent(x: Any) -> bool:
    return isinstance(x, str) and (x == FIELD_ABSENT or _HIST_RE.match(x) is not None)


def _shape_validators(prefix: str) -> dict[str, Callable[[Any], bool]]:
    return {
        f"{prefix}_state": _is_token_or_absent(SHAPE_STATES),
        f"{prefix}_answer": _is_token_or_absent(SHAPE_ANSWERS),
        f"{prefix}_failure_class": _is_token_or_absent(FAILURE_CLASSES),
        f"{prefix}_rows": _is_count_or_absent,
        f"{prefix}_pages": _is_count_or_absent,
        f"{prefix}_oldest_age_days": _is_count_or_absent,
        f"{prefix}_rows_before_floor": _is_count_or_absent,
        f"{prefix}_age_hist": _is_hist_or_absent,
    }


_KEY_VALIDATORS: dict[str, Callable[[Any], bool]] = {
    "record": _is_one_of(("key",)),
    "label": _is_str_matching(_LABEL_RE),
    "venue": _is_one_of(("okx",)),
    "run_date": _is_str_matching(_DATE_RE),
    "measured": _is_bool,
    "unmeasurable_reason": _is_one_of(UNMEASURABLE_REASONS),
    **{key: check for shape in SHAPES for key, check in _shape_validators(shape).items()},
    "floor_age_days": _is_count_or_absent,
    "calendar_edge_age_days": _is_count_or_absent,
    "rules_distinguishable": _is_bool_or_absent,
    "stored_band_rows": _is_count_or_absent,
    "stored_band_served_a": _is_count_or_absent,
    "stored_band_served_b": _is_count_or_absent,
    "stored_band_served_c": _is_count_or_absent,
    "edge_proven": _is_bool_or_absent,
    "edge_after_days": _is_count_or_absent,
    "edge_before_days": _is_count_or_absent,
    "calendar_rule_consistent": _is_bool_or_absent,
    "ninety_rule_consistent": _is_bool_or_absent,
    "informative": _is_bool_or_absent,
    "c_short_window": _is_bool_or_absent,
    "verdict": _is_token_or_absent(FLOOR_VERDICTS),
}

_SUMMARY_VALIDATORS: dict[str, Callable[[Any], bool]] = {
    "record": _is_one_of(("summary",)),
    "run_date": _is_str_matching(_DATE_RE),
    "keys_total": _is_count,
    "keys_eligible": _is_count,
    "keys_measured": _is_count,
    "keys_unmeasurable": _is_count,
    "shapes_incomplete": _is_count,
    "verdict": _is_one_of(FLOOR_VERDICTS),
}

if set(_KEY_VALIDATORS) != set(KEY_RECORD_KEYS) or set(_SUMMARY_VALIDATORS) != set(
    SUMMARY_RECORD_KEYS
):  # pragma: no cover - a declaration error, caught at import
    raise RuntimeError("okxbegin_probe: a record vocabulary and its validators disagree")


def _check_keys(path: str, got: Mapping[str, Any], want: Sequence[str]) -> None:
    extra = sorted(set(got) - set(want))
    missing = sorted(set(want) - set(got))
    if extra or missing:
        raise ValueError(f"{path}: keys differ from the whitelist extra={extra} missing={missing}")


def validate_record(record: Mapping[str, Any]) -> None:
    """Raise ``ValueError`` unless ``record`` is exactly the declared vocabulary.

    The message names the PATH of the offending entry and never its value: an unredacted
    venue string must not leak through its own rejection."""
    if not isinstance(record, Mapping):
        raise ValueError("record: not a mapping")
    kind = record.get("record")
    if kind == "key":
        want, validators = KEY_RECORD_KEYS, _KEY_VALIDATORS
    elif kind == "summary":
        want, validators = SUMMARY_RECORD_KEYS, _SUMMARY_VALIDATORS
    else:
        raise ValueError("record.record: value outside the declared vocabulary")
    _check_keys("record", record, want)
    for key, check in validators.items():
        if not check(record[key]):
            raise ValueError(f"record.{key}: value outside the declared vocabulary")
    assert_sanitized(dict(record))


def emit_record(record: Mapping[str, Any]) -> str:
    """The ONLY path to stdout: validate, then serialize one compact JSON line."""
    validate_record(record)
    return json.dumps(record, sort_keys=True, separators=(",", ":"), allow_nan=False)


# ---------------------------------------------------------------------------
# Small helpers.
# ---------------------------------------------------------------------------


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _shape_view(client: Any, ceiling: int) -> ReadOnlyRecordingExchange:
    """One GET-only, counted view for one shape: it has its own call budget."""
    return ReadOnlyRecordingExchange(client, ceiling)


def _age_days(now_ms: int, stamp_ms: int) -> int:
    """Whole days between a stamp and now, floored at 0 (a stamp in the future is not an age)."""
    return max(0, (now_ms - stamp_ms) // _DAY_MS)


# ---------------------------------------------------------------------------
# The shape walk. The venue is measured, not the repo's reader.
# ---------------------------------------------------------------------------


def _fill_page(reply: Any) -> list[dict[str, Any]]:
    """The rows of one reply. A reply without a ``data`` list, or a list holding anything but
    objects, raises: reading it as an empty page would end a walk as if the venue had no more
    data, and a shape would report a cut-short read as complete. Every caller sits in a ``try``
    that maps the exception to a failed state. No venue text in the message."""
    data = reply.get("data") if isinstance(reply, dict) else None
    if not isinstance(data, list):
        raise ValueError("reply has no data list")
    if not all(isinstance(item, dict) for item in data):
        raise ValueError("reply list holds a non-object row")
    return list(data)


def _fill_stamp(row: Mapping[str, Any]) -> tuple[str, int]:
    """``(tradeId, ts in ms)`` of one fill. A row without either raises: dropping it would leave
    the counts or the oldest age short with no signal."""
    trade_id = row.get("tradeId")
    stamp = row.get("ts")
    if not (isinstance(trade_id, str) and trade_id):
        raise ValueError("fill row has no tradeId")
    if not (isinstance(stamp, str) and stamp.isascii() and stamp.isdigit()):
        raise ValueError("fill row has no readable ts")
    return trade_id, int(stamp)


async def _walk_inst_type(
    view: ReadOnlyRecordingExchange,
    inst_type: str,
    begin_ms: int | None,
    seen: dict[str, int],
    progress: dict[str, int],
) -> bool:
    """Read one instrument type's pages the way the live reader pages them. Returns True when
    the walk reached a natural end (an empty page or a short page), False when it did not: the
    page cap was spent on full pages, or a full page carried no usable ``billId`` or repeated
    the one it was sent. ``begin`` goes on every page and ``after`` from page two."""
    cursor = ""
    for _ in range(INST_PAGE_CAP):
        params = {"instType": inst_type, "limit": _PAGE_LIMIT}
        if cursor:
            params["after"] = cursor
        if begin_ms is not None:
            params["begin"] = str(begin_ms)
        data = _fill_page(await getattr(view, _METHOD)(params))
        progress["pages"] += 1
        for row in data:
            trade_id, stamp = _fill_stamp(row)
            seen.setdefault(trade_id, stamp)
        if len(data) < _PAGE_SIZE:
            return True
        bill_id = data[-1].get("billId")
        if not (isinstance(bill_id, str) and bill_id) or bill_id == cursor:
            return False
        cursor = bill_id
    return False


def _age_hist(now_ms: int, stamps: Sequence[int]) -> str:
    counts = dict.fromkeys(range(HIST_FIRST_AGE, HIST_LAST_AGE + 1), 0)
    for stamp in stamps:
        age = _age_days(now_ms, stamp)
        if age in counts:
            counts[age] += 1
    return ",".join(f"{age}:{count}" for age, count in counts.items())


async def walk_shape(
    view: ReadOnlyRecordingExchange, begin_ms: int | None, now_ms: int
) -> dict[str, Any]:
    """One shape's full walk over the repo's instrument types.

    Returns the shape's ``state``, ``answer``, ``failure_class``, ``rows``, ``pages``,
    ``oldest_age_days``, ``rows_before_floor`` and ``age_hist``, plus ``_stamps`` (``tradeId`` to
    ``ts`` in ms, for the ground-truth comparison, never printed).

    The ``answer`` is the venue's and ``state`` says whether the walk finished. A ``BadRequest``
    or ``ExchangeError`` raised before the shape served any row is the venue's answer to that
    ``begin``: state ``complete``, answer ``error``. The class is read from ``failure_token``
    (which never reads the message), so ccxt's authentication and permission refusals, which
    subclass ``ExchangeError``, read as a walk that did not finish. Any other exception, or one of
    those two after rows were served, is ``failed``; a spent budget is ``call_ceiling``; a walk
    that ended on a page cap or an unusable cursor is ``incomplete``."""
    seen: dict[str, int] = {}
    progress = {"pages": 0}
    state = "complete"
    failure_class = "none"
    errored = False
    try:
        natural = True
        for inst_type in _OKX_FILL_INST_TYPES:
            natural = await _walk_inst_type(view, inst_type, begin_ms, seen, progress) and natural
        if not natural:
            state = "incomplete"
    except Exception as exc:  # noqa: BLE001 - the state is the reading; the message is never read
        _, failure_class = failure_token(exc)
        if view.ceiling_reached:
            state = "call_ceiling"
        elif not seen and failure_class in _ANSWER_ERROR_CLASSES:
            errored = True
        else:
            state = "failed"
    stamps = list(seen.values())
    if errored:
        answer: str = "error"
    elif stamps:
        answer = "rows"
    else:
        answer = "empty" if state == "complete" else FIELD_ABSENT
    floor_ms = _okx_fills_begin_floor_ms(now_ms)
    return {
        "state": state,
        "answer": answer,
        "failure_class": failure_class,
        "rows": len(stamps),
        "pages": progress["pages"],
        "oldest_age_days": _age_days(now_ms, min(stamps)) if stamps else FIELD_ABSENT,
        "rows_before_floor": sum(1 for stamp in stamps if stamp < floor_ms),
        "age_hist": _age_hist(now_ms, stamps) if state in ("complete", "incomplete") else FIELD_ABSENT,
        "_stamps": seen,
    }


def shape_fields(prefix: str, walk: Mapping[str, Any]) -> dict[str, Any]:
    """The printable fields of one walk, named by the shape's prefix (``a``, ``b`` or ``c``)."""
    return {f"{prefix}_{name}": walk[name] for name in _SHAPE_FIELDS}


# ---------------------------------------------------------------------------
# Record builders.
# ---------------------------------------------------------------------------


def _key_record(label: str, run_date: str, **values: Any) -> dict[str, Any]:
    """A key record with every reading ``field-absent`` and ``measured`` false until given."""
    unknown = sorted(set(values) - set(KEY_RECORD_KEYS))
    if unknown:
        raise ValueError(f"_key_record: keys outside the whitelist {unknown}")
    defaults: dict[str, Any] = {key: FIELD_ABSENT for key in KEY_RECORD_KEYS}
    return {
        **defaults,
        "record": "key",
        "label": label,
        "venue": "okx",
        "run_date": run_date,
        "measured": False,
        "unmeasurable_reason": "none",
        **values,
    }


# ---------------------------------------------------------------------------
# The calendar rule, by this module's own arithmetic.
# ---------------------------------------------------------------------------


def _calendar_edge_ms(now_ms: int) -> int:
    """Now minus three CALENDAR months, the day clamped to the shorter month, in ms.

    This is the venue-edge candidate the calendar rule predicts. It is deliberately NOT the
    shipped floor function: that one adds a day, and the probe must check the venue against the
    rule itself, not against the repo's reading of it."""
    base = datetime.fromtimestamp(now_ms // 1000, tz=timezone.utc)
    year, month = (base.year, base.month - 3) if base.month > 3 else (base.year - 1, base.month + 9)
    day = min(base.day, calendar.monthrange(year, month)[1])
    shifted = base.replace(year=year, month=month, day=day)
    return int(shifted.timestamp()) * 1000 + now_ms % 1000


# ---------------------------------------------------------------------------
# The stored band: ground truth for "the venue serves this fill".
# ---------------------------------------------------------------------------

#: Rows per database page, and the page cap past which the stored reading is dropped (a capped
#: read would make every stored reading a lower bound).
_BAND_PAGE: int = 1000
_BAND_MAX_PAGES: int = 20

_EPOCH: Final[datetime] = datetime(1970, 1, 1, tzinfo=timezone.utc)


@dataclass(frozen=True)
class StoredBand:
    """The account's stored OKX fills in the band, ``exchange_fill_id`` to ``timestamp`` in ms.

    ``available`` is False when the read failed or was capped: every reading taken from it is
    then ``field-absent``, never a measured zero."""

    fills: dict[str, int] = field(default_factory=dict)
    available: bool = False


def _timestamp_ms(raw: Any) -> int:
    """A stored ``timestamp`` as integer milliseconds. Integer arithmetic only: a float
    ``timestamp() * 1000`` can land a millisecond off, which matters against an edge instant."""
    if not isinstance(raw, str):
        raise ValueError("stored fill has no readable timestamp")
    parsed = datetime.fromisoformat(raw)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    delta = parsed - _EPOCH
    return (delta.days * 86_400 + delta.seconds) * 1000 + delta.microseconds // 1000


def _iso_seconds(ms: int) -> str:
    return datetime.fromtimestamp(ms // 1000, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


async def _select_rows(build: Callable[[], Any]) -> list[dict[str, Any]]:
    """Run one read-only query off the event loop and return its rows."""
    from services.db import db_execute, rows

    return rows(await db_execute(lambda: build().execute()))


async def read_stored_band(supabase: Any, key_row: Mapping[str, Any], now_ms: int) -> StoredBand:
    """The account's stored OKX fills aged from ``A_BEGIN_DAYS`` up to ``BAND_MIN_AGE_DAYS``.

    Read through the read-only database view, select only. The account is the key's
    ``venue_account_id`` (only the key itself when that is blank): its OKX keys, their
    strategies, then their ``trades`` rows with ``is_fill`` true, ONE ``in_`` per query, paged
    with an explicit order. Deduplicated by ``exchange_fill_id`` (one fill can be stored once per
    strategy of the account). Any failure, a row without a readable id or time, or a read past
    the page cap makes the band unavailable rather than short."""
    low_ms = now_ms - A_BEGIN_DAYS * _DAY_MS
    high_ms = now_ms - BAND_MIN_AGE_DAYS * _DAY_MS
    try:
        account = key_row.get("venue_account_id")
        key_ids = [str(key_row["id"])]
        if isinstance(account, str) and account.strip():
            same_account = await _select_rows(
                lambda: supabase.table("api_keys")
                .select("id")
                .eq("exchange", "okx")
                .eq("venue_account_id", account)
            )
            key_ids = sorted({*key_ids, *(str(r["id"]) for r in same_account)})
        strategies = await _select_rows(
            lambda: supabase.table("strategies").select("id").in_("api_key_id", key_ids)
        )
        strategy_ids = sorted({str(r["id"]) for r in strategies})
        fills: dict[str, int] = {}
        if not strategy_ids:
            return StoredBand(fills, True)
        for page in range(_BAND_MAX_PAGES):
            start = page * _BAND_PAGE
            batch = await _select_rows(
                lambda: supabase.table("trades")
                .select("exchange_fill_id,timestamp")
                .in_("strategy_id", strategy_ids)
                .eq("exchange", "okx")
                .eq("is_fill", True)
                .gte("timestamp", _iso_seconds(low_ms))
                .lt("timestamp", _iso_seconds(high_ms + 999))
                .order("id")
                .range(start, start + _BAND_PAGE - 1)
            )
            for row in batch:
                fill_id = row.get("exchange_fill_id")
                if not (isinstance(fill_id, str) and fill_id):
                    raise ValueError("stored fill has no exchange_fill_id")
                stamp = _timestamp_ms(row.get("timestamp"))
                if low_ms <= stamp < high_ms:
                    fills.setdefault(fill_id, stamp)
            if len(batch) < _BAND_PAGE:
                return StoredBand(fills, True)
        return StoredBand({}, False)  # more pages than the cap: a lower bound, so no reading
    except Exception:  # noqa: BLE001 - an unreadable band leaves its readings absent, no message kept
        return StoredBand({}, False)


# ---------------------------------------------------------------------------
# The readings and the verdict.
# ---------------------------------------------------------------------------


def _oldest_ms(walk: Mapping[str, Any]) -> int | None:
    stamps: Mapping[str, int] = walk["_stamps"]
    return min(stamps.values()) if stamps else None


def compute_readings(
    walks: Mapping[str, Mapping[str, Any]], band: StoredBand, now_ms: int
) -> dict[str, Any]:
    """Every run-level reading but the verdict, from the three walks and the stored band.

    The edge rules are decided here at millisecond precision; only booleans and whole-day ages
    leave. A rule's edge ``R`` is consistent when A's oldest served fill is no older than ``R`` AND
    the youngest stored-but-unserved fill older than A's oldest is older than ``R``: the venue's
    real edge then sits between those two fills on the same side of ``R`` as they do."""
    floor_ms = _okx_fills_begin_floor_ms(now_ms)
    calendar_ms = _calendar_edge_ms(now_ms)
    ninety_ms = now_ms - 90 * _DAY_MS
    calendar_age = _age_days(now_ms, calendar_ms)
    stored = band.fills if band.available else None

    readings: dict[str, Any] = {
        "floor_age_days": _age_days(now_ms, floor_ms),
        "calendar_edge_age_days": calendar_age,
        "rules_distinguishable": calendar_age != 90,
        "stored_band_rows": len(stored) if stored is not None else FIELD_ABSENT,
    }
    for shape in SHAPES:
        walk = walks[shape]
        readings[f"stored_band_served_{shape}"] = (
            sum(1 for fill_id in stored if fill_id in walk["_stamps"])
            if stored is not None and walk["state"] == "complete"
            else FIELD_ABSENT
        )

    a_walk = walks["a"]
    a_oldest = _oldest_ms(a_walk)
    readings["edge_proven"] = FIELD_ABSENT
    readings["edge_after_days"] = FIELD_ABSENT
    readings["edge_before_days"] = FIELD_ABSENT
    readings["calendar_rule_consistent"] = FIELD_ABSENT
    readings["ninety_rule_consistent"] = FIELD_ABSENT
    if a_walk["state"] == "complete" and a_walk["answer"] == "rows" and a_oldest is not None:
        readings["edge_after_days"] = _age_days(now_ms, a_oldest)
        if stored is not None:
            unserved_older = [
                stamp
                for fill_id, stamp in stored.items()
                if stamp < a_oldest and fill_id not in a_walk["_stamps"]
            ]
            readings["edge_proven"] = bool(unserved_older)
            if unserved_older:
                youngest = max(unserved_older)
                readings["edge_before_days"] = _age_days(now_ms, youngest)
                readings["calendar_rule_consistent"] = (
                    a_oldest >= calendar_ms and youngest < calendar_ms
                )
                readings["ninety_rule_consistent"] = a_oldest >= ninety_ms and youngest < ninety_ms

    informative_ms = now_ms - INFORMATIVE_MIN_AGE_DAYS * _DAY_MS
    shape_olds = [oldest for oldest in (_oldest_ms(walks[s]) for s in SHAPES) if oldest is not None]
    readings["informative"] = any(oldest <= informative_ms for oldest in shape_olds) or (
        stored is not None and any(stamp <= informative_ms for stamp in stored.values())
    )

    c_oldest = _oldest_ms(walks["c"])
    reach_ms = now_ms - BAND_MIN_AGE_DAYS * _DAY_MS
    readings["c_short_window"] = (
        FIELD_ABSENT
        if c_oldest is None
        else c_oldest > now_ms - SHORT_WINDOW_DAYS * _DAY_MS
        and any(oldest <= reach_ms for oldest in shape_olds)
    )
    return readings


def _flag(value: Any) -> bool | None:
    """A reading as a bool, or None when it is absent or not a bool."""
    return value if isinstance(value, bool) else None


def floor_verdict(readings: Mapping[str, Any]) -> str:
    """The floor verdict from one key's readings: pure, total, never raises, first match wins.

    The table is in the module docstring. Any reading a row needs that is ``field-absent`` (or
    not the type the row expects) makes THAT row not match, so a missing reading falls toward
    ``undecided`` and never toward a pass. Rows 5 and 6 are tested after row 7 and so do not
    repeat the negation: a reading where both rules are consistent must never read as either
    single-rule token."""
    if not isinstance(readings, Mapping):
        return "undecided"
    states = (readings.get("a_state"), readings.get("b_state"), readings.get("c_state"))
    if any(state != "complete" for state in states) or _flag(readings.get("informative")) is not True:
        return "undecided"  # row 1
    a_answer = readings.get("a_answer")
    b_answer = readings.get("b_answer")
    if (
        a_answer == "error"
        and readings.get("a_failure_class") in _ANSWER_ERROR_CLASSES
        and b_answer == "rows"
    ):
        return "refuses_older_begin"  # row 2
    if a_answer == "empty" and b_answer == "rows":
        return "empties_older_begin"  # row 3
    if a_answer != "rows":
        return "undecided"
    proven = _flag(readings.get("edge_proven"))
    if proven is False:
        return "edge_unproven"  # row 4
    calendar_ok = _flag(readings.get("calendar_rule_consistent"))
    ninety_ok = _flag(readings.get("ninety_rule_consistent"))
    if proven is True and calendar_ok is not None and ninety_ok is not None:
        if calendar_ok and ninety_ok:
            return "edge_rules_indistinguishable"  # row 7, before 5 and 6
        if calendar_ok:
            return "edge_is_calendar_three_months"  # row 5
        if ninety_ok:
            return "edge_is_ninety_days"  # row 6
        return "edge_matches_neither"  # row 8
    return "undecided"  # row 9


async def measure_key(
    client: Any, supabase: Any, key_row: Mapping[str, Any], now_ms: int
) -> dict[str, Any]:
    """One key's readings: the three shapes (each in its own view and ceiling), the stored band,
    the run-level readings and the verdict. A shape that fails or runs out of budget keeps its
    state and leaves the verdict ``undecided``; the other shapes still run."""
    plans = (
        ("a", now_ms - A_BEGIN_DAYS * _DAY_MS, A_CEILING),
        ("b", _okx_fills_begin_floor_ms(now_ms), B_CEILING),
        ("c", None, C_CEILING),
    )
    walks: dict[str, dict[str, Any]] = {}
    for shape, begin_ms, ceiling in plans:
        walks[shape] = await walk_shape(_shape_view(client, ceiling), begin_ms, now_ms)
    band = await read_stored_band(supabase, key_row, now_ms)
    values: dict[str, Any] = {}
    for shape in SHAPES:
        values.update(shape_fields(shape, walks[shape]))
    values.update(compute_readings(walks, band, now_ms))
    values["verdict"] = floor_verdict(values)
    return values


# ---------------------------------------------------------------------------
# Run layer.
# ---------------------------------------------------------------------------


def _unmeasured_record(label: str, run_date: str, exc: BaseException | None = None) -> dict[str, Any]:
    """The record of a key that was not measured: a closed reason, every reading ``field-absent``.
    No exception means the key is not eligible."""
    if exc is None:
        return _key_record(label, run_date, unmeasurable_reason="key_not_eligible")
    reason, _failure_class = failure_token(exc)
    return _key_record(label, run_date, unmeasurable_reason=reason)


async def _read_one_key(
    key_row: Mapping[str, Any], kek: bytes, supabase: Any, now_ms: int
) -> dict[str, Any]:
    """Decrypt, build the client, measure and close the client in every case. Raises on any
    failure; ``failure_token`` names it. The key is decrypted inside this process only."""
    from services.encryption import decrypt_credentials
    from services.exchange import aclose_exchange
    from services.job_worker import _make_exchange_client

    client: Any = None
    try:
        api_key, api_secret, passphrase = decrypt_credentials(dict(key_row), kek)
        client = _make_exchange_client("okx", api_key, api_secret, passphrase)
        return await measure_key(client, supabase, key_row, now_ms)
    finally:
        if client is not None:
            await aclose_exchange(client)


def summarize(records: Sequence[Mapping[str, Any]], run_date: str) -> dict[str, Any]:
    """Counts and the common verdict, derived from the key records in code.

    ``keys_total`` counts every record printed, ``keys_eligible`` the keys the backfill derives
    (a key it does not derive is never counted against the run), ``keys_unmeasurable`` the
    eligible keys the probe could not measure. ``shapes_incomplete`` counts, over the measured
    keys, the shapes whose walk did not finish. The verdict is the measured keys' common verdict
    when they all agree and ``undecided`` otherwise, including when no key was measured."""
    measured = [r for r in records if r["measured"]]
    not_eligible = [r for r in records if r["unmeasurable_reason"] == "key_not_eligible"]
    verdicts = {r["verdict"] for r in measured}
    common = next(iter(verdicts)) if len(verdicts) == 1 else "undecided"
    return {
        "record": "summary",
        "run_date": run_date,
        "keys_total": len(records),
        "keys_eligible": len(records) - len(not_eligible),
        "keys_measured": len(measured),
        "keys_unmeasurable": len(records) - len(not_eligible) - len(measured),
        "shapes_incomplete": sum(
            1 for r in measured for shape in SHAPES if r[f"{shape}_state"] != "complete"
        ),
        "verdict": common if common in FLOOR_VERDICTS else "undecided",
    }


async def run() -> int:
    """Select the OKX keys, measure each key the backfill derives, and print one JSON line per
    key and a summary. Exit 0 only when at least one eligible key was measured, every eligible key
    was measured, every shape completed and the summary verdict is not ``undecided``."""
    from services.db import db_execute, get_supabase, rows
    from services.encryption import get_kek

    supabase = ReadOnlySupabase(get_supabase())

    def _load_keys() -> Any:
        return (
            supabase.table("api_keys")
            .select("*")
            .in_("exchange", ["okx"])
            .order("created_at")
            .execute()
        )

    key_rows = rows(await db_execute(_load_keys))
    if len(key_rows) > _MAX_KEYS:
        print("refused: more keys than the label can carry", file=sys.stderr)
        return EXIT_FAILED
    run_at = _utc_now()
    run_date = run_at.strftime("%Y-%m-%d")
    now_ms = int(run_at.timestamp()) * 1000 + run_at.microsecond // 1000
    kek: bytes | None = None
    records: list[dict[str, Any]] = []
    for index, key_row in enumerate(key_rows, start=1):
        label = f"k{index}"
        if not eligible_key_predicate(key_row):
            record = _unmeasured_record(label, run_date)
        else:
            if kek is None:
                kek = get_kek()
            try:
                values = await _read_one_key(key_row, kek, supabase, now_ms)
                record = _key_record(label, run_date, measured=True, **values)
            except Exception as exc:  # noqa: BLE001 - mapped to a closed token; the message is never read
                print(f"{label} failed: {type(exc).__name__}", file=sys.stderr)
                record = _unmeasured_record(label, run_date, exc)
        records.append(record)
        print(emit_record(record), flush=True)
    summary = summarize(records, run_date)
    print(emit_record(summary), flush=True)
    if summary["keys_measured"] == 0:
        # An empty key list, or only keys the backfill does not derive, measured nothing: that is
        # no evidence, not a pass.
        print("refused: no eligible key was measured", file=sys.stderr)
        return EXIT_FAILED
    return (
        EXIT_OK
        if summary["keys_unmeasurable"] == 0
        and summary["shapes_incomplete"] == 0
        and summary["verdict"] != "undecided"
        else EXIT_FAILED
    )


def deploy_fingerprint() -> str:
    """One line naming the shape of the deployed probe: the two exit codes and the sizes of the
    key record, the summary record, the verdict vocabulary and the shape-state vocabulary. The
    orchestrator prints it on the worker and compares it with the line computed at the reviewed
    commit, so the worker is shown to run the reviewed code."""
    return " ".join(
        [
            "okxbegin",
            str(EXIT_OK),
            str(EXIT_FAILED),
            str(len(KEY_RECORD_KEYS)),
            str(len(SUMMARY_RECORD_KEYS)),
            str(len(FLOOR_VERDICTS)),
            str(len(SHAPE_STATES)),
        ]
    )


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="OKXARCHIVE read-only OKX begin probe (takes no arguments)"
    )
    parser.parse_args(argv)
    logging.disable(logging.CRITICAL)
    try:
        return asyncio.run(run())
    except Exception as exc:  # noqa: BLE001 - the TYPE only; a message can carry an id
        print(f"failed: {type(exc).__name__}", file=sys.stderr)
        return EXIT_FAILED


if __name__ == "__main__":
    sys.exit(main())
