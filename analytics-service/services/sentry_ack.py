"""Which Sentry events did Sentry actually take? (Phase 304, D-07.)

The SDK returns an event id even when nothing reaches Sentry, and ``flush`` reports a
slow send as pending. So the transport records the id of each error event that Sentry
answered with a 2xx. Every other path (429, 500, network error, a client-side drop)
leaves no record, and so reads as not delivered.

No lock: only the SDK's worker thread writes, and the event loop only reads a key.
"""

from __future__ import annotations

import asyncio
import time
from typing import Any, Final

from sentry_sdk.envelope import Envelope
from sentry_sdk.transport import HttpTransport

#: A page waits seconds for its own id, so the cap is far above what is in flight.
_MAX_ACKED: Final = 1024
_POLL_S: Final = 0.05

_acked: dict[str, None] = {}  # insertion-ordered, oldest first


class AckingHttpTransport(HttpTransport):
    """The SDK's HTTP transport, plus a record of what was answered 2xx."""

    # ``_handle_response`` is private to the SDK: tests/test_sentry_ack.py drives the
    # real class, so an SDK release that renames it goes red there.
    def _handle_response(self, response: Any, envelope: Envelope | None) -> None:
        super()._handle_response(response=response, envelope=envelope)
        if envelope is None or not 200 <= response.status < 300:
            return
        event_id = envelope.headers.get("event_id")
        if event_id and any(item.type == "event" for item in envelope.items):
            _acked[event_id] = None
            while len(_acked) > _MAX_ACKED:
                del _acked[next(iter(_acked))]


async def confirmed(event_id: str, timeout: float) -> bool:
    """True once Sentry answered ``event_id`` with a 2xx, False at ``timeout``."""
    deadline = time.monotonic() + timeout
    while event_id not in _acked:
        if time.monotonic() >= deadline:
            return False
        await asyncio.sleep(_POLL_S)
    return True
