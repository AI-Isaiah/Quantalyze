"""Phase 259 OKXARCHIVEFILLS: the trigger that chains the archive-fills read from ``sync_trades``.

WHY THIS EXISTS. OKX's ``fills-history`` endpoint reaches back about three months, so a strategy
whose track record starts earlier has no stored fills for its oldest quarters. Those fills are
recoverable only from OKX's bills archive (the ``okx_archive_rebuild`` job, mode ``fills_apply``).
Left to an operator that read is never run for a FUTURE strategy, so ``sync_trades`` chains it
itself, the way it already chains ``derive_broker_dailies`` (CONTEXT, "Trigger and scope").

THE PREDICATE, in prose. ``chain_okx_archive_fills`` enqueues one ``fills_apply`` job on the
account's lowest-id WORKING OKX key (connected, not last synced ``error``, ``sign_in_failed`` or
``revoked``, and with no ``job_key_refused`` archive job in the 14-day window below; the syncing key
only when no account key is usable, so the choice depends on the account's rows alone) when ALL of these hold, and returns one named
verdict otherwise. Naming one key per account means concurrent syncs of sibling keys send the same
(api_key, kind), so the ``compute_jobs_one_inflight_per_kind_api_key`` unique index keeps one job:

* the key is an OKX key that carries a ``venue_account_id`` (the job refuses a key with no account
  at its own account check, so there is nothing to chain);
* the strategy's earliest ``csv_daily_returns`` date (the ANCHOR) is below the write bound, which
  is one day above ``_okx_fills_begin_floor_ms(now)``: an anchor inside ``fills-history``'s reach
  has nothing the archive could add;
* the strategy's earliest stored OKX fill is absent, or more than two days after the anchor
  (``REACH_SLACK_MS``): a stored fill within two days of the anchor means the reach already
  covers the track record, UNLESS a walk step (below) is due, which goes ahead regardless: the walk
  is account-wide and a fill an operator's read stored near the anchor must not end it. An empty
  but clean read counts as answered by the cooldown below;
* the SPEND GUARD (Phase 272 VROB-01) holds nothing back: no archive job of ANY mode on any OKX key
  of the account is in flight, and none was last written (``updated_at``) on the current UTC day. An
  archive job lives at most 24 h, so a 14-day window sees every one. This keeps one account's chained
  spend at one job's worth of the shared apply budget per UTC day, and it stands down on a day an
  OKXHISTORY rebuild or a ``fills_calibrate`` touched the account. A missing or unparseable
  ``updated_at`` holds (fail closed);
* no ``fills_apply`` job was created in the last 14 days on ANY OKX key of the same
  ``venue_account_id`` that is in flight, done, or failed with a PERMANENT named stop (``last_error``
  starts ``okx_archive_rebuild: `` and its class is not ``invalid_input``, ``job_key_refused`` (OKX
  refused the job KEY at its account check: one dead key never starts the account's cooldown, the
  choice above passes over it instead) or a transient class).
  The read itself is scoped per OKX account and one job serves every strategy of the account, so
  the cooldown is account-scoped, not key-scoped. A ``fills_calibrate`` job
  never counts toward the cooldown (the mode filter is in the QUERY), so a dry run cannot suppress
  the backfill; its own activity holds the chain only for the rest of its UTC day (the spend guard).
  A failure with no named stop, a ``last_error`` from anywhere else, ``invalid_input`` (what an old
  worker, mid-deploy, ends an unknown mode with), or a transient class that ran its retries out
  (``claim_budget_exceeded``, ``live_fetch_failed``, ``fills_write_failed``,
  ``fills_count_not_persisted``) does not count, so the next sync re-chains and the idempotent
  upsert completes a partial write. An exhausted ``link_expired`` (a ``failed_final`` whose class is
  ``link_expired``) DOES count (Phase 272 VROB-02): the job already re-applied and re-read within
  its own retries, so the next sync must not re-chain a read that would spend archive applies
  again. The job itself still retries a dead link.
  THE WALK STEP (Phase 272 VROB-01) is the one exception to the cooldown: when EVERY counting job is
  ``done`` and the newest ``done`` derived-mode read (no ``quarters`` override; ``walk_cursor``)
  stored a result with ``info.outcome`` ``applied`` and a non-empty ``info.over_cap_quarters``, the
  next UTC day's chain enqueues the next read, which reads exactly those quarters. So a history of
  more than four archive quarters completes without an operator, one step per account per UTC day.
  No cursor (a fresh read, a malformed or non-applied result, a finished walk) holds the 14-day
  cooldown. An operator's override read (``quarters``) or narrowed read (``fill_strategy_ids``)
  neither ends nor redirects the walk.

THE SHAPE. This is a best-effort cross-target re-entry on the api_key, NOT a parented follow-on:
``JOB_CHAIN_FOLLOW_ON``, ``TIMEOUT_PER_KIND`` and the reaper ceiling are unchanged. The enqueue
carries ``{"mode": "fills_apply"}`` and nothing else: no strategy list and no quarter list,
because the per-api_key in-flight dedupe drops new metadata and the job derives both in-claim.
The caller (the seam at the tail of ``run_sync_trades_job``) never lets this change the sync's
outcome: it runs after the follow-on enqueue, on the DONE path only, in its own try/except.

Residual, recorded: the dedupe above covers chained enqueues only. An operator-enqueued manual or
OKXHISTORY job on another key is not deduped by it (the runbook's one-job-at-a-time rule owns that),
and a chained job that finishes between another chain's guard read and its enqueue spent no apply in
that window, because every apply is followed by a wait during which the job stays pending.

Every malformed answer is fail-closed: no enqueue. An enqueue inside the 00:00 to 01:45 UTC
daily-chain window is deferred to 01:50 UTC the same day (``p_run_at``), so the archive job never
shares the window the OKXHISTORY runbook reserves for the daily chain.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import Mapping, Sequence
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Final

from services import exchange as _exchange
from services.allocator_equity_derive import NOT_WORKING_SYNC_STATUSES
from services.db import db_execute, db_read_with_retry, paginated_select, rows
from services.exchange import _okx_fills_begin_floor_ms

logger = logging.getLogger(__name__)

CHAIN_KIND: Final = "okx_archive_rebuild"
FILLS_APPLY_MODE: Final = "fills_apply"
COOLDOWN_DAYS: Final = 14
#: The "more than 2 days" of the Addendum: an earliest stored fill this close to the anchor means
#: the endpoint's reach already covers the track record.
REACH_SLACK_MS: Final = 2 * 86_400_000
#: One day above the floor: the job's own write bound. This is the ONE definition; the job module
#: imports it from here and a test binds the two.
WRITE_BOUND_MARGIN_MS: Final = 86_400_000
CHAIN_TIMEOUT_S: float = 30.0
DAILY_CHAIN_WINDOW_END_UTC: Final = time(1, 45)
DEFERRED_RUN_AT_UTC: Final = time(1, 50)

_IN_FLIGHT_STATUSES: Final = ("pending", "running", "done_pending_children", "failed_retry")
#: ``last_error`` of a job the rebuild named: ``okx_archive_rebuild: <stop_class> ...``.
_NAMED_ERROR_PREFIX: Final = "okx_archive_rebuild: "
#: Stop classes that do NOT answer the read: ``invalid_input`` (what an old worker, mid-deploy, ends
#: an unknown mode with) and the transient classes a retry resumes, which only reach ``failed_final``
#: when the retries ran out, EXCEPT a dead link that ran its retries out, which is OKX's answer and
#: therefore counts (Phase 272 VROB-02). ``job_key_refused`` (OKX refused the job KEY at its account
#: check) answers nothing about the account either: it must not start the account-wide cooldown for
#: the healthy sibling keys, and ``_chain`` leaves that key out of the canonical choice instead. This
#: module cannot import the job modules (the fills job imports this one), so
#: ``test_cooldown_unanswered_classes_bind_the_job_sets`` binds the transient part to
#: ``TRANSIENT_STOP_CLASSES | FILLS_TRANSIENT_STOP_CLASSES`` and the rest to the fills job's classes.
_UNANSWERED_STOP_CLASSES: Final = frozenset(
    {
        "invalid_input",
        "job_key_refused",
        "live_fetch_failed",
        "claim_budget_exceeded",
        "fills_write_failed",
        "fills_count_not_persisted",
    }
)
_DAY_MS: Final = 86_400_000
_EPOCH_ORDINAL: Final = date(1970, 1, 1).toordinal()
_DATE_RE: Final = re.compile(r"^\d{4}-\d{2}-\d{2}$")

CHAIN_VERDICTS: Final = frozenset(
    {
        "not_okx",
        "no_account",
        "no_anchor",
        "unreadable",
        "anchor_in_reach",
        "fills_reach_anchor",
        "cooldown",
        "enqueued",
    }
)


def _anchor_ms(raw: Any) -> int | None:
    """The UTC start of a ``YYYY-MM-DD`` day in epoch ms (integer arithmetic), else None."""
    if not isinstance(raw, str) or _DATE_RE.match(raw) is None:
        return None
    try:
        day = date.fromisoformat(raw)
    except ValueError:
        return None
    return (day.toordinal() - _EPOCH_ORDINAL) * _DAY_MS


def _instant_ms(raw: Any) -> int | None:
    """An ISO instant in epoch ms (a naive value is read as UTC), else None."""
    if not isinstance(raw, str):
        return None
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return int(parsed.timestamp() * 1000)


def _named_stop_class(row: Mapping[str, Any]) -> str | None:
    """The stop class a ``failed_final`` row names in ``last_error`` (``okx_archive_rebuild: <class>
    ...``), or None for any other row or a ``last_error`` that is not the rebuild's."""
    last_error = row.get("last_error")
    if (
        row.get("status") != "failed_final"
        or not isinstance(last_error, str)
        or not last_error.startswith(_NAMED_ERROR_PREFIX)
    ):
        return None
    stop_class = last_error[len(_NAMED_ERROR_PREFIX):].split(None, 1)
    return stop_class[0] if stop_class else None


