"""Check-ins for the Sentry cron monitors (Phase 306, D-25 to D-27).

Nothing outside pg_cron sees that the schedules run. Every check-in carries the
monitor's settings, so Sentry creates the monitor on the first one.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Final

from sentry_sdk.crons import capture_checkin, monitor
from sentry_sdk.crons.consts import MonitorStatus
from sentry_sdk.types import MonitorConfig

from services.db import db_execute, get_supabase, rows

logger = logging.getLogger("quantalyze.analytics.cron_checkins")

CRON_SYNC_SLUG: Final = "cron-sync"
OPS_STALENESS_SLUG: Final = "ops-staleness-check"

_CRON_SYNC_CONFIG: Final[MonitorConfig] = {
    "schedule": {"type": "crontab", "value": "10 0 * * *"},
    "timezone": "UTC",
    "checkin_margin": 30,
    "max_runtime": 60,
    "failure_issue_threshold": 1,
    "recovery_threshold": 1,
}
_OPS_STALENESS_CONFIG: Final[MonitorConfig] = {
    "schedule": {"type": "crontab", "value": "40 * * * *"},
    "timezone": "UTC",
    "checkin_margin": 30,
    "failure_issue_threshold": 2,
    "recovery_threshold": 1,
}

#: The check runs hourly, so an older row says nothing about the current hour.
_ROW_MAX_AGE: Final = timedelta(hours=1)
_READ_TIMEOUT_S: Final = 5.0

#: ``started_at`` of the last row this process sent a check-in for.
_last_sent: datetime | None = None


def cron_sync_monitor() -> monitor:
    """A new context manager per run: the SDK keeps the run's check-in id on it."""
    return monitor(monitor_slug=CRON_SYNC_SLUG, monitor_config=_CRON_SYNC_CONFIG)


async def check_in_ops_staleness() -> bool:
    """Send one ok check-in per new ``ops_staleness_check`` row. Never raises.

    The check runs inside Postgres and leaves one row per run. A row with status
    ``error`` counts too: the check ran and found something. A restart or a second
    worker may repeat a check-in, which is harmless.
    """
    global _last_sent
    try:

        def _read() -> Any:
            return (
                get_supabase()
                .table("cron_runs")
                .select("started_at")
                .eq("cron_name", "ops_staleness_check")
                .order("started_at", desc=True)
                .limit(1)
                .execute()
            )

        newest = rows(await asyncio.wait_for(db_execute(_read), timeout=_READ_TIMEOUT_S))
        if not newest:
            return False
        started_at = datetime.fromisoformat(newest[0]["started_at"])
        if started_at == _last_sent:
            return False
        if datetime.now(timezone.utc) - started_at >= _ROW_MAX_AGE:
            return False
        capture_checkin(
            monitor_slug=OPS_STALENESS_SLUG,
            status=MonitorStatus.OK,
            monitor_config=_OPS_STALENESS_CONFIG,
        )
        _last_sent = started_at
        return True
    except Exception as exc:  # noqa: BLE001 - this must never end the watchdog loop
        # A WARNING is enough: the missing check-in is what Sentry reports.
        logger.warning(
            "ops staleness check-in not sent (exc_class=%s)", type(exc).__name__
        )
        return False
