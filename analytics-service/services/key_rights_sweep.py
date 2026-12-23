"""Nightly look at the rights of every stored exchange key. It reports, it acts on nothing.

Founder decision 2026-12-23: a stored key that can trade or withdraw will no longer be
used. Every key stored today is read-only by the founder's word, so this look has to
come back with zero hits before anything is allowed to stop a key. A hit on such a key
means OUR check is suspect: compare it with the venue's raw answer first. That is why
a hit is a log line for whoever runs the check, not an alert, and why no row is written.

Every active, connected key is looked at, also the ones the trade sync never opens
(Deribit, and keys used only in an allocator's book). Not looked at, and counted as
such: MT5 (it has no permission question and shares one terminal) and sFOX (no such
question). Inactive and disconnected keys are not handed over at all.

READING THE RESULT. Zero hits is proof only when ``complete`` is true and every key in
``not_verified`` is explained. No summary line means no result, never zero.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections import Counter, defaultdict
from typing import Any, Final

from services.encryption import decrypt_credentials
from services.exchange import aclose_exchange, create_exchange
from services.key_permissions import _DISPATCH, detect_permissions

logger = logging.getLogger("quantalyze.analytics.key_rights_sweep")

_KEY_TIMEOUT_S: Final[float] = 20.0
_TOTAL_TIMEOUT_S: Final[float] = 600.0

READ_ONLY: Final = "read_only"
CAN_WRITE: Final = "can_write"
#: The venue answered, but not clearly. Never a hit.
UNREADABLE: Final = "unreadable"
#: No answer (login refused, venue down, timeout) or our own error. Never a hit.
FAILED: Final = "failed"
NOT_CHECKED: Final = "not_checked"


async def _look_at(key_row: dict[str, Any], kek: bytes) -> tuple[str, list[str]]:
    """One key: its verdict and, for a hit, the rights the venue named."""
    api_key, api_secret, passphrase = decrypt_credentials(key_row, kek)
    exchange = create_exchange(key_row["exchange"], api_key, api_secret, passphrase)
    try:
        perms = await detect_permissions(exchange, api_key_id=None)
    finally:
        await aclose_exchange(exchange)
    if perms.get("unreadable"):
        return UNREADABLE, []
    if perms.get("probe_error"):
        return FAILED, []
    if perms.get("trade") or perms.get("withdraw"):
        rights = perms.get("write_rights")
        return CAN_WRITE, rights if isinstance(rights, list) else []
    return (READ_ONLY if perms.get("read") else UNREADABLE), []


async def report_key_rights(key_rows: list[dict[str, Any]], kek: bytes) -> dict[str, Any]:
    """Look at every key once and log one summary line. Raises no ``Exception``."""
    verdicts: dict[str, Counter[str]] = defaultdict(Counter)
    rights_seen: Counter[str] = Counter()
    by_venue: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in key_rows:
        by_venue[str(row.get("exchange"))].append(row)

    async def _venue(venue: str, rows: list[dict[str, Any]]) -> None:
        for row in rows:
            if venue not in _DISPATCH:
                verdicts[venue][NOT_CHECKED] += 1
                continue
            try:
                verdict, rights = await asyncio.wait_for(
                    _look_at(row, kek), timeout=_KEY_TIMEOUT_S
                )
            except Exception as exc:  # noqa: BLE001 - one key never ends the look
                # The class only: a venue error can quote a signed URL.
                logger.warning(
                    "key_rights_sweep: key %s exchange=%s not checked (%s)",
                    row.get("id"),
                    venue,
                    type(exc).__name__,
                )
                verdict, rights = FAILED, []
            verdicts[venue][verdict] += 1
            rights_seen.update(f"{venue}:{right}" for right in rights)
            if verdict in (UNREADABLE, FAILED):
                logger.warning(
                    "key_rights_sweep: key %s exchange=%s not verified: %s",
                    row.get("id"),
                    venue,
                    verdict,
                )
            if verdict == CAN_WRITE:
                logger.warning(
                    "key_rights_sweep: key %s exchange=%s reads as able to write "
                    "(%s). Suspect our check first and compare the venue's raw "
                    "answer. Nothing was changed.",
                    row.get("id"),
                    venue,
                    ", ".join(rights),
                )

    complete = True
    try:
        await asyncio.wait_for(
            asyncio.gather(*(_venue(v, r) for v, r in by_venue.items())),
            timeout=_TOTAL_TIMEOUT_S,
        )
    except asyncio.TimeoutError:
        complete = False

    summary: dict[str, Any] = {
        "complete": complete,
        "keys": len(key_rows),
        "hits": sum(counts[CAN_WRITE] for counts in verdicts.values()),
        # Unreadable, failed, not checked, or never reached before the time limit.
        "not_verified": len(key_rows)
        - sum(c[READ_ONLY] + c[CAN_WRITE] for c in verdicts.values()),
        "venues": {venue: dict(counts) for venue, counts in sorted(verdicts.items())},
        "rights": dict(rights_seen),
    }
    # WARNING so the line is always kept, also when the answer is zero.
    logger.warning("key_rights_sweep: %s", json.dumps(summary, sort_keys=True))
    return summary


#: Holds the running report: the event loop keeps only a weak reference to a task.
_running: set[asyncio.Task[dict[str, Any]]] = set()


def start_key_rights_report(key_rows: list[dict[str, Any]], kek: bytes) -> None:
    """Run the report beside the caller, which does not wait for it."""
    task = asyncio.create_task(report_key_rights(key_rows, kek))
    _running.add(task)
    task.add_done_callback(_running.discard)