def _counts_toward_cooldown(row: Mapping[str, Any]) -> bool:
    status = row.get("status")
    if status in _IN_FLIGHT_STATUSES or status == "done":
        return True
    stop_class = _named_stop_class(row)
    return stop_class is not None and stop_class not in _UNANSWERED_STOP_CLASSES


_QUARTER_TAG_RE: Final = re.compile(r"^(\d{4})-(Q[1-4])$")


def _cooldown_cutoff(now_ms: int) -> str:
    return (
        datetime.fromtimestamp(now_ms / 1000, tz=timezone.utc) - timedelta(days=COOLDOWN_DAYS)
    ).isoformat()


async def recent_fills_apply_rows(
    supabase: Any, key_ids: Sequence[str], now_ms: int
) -> list[dict[str, Any]]:
    """The ``fills_apply`` jobs of the account created inside the cooldown window (kind
    ``CHAIN_KIND``, any of ``key_ids``, ``metadata->>mode`` equal to ``FILLS_APPLY_MODE``), with the
    columns the cooldown, the walk and the canonical-key choice read. The mode filter is in the QUERY, so a ``fills_calibrate``
    never reaches either. The chain and the job's ``_prepare`` both read through this one query, so
    the cooldown and the walk cursor are answered from the same rows."""
    cutoff = _cooldown_cutoff(now_ms)

    # 277 (DEBT-04): paged, so a read cut at PostgREST's 1000-row response can never drop the job
    # that counts toward the cooldown or carries the walk cursor. `id` is the uuid primary key.
    def _read() -> list[dict[str, Any]]:
        return paginated_select(
            supabase.table("compute_jobs")
            .select("status,last_error,created_at,metadata,api_key_id")
            .eq("kind", CHAIN_KIND)
            .in_("api_key_id", sorted(key_ids))
            .eq("metadata->>mode", FILLS_APPLY_MODE)
            .gt("created_at", cutoff),
            order_by=(("id", False),),
            truncation_hint="okx archive fills chain recent compute_jobs",
        )

    return await db_read_with_retry(_read)


