"""One ops alert per compute job that fails for good (Phase 306, D-01 to D-08).

``main_worker.dispatch_tick`` calls ``page_final_job_failure`` after the failed mark
landed. The alert is grouped by job kind and error class. The error text itself never
leaves the process: it can be raw venue text.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
from collections.abc import Mapping
from typing import Any, Final

from services import ops_alert, ops_alert_open
from services.db import db_execute, get_supabase, one
from services.job_worker import DispatchResult, _hop2_failure_is_final

logger = logging.getLogger("quantalyze.analytics.job_failure_alert")


#: Fixed text of ours that carries no ``<kind>: `` prefix, and its name. The tests pin
#: each prefix against the constant or the classifier that writes it.
_FIXED: Final = (
    ("Handler exceeded timeout", "handler_timeout"),
    ("MT5 terminal unreachable", "mt5_terminal_unreachable"),
    ("Couldn't sign in to MT5", "mt5_sign_in_refused"),
    ("Credentials could not be decrypted", "credentials_not_decryptable"),
    ("Exchange geo-blocked", "venue_geo_blocked"),
)

#: ``OPS_ALERT_CAUSE_RE`` allows this many characters for ``<kind>:<class>``.
_CAUSE_MAX: Final = 64

#: A whole word: only a space, comma, full stop, semicolon or the end may follow it, so
#: the letters of an id never count.
_WORD_RE = re.compile(r"(mt5|[a-z_]+)(?:[\s,.;]+|$)", re.IGNORECASE)
#: What differs between two reports of one fault: a uuid, a url's query (ccxt puts the
#: signed url in its timeout text), any long hex id and the example symbol of a Binance
#: fills failure.
_VARIABLE_RE = re.compile(
    r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\?\S+|[0-9a-f]{16,}"
    r"|\(e\.g\. [^)]*\)",
    re.IGNORECASE,
)


def _leading_words(text: str) -> list[str]:
    words: list[str] = []
    at = 0
    while match := _WORD_RE.match(text, at):
        words.append(match.group(1).lower())
        at = match.end()
    return words


def error_class(kind: str, message: str | None) -> str:
    """A stable name for what failed, safe to leave the process (D-03).

    Text our own code wrote gives its leading words. Anything else can be raw venue
    text, so only a hash of it leaves.
    """
    text = message or ""
    for prefix, name in _FIXED:
        if text.startswith(prefix):
            return name
    for own in (f"{kind}: ", f"run_{kind}_job: "):
        if text.startswith(own):
            words = _leading_words(text[len(own) :])
            while words and len(f"{kind}:{'_'.join(words)}") > _CAUSE_MAX:
                words.pop()
            if words:
                return "_".join(words)
    stable = re.sub(r"\d", "", _VARIABLE_RE.sub("", text))
    # Only the start: `classify_exception` cuts the text, so its end moves with the url.
    digest = hashlib.md5(stable[:200].encode(), usedforsecurity=False).hexdigest()
    return f"other_{digest[:8]}"


#: The job kinds that log in to the MT5 terminal, so an outage of it can fail them (D-06).
_MT5_LOGIN_KINDS: Final = frozenset(
    {
        "poll_positions",
        "poll_allocator_positions",
        "derive_broker_dailies",
        "sync_trades",
        "stitch_composite",
        "process_key_long",
    }
)
_VENUE_READ_TIMEOUT_S: Final = 5.0


async def _read_by_id(table: str, columns: str, row_id: object) -> dict[str, Any]:
    def _read() -> dict[str, Any] | None:
        return one(
            get_supabase()
            .table(table)
            .select(columns)
            .eq("id", row_id)
            .maybe_single()
            .execute()
        )

    return await db_execute(_read) or {}


async def _job_venue(job: Mapping[str, Any]) -> object:
    key_id = job.get("api_key_id")
    if not key_id:
        strategy = await _read_by_id("strategies", "api_key_id", job.get("strategy_id"))
        key_id = strategy.get("api_key_id")
    if not key_id:
        return None
    return (await _read_by_id("api_keys", "exchange", key_id)).get("exchange")


async def _covered_by_mt5_outage_page(
    job: Mapping[str, Any], result: DispatchResult
) -> bool:
    """Whether an open MT5 outage page already reports this failure (D-06).

    Anything that cannot be read answers False: silence is never the fallback.
    """
    if result.error_kind != "transient" or job.get("kind") not in _MT5_LOGIN_KINDS:
        return False
    try:
        if await ops_alert_open.read_open_page("mt5_jobs_terminal") is None:
            return False
        venue = await asyncio.wait_for(_job_venue(job), timeout=_VENUE_READ_TIMEOUT_S)
        return venue == "mt5"
    except Exception as exc:  # noqa: BLE001
        logger.warning(
            "job failure alert: could not tell whether the MT5 outage page covers job "
            "%s (exc_class=%s), so it is sent",
            job.get("id"),
            type(exc).__name__,
        )
        return False


def _is_users_refused_key(
    job: Mapping[str, Any], kind: str, result: DispatchResult
) -> bool:
    """The user's own key was refused at onboarding, and they were told (D-07). A resync
    uses a stored key that worked before, so its refusal is sent."""
    return (
        kind == "process_key_long"
        and (job.get("metadata") or {}).get("flow_type") == "onboard"
        and result.error_kind == "permanent"
        and (result.error_message or "").startswith("validate failed: ")
    )


async def page_final_job_failure(job: Mapping[str, Any], result: DispatchResult) -> None:
    """Send one alert when the queue finalized this failure. Never raises.

    The delivery is not awaited, so Sentry cannot hold the worker loop (D-08).
    """
    try:
        if not _hop2_failure_is_final(dict(job), result):
            return
        kind = str(job.get("kind"))
        if _is_users_refused_key(job, kind, result):
            return
        cause = f"{kind}:{error_class(kind, result.error_message)}"
        if await _covered_by_mt5_outage_page(job, result):
            logger.warning(
                "job failure alert: %s (job %s) not sent, the MT5 outage page is open",
                cause,
                job.get("id"),
            )
            return
        await ops_alert.page(
            "compute_job",
            cause,
            detail=(
                f"error_kind={result.error_kind or 'unknown'} "
                f"attempts={job.get('attempts')}/{job.get('max_attempts')}"
            ),
            extra_tags={"compute_job_id": str(job.get("id"))},
            every_event=True,
        )
    except Exception as exc:  # noqa: BLE001 - an alert must never end the worker loop
        try:
            logger.error(
                "job failure alert: not sent (exc_class=%s)", type(exc).__name__
            )
        except BaseException:  # noqa: BLE001 - no await inside
            logger.error("job failure alert: not sent, and the failure has no name")
