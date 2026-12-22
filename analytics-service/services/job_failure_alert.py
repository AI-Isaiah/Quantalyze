"""One ops alert per compute job that fails for good (Phase 306, D-01 to D-08).

``main_worker.dispatch_tick`` calls ``page_final_job_failure`` after the failed mark
landed. The alert is grouped by job kind and error class. The error text itself never
leaves the process: it can be raw venue text.
"""

from __future__ import annotations

import hashlib
import logging
import re
from collections.abc import Mapping
from typing import Any, Final

from services import ops_alert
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
_UUID_RE = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", re.IGNORECASE)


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
    stable = re.sub(r"\d", "", _UUID_RE.sub("", text))
    digest = hashlib.md5(stable.encode(), usedforsecurity=False).hexdigest()
    return f"other_{digest[:8]}"


async def page_final_job_failure(job: Mapping[str, Any], result: DispatchResult) -> None:
    """Send one alert when the queue finalized this failure. Never raises.

    The delivery is not awaited, so Sentry cannot hold the worker loop (D-08).
    """
    try:
        if not _hop2_failure_is_final(dict(job), result):
            return
        kind = str(job.get("kind"))
        await ops_alert.page(
            "compute_job",
            f"{kind}:{error_class(kind, result.error_message)}",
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
