"""Phase 306 (D-15 to D-19): every log line is one line of JSON on stdout.

Railway tags a line by its `level` field and calls every plain line on stderr an
error, so a plain line is a wrong severity. Each case runs the real entrypoint in
a fresh interpreter: logging setup is process-global, and under pytest the root
logger already has handlers, so an in-process check would prove nothing.
"""

from __future__ import annotations

import json
import subprocess
from typing import Any

import pytest

from tests.test_structlog_frozen_proxy import _HMAC_URL, _LEAK_TOKEN, _run_probe

# uvicorn installs its own handlers before it imports the app, so the probe does
# the same before `import main`.
_PROBE_API = """
import logging
import logging.config
from uvicorn.config import LOGGING_CONFIG

logging.config.dictConfig(LOGGING_CONFIG)
import main  # noqa: F401 -- importing the entrypoint is what must configure

service = logging.getLogger("quantalyze.analytics")
service.info("tracer info")
service.warning("tracer warning")
service.error("tracer error")
service.critical("tracer critical")
logging.getLogger("uvicorn.error").info("tracer uvicorn")

access = logging.getLogger("uvicorn.access")
ACCESS = '%s - "%s %s HTTP/%s" %d'
access.info(ACCESS, "127.0.0.1:5000", "GET", "/tracer-access", "1.1", 200)

logging.getLogger("httpx").info("httpx at info")
logging.getLogger("httpx").warning("httpx at warning")

service.warning("secret in message __URL__")
service.warning("secret in argument %s", "__URL__")
for name in ("quantalyze.analytics", "uvicorn.error"):
    try:
        raise RuntimeError("venue refused __URL__")
    except RuntimeError:
        logging.getLogger(name).exception("traceback from %s", name)
import warnings
warnings.warn("tracer python warning", RuntimeWarning)
service.info('two\\nlines and "quotes"')
access.info(ACCESS, "127.0.0.1:5000", "GET", "/secret-access?signature=__TOKEN__", "1.1", 200)
""".replace("__URL__", _HMAC_URL).replace("__TOKEN__", _LEAK_TOKEN)

_PROBE_WORKER_MAIN = """
import asyncio
import logging

import main_worker
import main_worker_healthz


async def _no_loop(*_args):
    return None


main_worker.dispatch_loop = _no_loop
main_worker.watchdog_loop = _no_loop
main_worker.daily_enqueue_loop = _no_loop
main_worker_healthz.start_healthz_server = _no_loop
main_worker.init_sentry = lambda: None
main_worker.assert_worker_not_aimed_at_prod_off_platform = lambda: None
main_worker.validate_kek_on_startup = lambda: None
asyncio.run(main_worker.main())

logging.getLogger("httpx").info("httpx at info")
logging.getLogger("quantalyze.analytics").warning("secret in argument %s", "__URL__")
""".replace("__URL__", _HMAC_URL)


def _probe(code: str) -> subprocess.CompletedProcess[str]:
    result = _run_probe(code)
    assert result.returncode == 0, (
        f"probe failed to run:\nSTDOUT:\n{result.stdout}\nSTDERR:\n{result.stderr}"
    )
    return result


def _records(result: subprocess.CompletedProcess[str]) -> list[dict[str, Any]]:
    """Every non-empty stdout line, parsed. A plain line fails here."""
    records = []
    for line in result.stdout.splitlines():
        if not line.strip():
            continue
        try:
            records.append(json.loads(line))
        except json.JSONDecodeError:
            pytest.fail(f"a stdout line is not JSON: {line!r}")
    return records


def _one(result: subprocess.CompletedProcess[str], text: str) -> dict[str, Any]:
    """The only record whose message contains `text`; nothing of it on stderr."""
    found = [r for r in _records(result) if text in r["message"]]
    assert len(found) == 1, f"{text!r} was written {len(found)} times, expected once"
    assert text not in result.stderr, f"{text!r} also went to stderr"
    return found[0]


@pytest.fixture(scope="module")
def api() -> subprocess.CompletedProcess[str]:
    """One interpreter for all API cases: importing `main` takes about 10 s."""
    return _probe(_PROBE_API)


def test_tracer_every_stdlib_line_the_api_writes_is_one_json_object(
    api: subprocess.CompletedProcess[str],
) -> None:
    for text, level, logger in (
        ("tracer info", "info", "quantalyze.analytics"),
        ("tracer warning", "warn", "quantalyze.analytics"),
        ("tracer error", "error", "quantalyze.analytics"),
        ("tracer critical", "error", "quantalyze.analytics"),
        ("tracer uvicorn", "info", "uvicorn.error"),
        ("/tracer-access", "info", "uvicorn.access"),
    ):
        record = _one(api, text)
        assert (record["level"], record["logger"]) == (level, logger)
        assert record["time"].endswith("+00:00")
    assert (
        _one(api, "/tracer-access")["message"]
        == '127.0.0.1:5000 - "GET /tracer-access HTTP/1.1" 200'
    )


def test_a_python_warning_is_one_json_line_and_not_plain_text_on_stderr(
    api: subprocess.CompletedProcess[str],
) -> None:
    """Railway would tag the plain text as an error, once per line."""
    assert _one(api, "tracer python warning")["level"] == "warn"


def test_httpx_info_is_not_written_httpx_warning_is(
    api: subprocess.CompletedProcess[str],
) -> None:
    assert "httpx at info" not in api.stdout + api.stderr
    assert _one(api, "httpx at warning")["level"] == "warn"


def test_a_credential_in_the_message_and_in_an_argument_is_absent(
    api: subprocess.CompletedProcess[str],
) -> None:
    for text in ("secret in message", "secret in argument", "/secret-access"):
        assert text in api.stdout, f"the {text!r} line was never written"
    assert _LEAK_TOKEN not in api.stdout + api.stderr


def test_a_logged_exception_is_one_json_line_and_its_credential_is_gone(
    api: subprocess.CompletedProcess[str],
) -> None:
    for name in ("quantalyze.analytics", "uvicorn.error"):
        record = _one(api, f"traceback from {name}")
        assert record["level"] == "error"
        assert "Traceback (most recent call last)" in record["message"]
        assert "RuntimeError: venue refused" in record["message"]
        assert _LEAK_TOKEN not in record["message"]


def test_a_message_with_newlines_and_quotes_is_still_one_line(
    api: subprocess.CompletedProcess[str],
) -> None:
    assert _one(api, "lines and")["message"] == 'two\nlines and "quotes"'


def test_main_worker_main_configures_the_same_output() -> None:
    result = _probe(_PROBE_WORKER_MAIN)
    assert _one(result, "Worker starting as")["level"] == "info"
    assert _one(result, "secret in argument")["level"] == "warn"
    assert "httpx at info" not in result.stdout + result.stderr
    assert _LEAK_TOKEN not in result.stdout + result.stderr
