"""One ops alert per compute job that fails for good (Phase 306, D-01 to D-08).

``main_worker.dispatch_tick`` calls ``page_final_job_failure`` after the failed mark
landed. The alert is grouped by job kind and error class. The error text itself never
leaves the process: it can be raw venue text.
"""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Mapping
from typing import Any

from services import ops_alert
from services.job_worker import DispatchResult, _hop2_failure_is_final

logger = logging.getLogger("quantalyze.analytics.job_failure_alert")


def error_class(kind: str, message: str | None) -> str:
    """A stable name for what failed, safe to leave the process."""
    digest = hashlib.md5((message or "").encode(), usedforsecurity=False).hexdigest()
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
