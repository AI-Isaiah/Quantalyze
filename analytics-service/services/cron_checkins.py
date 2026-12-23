"""Check-ins for the Sentry cron monitors (Phase 306, D-25 to D-27).

Nothing outside pg_cron sees that the schedules run. Every check-in carries the
monitor's settings, so Sentry creates the monitor on the first one.
"""

from __future__ import annotations

from typing import Final

from sentry_sdk.crons import monitor
from sentry_sdk.types import MonitorConfig

CRON_SYNC_SLUG: Final = "cron-sync"

_CRON_SYNC_CONFIG: Final[MonitorConfig] = {
    "schedule": {"type": "crontab", "value": "10 0 * * *"},
    "timezone": "UTC",
    "checkin_margin": 30,
    "max_runtime": 60,
    "failure_issue_threshold": 1,
    "recovery_threshold": 1,
}


def cron_sync_monitor() -> monitor:
    """A new context manager per run: the SDK keeps the run's check-in id on it."""
    return monitor(monitor_slug=CRON_SYNC_SLUG, monitor_config=_CRON_SYNC_CONFIG)