def parse_quarter_tags(raw: Any) -> tuple[tuple[int, str], ...] | None:
    """A list of ``YYYY-Qn`` tags (``okx_archive_job._quarter_tag``'s form) as ``(year, "Qn")`` pairs,
    or None when ``raw`` is not a list of such tags. An empty list is an empty tuple."""
    if not isinstance(raw, list):
        return None
    parsed: list[tuple[int, str]] = []
    for tag in raw:
        match = _QUARTER_TAG_RE.match(tag) if isinstance(tag, str) else None
        if match is None:
            return None
        parsed.append((int(match.group(1)), match.group(2)))
    return tuple(parsed)


class WalkCursorUnreadable(Exception):
    """A finished derived read whose stored result (or ``created_at``) the walk cannot read. This is
    NOT "no cursor": a walk may be pending behind it, so the chain holds and the job stops by name
    rather than reading the newest four quarters afresh (spending applies) over an unread cursor."""


def walk_remaining(row: Mapping[str, Any]) -> tuple[tuple[int, str], ...] | None:
    """The quarters a finished read left for the walk, parsed from its stored result, or None.

    None unless the row is ``done`` and a derived-mode ``fills_apply`` (``metadata.quarters`` and
    ``metadata.fill_strategy_ids`` absent or null: an operator's override or narrowed read is not a
    walk step), and its ``member_progress.info`` ``outcome`` is ``applied`` with ``over_cap_quarters``
    a non-empty list of ``YYYY-Qn`` tags. A calibrate's ``read_complete``, an empty read's
    ``nothing_to_read`` and an empty ``over_cap_quarters`` are answers (no cursor). A stored block that
    is none of those shapes (``member_progress`` or ``info`` not a mapping, ``over_cap_quarters`` not a
    list, a tag not ``YYYY-Qn``) raises ``WalkCursorUnreadable``: unreadable is not absent."""
    if row.get("status") != "done":
        return None
    metadata = row.get("metadata")
    if not isinstance(metadata, Mapping):
        return None
    if (
        metadata.get("mode") != FILLS_APPLY_MODE
        or metadata.get("quarters") is not None
        or metadata.get("fill_strategy_ids") is not None
    ):
        return None
    progress = metadata.get("member_progress")
    if not isinstance(progress, Mapping):
        raise WalkCursorUnreadable
    info = progress.get("info")
    if not isinstance(info, Mapping):
        raise WalkCursorUnreadable
    if info.get("outcome") != "applied":
        return None
    parsed = parse_quarter_tags(info.get("over_cap_quarters"))
    if parsed is None:
        raise WalkCursorUnreadable
    return parsed or None


