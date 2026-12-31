"""Phase 292: read the open positions of ONE MT5 account ONCE, to see whether our read-only
login may (founder decision 2026-12-30). TEMPORARY: it runs on one night and does
nothing before or after it.

The nightly holdings poll calls it with the session it has just used, inside the same terminal
lease and after it has its own numbers, so there is no extra login and the poll's result cannot
change. The log gets: allowed or refused, the number of rows, the field names and types, and
whether balance plus open profit equals equity to the cent. The gateway sends nothing else back.

Which account and night, without a setting: ``READ_FROM`` starts the night, a Saturday, when the
currency markets are closed and the numbers stand still. It lasts as long as a busy terminal can
defer a poll. The account is the first one polled then with open profit in its equity, because
only an account with something open shows the fields. ``_attempted`` is set before the call, so a
failure is not tried again.
ponytail: ``_attempted`` lives in the process. A restart that night could allow a second read.

Afterwards: delete this module, its call in ``allocator_positions`` and its test. Plan 292-18
either replaces ``Mt5Client.open_position_shape`` with the real read or deletes it too.
"""
from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone
from typing import Any, Final

from services.mt5_client import Mt5Client, Mt5GatewayTimeoutError

logger = logging.getLogger("quantalyze.analytics.mt5_position_read")

READ_FROM: Final = datetime(2027, 1, 2, 1, tzinfo=timezone.utc)
_NIGHT: Final = timedelta(hours=4)

#: The whole wait. Above ``MT5_POSITION_SHAPE_TIMEOUT_S``, so the call ends by its own limit first.
_LIMIT_S: Final[float] = 7.0

#: After a timeout the terminal is kept until the gateway answers, for one 30 s probe at most.
_SILENCE_WAIT_S: Final[float] = 35.0

_attempted = False


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def read_open_positions_once(client: Mt5Client, info: Mapping[str, Any], *, until: float) -> None:
    """Log one shape line, or nothing. Never raises, except when the poll itself is cancelled.

    ``until`` is the poll's own latest start for another read (``time.monotonic()``); a poll
    that is already past it skips this one.
    """
    global _attempted
    try:
        if _attempted or not READ_FROM <= _now() < READ_FROM + _NIGHT:
            return
        if time.monotonic() >= until:
            logger.info("mt5 one-time position read: skipped (poll too late)")
            return
        held = float(info["balance"]) + float(info.get("credit") or 0.0)
        if abs(float(info["equity"]) - held) <= 0.01:
            logger.info("mt5 one-time position read: skipped (nothing open)")
            return
        _attempted = True
        shape = await asyncio.wait_for(asyncio.to_thread(client.open_position_shape), _LIMIT_S)
        if shape.refused_code is not None:
            logger.info("mt5 one-time position read: refused (code=%d)", shape.refused_code)
            return
        logger.info(
            "mt5 one-time position read: allowed, rows=%d, balance plus open profit equals "
            "equity: %s, fields: %s",
            shape.rows,
            {True: "yes", False: "no", None: "unknown"}[shape.adds_up],
            ", ".join(f"{name}={kind}" for name, kind in shape.fields),
        )
    except Mt5GatewayTimeoutError as exc:
        logger.warning("mt5 one-time position read: failed (%s)", type(exc).__name__)
        # The limit is client-side: the gateway goes on with the call and answers nobody until
        # it ends, so the terminal is not handed on into that silence (Phase 307).
        try:
            wait_s = min(_SILENCE_WAIT_S, until - time.monotonic())
            if not await asyncio.to_thread(client.wait_until_answering, wait_s):
                logger.warning("mt5 one-time position read: the gateway is still silent")
        except Exception as wait_exc:  # noqa: BLE001 - as below
            logger.warning(
                "mt5 one-time position read: wait for the gateway failed (%s)", type(wait_exc).__name__
            )
    except Exception as exc:  # noqa: BLE001 - the nightly poll must not notice
        logger.warning("mt5 one-time position read: failed (%s)", type(exc).__name__)
