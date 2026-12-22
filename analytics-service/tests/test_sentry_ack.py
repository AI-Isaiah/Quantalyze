"""Phase 304 (D-07): an event id is acknowledged only when Sentry answered 2xx.

The SDK hands out an event id even when nothing reaches Sentry, so crediting the id
would report a dropped alert as delivered. These tests run the REAL SDK and override
``_request`` only, so an SDK release that renames ``_handle_response`` turns them red.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Iterator
from typing import Any

import pytest
import sentry_sdk
from sentry_sdk.envelope import Envelope

from services import sentry_ack


class _Response:
    def __init__(self, status: int) -> None:
        self.status = status
        self.headers: dict[str, str] = {}

    def close(self) -> None:
        return None


@pytest.fixture
def start_sdk() -> Iterator[Callable[..., list[int]]]:
    """``start_sdk(...)`` initialises the real SDK over the acking transport and
    returns the list of statuses it was actually asked to send."""
    requests: list[int] = []

    def _start(
        status: int = 200,
        delay: float = 0.0,
        raises: Exception | None = None,
        before_send: Any = None,
    ) -> list[int]:
        class _Transport(sentry_ack.AckingHttpTransport):
            def _request(self, *args: Any, **kwargs: Any) -> Any:
                requests.append(status)
                time.sleep(delay)
                if raises is not None:
                    raise raises
                return _Response(status)

        sentry_sdk.init(
            dsn="https://public@o0.ingest.sentry.io/0",
            transport=_Transport,
            before_send=before_send,
            default_integrations=False,
        )
        return requests

    sentry_ack._acked.clear()
    yield _start
    sentry_sdk.get_client().close(timeout=2.0)
    sentry_sdk.get_global_scope().set_client(None)
    sentry_ack._acked.clear()


async def test_tracer_a_captured_message_answered_200_is_confirmed_by_its_event_id(
    start_sdk,
):
    start_sdk(200)

    event_id = sentry_sdk.capture_message("synthetic ops alert")

    assert event_id
    assert await sentry_ack.confirmed(event_id, 5.0) is True
    assert await sentry_ack.confirmed("0" * 32, 0.1) is False, "another id"


async def test_a_slow_2xx_is_still_confirmed(start_sdk):
    start_sdk(200, delay=0.3)

    event_id = sentry_sdk.capture_message("synthetic ops alert")

    assert event_id not in sentry_ack._acked, "not answered yet: the wait is real"
    assert await sentry_ack.confirmed(event_id, 5.0) is True


@pytest.mark.parametrize(
    "loss",
    [
        {"status": 500},
        {"status": 429},
        {"raises": ConnectionError("synthetic network error")},
        {"before_send": lambda _event, _hint: None},
    ],
    ids=["http_500", "http_429", "network_error", "client_side_drop"],
)
async def test_a_500_a_429_a_network_error_and_a_client_side_drop_never_acknowledge(
    start_sdk, loss
):
    requests = start_sdk(**loss)

    event_id = sentry_sdk.capture_message("synthetic ops alert")
    sentry_sdk.flush(2.0)  # the worker has finished, so "not recorded" is final

    if "before_send" in loss:
        # The SDK may still send a client report (answered 200): no id, no record.
        assert event_id is None
    else:
        assert requests, "nothing was sent, so this case proves nothing"
        assert await sentry_ack.confirmed(event_id, 0.1) is False
    assert not sentry_ack._acked


async def test_confirmed_gives_up_at_its_timeout():
    started = time.monotonic()

    assert await sentry_ack.confirmed("f" * 32, 0.2) is False

    assert 0.2 <= time.monotonic() - started < 2.0


def _answer_200(event_id: str, add: Callable[[Envelope], None]) -> None:
    """Hand the transport one envelope answered 200, without the worker queue."""
    envelope = Envelope(headers={"event_id": event_id})
    add(envelope)
    transport = sentry_sdk.get_client().transport
    transport._handle_response(response=_Response(200), envelope=envelope)  # type: ignore[union-attr]


def test_the_store_is_bounded(start_sdk):
    start_sdk()

    for n in range(sentry_ack._MAX_ACKED + 1):
        _answer_200(f"{n:032x}", lambda e: e.add_event({"message": "x"}))

    assert len(sentry_ack._acked) == sentry_ack._MAX_ACKED == 1024
    assert f"{0:032x}" not in sentry_ack._acked, "the oldest is dropped"
    assert f"{sentry_ack._MAX_ACKED:032x}" in sentry_ack._acked


def test_only_an_error_event_is_recorded(start_sdk):
    """A transaction carries an event id too; it is not an alert."""
    start_sdk()

    _answer_200("a" * 32, lambda e: e.add_transaction({"type": "transaction"}))

    assert not sentry_ack._acked