def walk_cursor(rows_: Sequence[Mapping[str, Any]]) -> tuple[tuple[int, str], ...] | None:
    """The quarters the next walk step reads: ``walk_remaining`` of the NEWEST ``done`` derived-mode
    ``fills_apply`` row by ``created_at``, or None (no cursor: a fresh read, or nothing left).

    Override rows (``metadata.quarters`` set) and narrowed rows (``metadata.fill_strategy_ids`` set:
    their ``over_cap_quarters`` come from the narrowed targets' anchors alone) are skipped, so an
    operator's manual read between two steps neither ends nor redirects the walk. A candidate whose
    ``created_at`` cannot be parsed, or whose stored result is unreadable, raises
    ``WalkCursorUnreadable`` (fail closed). This is the ONE selector: the chain and the job both call it over the
    rows ``recent_fills_apply_rows`` returns, so the two can never disagree about the cursor."""
    candidates: list[tuple[int, Mapping[str, Any]]] = []
    for row in rows_:
        metadata = row.get("metadata")
        if (
            row.get("status") != "done"
            or not isinstance(metadata, Mapping)
            or metadata.get("mode") != FILLS_APPLY_MODE
            or metadata.get("quarters") is not None
            or metadata.get("fill_strategy_ids") is not None
        ):
            continue
        created = _instant_ms(row.get("created_at"))
        if created is None:
            raise WalkCursorUnreadable
        candidates.append((created, row))
    if not candidates:
        return None
    return walk_remaining(max(candidates, key=lambda c: c[0])[1])


def _walk_step_due(
    counting: Sequence[Mapping[str, Any]], recent: Sequence[Mapping[str, Any]], strategy_id: str
) -> bool:
    """True when a walk step is pending: there is a counting job, every one is ``done`` and the newest
    derived read left a cursor. An unreadable cursor is not due (the chain holds, fail closed) and is
    logged, so a hold on it cannot pass for a healthy ``walk_not_due`` cooldown; the line carries the
    strategy id and a closed reason token, never row content."""
    if not counting or any(r.get("status") != "done" for r in counting):
        return False
    try:
        return walk_cursor(recent) is not None
    except WalkCursorUnreadable:
        logger.warning(
            "okx archive fills chain: strategy %s holds (walk_cursor_unreadable)", strategy_id
        )
        return False


