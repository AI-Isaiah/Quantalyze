"""A client another test leaked must not add log lines to the test that is running."""

import logging

import pytest


def test_only_the_leaked_client_lines_are_dropped(caplog: pytest.LogCaptureFixture) -> None:
    logging.getLogger("ccxt.base.exchange").warning(
        "bybit requires to release all resources with an explicit call to the .close() coroutine"
    )
    logging.getLogger("asyncio").error("Unclosed connector\nconnections: []")
    logging.getLogger("asyncio").error("Unclosed client session")
    assert caplog.records == []

    logging.getLogger("asyncio").error("Task exception was never retrieved")
    logging.getLogger("asyncio").error("Unclosed connection")
    logging.getLogger("ccxt.base.exchange").warning("another warning")
    logging.getLogger("quantalyze.analytics").warning("Unclosed connector")
    assert len(caplog.records) == 4