def _spend_guard_holds(rows_: Sequence[Mapping[str, Any]], now_ms: int) -> bool:
    """True when any archive job of the account is in flight or was last written on the current UTC
    day. ``updated_at`` (not ``created_at``) is the clock: the ``compute_jobs_set_updated_at_trigger``
    stamps every write, so a step created the day after the previous step's last write cannot share
    its UTC day of apply POSTs. A missing or unparseable ``updated_at`` holds (fail closed)."""
    day_start_ms = (now_ms // _DAY_MS) * _DAY_MS
    for row in rows_:
        if row.get("status") in _IN_FLIGHT_STATUSES:
            return True
        updated = _instant_ms(row.get("updated_at"))
        if updated is None or updated >= day_start_ms:
            return True
    return False


def _key_reads_connected(row: Mapping[str, Any]) -> bool:
    """Connected = active, not disconnected, not revoked; an ``is_active`` that is anything but
    ``True`` (NULL included) reads as not connected. A copy of ``okx_archive_job._key_is_connected``
    (this module cannot import the job modules);
    ``test_the_chain_connected_rule_binds_the_job_rule`` binds the two."""
    return (
        row.get("is_active") is True
        and row.get("disconnected_at") is None
        and row.get("sync_status") != "revoked"
    )


async def _chain(supabase: Any, key_row: Mapping[str, Any], strategy_id: str) -> str:
    if key_row.get("exchange") != "okx":
        return "not_okx"
    key_id = key_row.get("id")
    account = key_row.get("venue_account_id")
    if (
        not isinstance(key_id, str)
        or not key_id.strip()
        or not isinstance(account, str)
        or not account.strip()
    ):
        return "no_account"

    def _read_anchor() -> list[dict[str, Any]]:
        return rows(
            supabase.table("csv_daily_returns")
            .select("date")
            .eq("strategy_id", strategy_id)
            .order("date")
            .limit(1)
            .execute()
        )

    anchor_rows = await db_read_with_retry(_read_anchor)
    if not anchor_rows:
        return "no_anchor"
    anchor_ms = _anchor_ms(anchor_rows[0].get("date"))
    if anchor_ms is None:
        return "unreadable"

    now_ms = _exchange._now_ms()
    write_bound_ms = _okx_fills_begin_floor_ms(now_ms) + WRITE_BOUND_MARGIN_MS
    if anchor_ms >= write_bound_ms:
        return "anchor_in_reach"

    def _read_earliest_fill() -> list[dict[str, Any]]:
        return rows(
            supabase.table("trades")
            .select("timestamp")
            .eq("strategy_id", strategy_id)
            .eq("is_fill", True)
            .eq("exchange", "okx")
            .order("timestamp")
            .limit(1)
            .execute()
        )

    fill_rows = await db_read_with_retry(_read_earliest_fill)
    fills_reach_anchor = False
    if fill_rows:
        fill_ms = _instant_ms(fill_rows[0].get("timestamp"))
        if fill_ms is None:
            return "unreadable"
        fills_reach_anchor = fill_ms <= anchor_ms + REACH_SLACK_MS

    def _read_account_keys() -> list[dict[str, Any]]:
        return rows(
            supabase.table("api_keys")
            .select("id,is_active,disconnected_at,sync_status")
            .eq("exchange", "okx")
            .eq("venue_account_id", account)
            .execute()
        )

    key_ids = {key_id}
    working_ids: set[str] = set()
    for krow in await db_read_with_retry(_read_account_keys):
        kid = krow.get("id")
        if isinstance(kid, str) and kid.strip():
            key_ids.add(kid)
            if (
                _key_reads_connected(krow)
                and krow.get("sync_status") not in NOT_WORKING_SYNC_STATUSES
            ):
                working_ids.add(kid)

    # 277 (DEBT-04): paged, so a read cut at PostgREST's 1000-row response can never drop the one
    # job that holds the guard. `id` is the uuid primary key, so the order is total.
    def _read_spend_guard_rows() -> list[dict[str, Any]]:
        return paginated_select(
            supabase.table("compute_jobs")
            .select("status,updated_at")
            .eq("kind", CHAIN_KIND)
            .in_("api_key_id", sorted(key_ids))
            .gt("created_at", _cooldown_cutoff(now_ms)),
            order_by=(("id", False),),
            truncation_hint="okx archive fills chain spend guard compute_jobs",
        )

    recent = await recent_fills_apply_rows(supabase, sorted(key_ids), now_ms)
    # The job is account-scoped, so which working key carries it does not change what it reads.
    # Naming the account's lowest-id WORKING key (connected; a last sync that is not ``error``,
    # ``sign_in_failed`` or ``revoked``, the repo's NOT_WORKING_SYNC_STATUSES; and no ``job_key_refused``
    # archive job in the window just read; the syncing key only when no key of the account is usable,
    # never added to the working set) makes concurrent syncs of sibling keys send the SAME (api_key,
    # kind), which the compute_jobs_one_inflight_per_kind_api_key unique index collapses into one job,
    # atomically in the database. The choice depends on the account's rows alone. A lower-id sibling
    # OKX is refusing must not carry the job: it would fail before any apply and stall the account's
    # backfill. ``sync_status`` shows a refusal only for a key the allocator poll also reads, so a key
    # that only strategies sync is caught by the job's own ``job_key_refused`` row instead.
    refused_ids = {r.get("api_key_id") for r in recent if _named_stop_class(r) == "job_key_refused"}
    usable_ids = working_ids - refused_ids
    enqueue_key_id = min(usable_ids) if usable_ids else key_id
    counting =[r for r in recent if _counts_toward_cooldown(r)]
    step_due = _walk_step_due(counting, recent, strategy_id)
    # Fills that already reach the anchor answer THIS strategy, but the walk is account-wide: a due
    # walk step still goes ahead, so an operator's read that stored a fill near the anchor cannot end
    # a walk that has older quarters left (the earliest-fill heuristic never outranks the cursor).
    if fills_reach_anchor and not step_due:
        return "fills_reach_anchor"

    # Spend guard (VROB-01): at most one chained archive read per account per UTC day, none while any
    # archive job of the account (any mode) is in flight or was written today.
    if _spend_guard_holds(await db_read_with_retry(_read_spend_guard_rows), now_ms):
        logger.info("okx archive fills chain: strategy %s holds (spend_guard)", strategy_id)
        return "cooldown"

    # No counting row: a fresh read. Otherwise enqueue only a WALK STEP: every counting row is a
    # finished (done) read and the newest derived-mode one left quarters to read.
    if counting and not step_due:
        logger.info("okx archive fills chain: strategy %s holds (walk_not_due)", strategy_id)
        return "cooldown"

    payload: dict[str, Any] = {
        "p_strategy_id": None,
        "p_api_key_id": enqueue_key_id,
        "p_kind": CHAIN_KIND,
        "p_metadata": {"mode": FILLS_APPLY_MODE},
    }
    now_utc = datetime.fromtimestamp(now_ms / 1000, tz=timezone.utc)
    if now_utc.time() < DAILY_CHAIN_WINDOW_END_UTC:
        payload["p_run_at"] = datetime.combine(
            now_utc.date(), DEFERRED_RUN_AT_UTC, tzinfo=timezone.utc
        ).isoformat()

    def _enqueue() -> None:
        supabase.rpc("enqueue_compute_job", payload).execute()

    await db_execute(_enqueue)
    return "enqueued"


async def chain_okx_archive_fills(
    supabase: Any, key_row: Mapping[str, Any], strategy_id: str
) -> str:
    """Chain one ``okx_archive_rebuild`` job (mode ``fills_apply``) on the syncing OKX key when the
    predicate in the module docstring holds. Returns one verdict from ``CHAIN_VERDICTS``.

    The whole body runs inside ``asyncio.timeout(CHAIN_TIMEOUT_S)``. A raised read, a raised
    enqueue or a timeout propagates to the caller, which logs it and keeps the sync's outcome."""
    async with asyncio.timeout(CHAIN_TIMEOUT_S):
        verdict = await _chain(supabase, key_row, strategy_id)
    logger.info("okx archive fills chain: strategy %s verdict %s", strategy_id, verdict)
    return verdict
