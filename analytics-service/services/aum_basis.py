"""289 BAUM-05: the named basis of a key's AUM anchor, and the day its reading rests on.

A key's anchor (``key_inputs.anchor_usd``) is one of two kinds of figure:

  ``account_equity``  the venue's own equity field used as it is: wallet balance plus the
                      open profit and loss, in USD.
  ``wallet_only``     only a wallet balance was available, so the open profit and loss is not
                      in it.

Only the key-mode derive epilogue can say which one an anchor is: it knows whether the anchor
is a stored mark or the live read, and the pure compose does not. So the epilogue calls
``aum_basis_fields`` once, from the FINAL ``_anchor_mark`` (after the label-day lookup and the
stale-mark block), and writes the pair into ``key_inputs``. The arm is never set where
``_anchor_mark`` is assigned, so a Bybit live read can never be named account equity.

The pair is present-only and additive: ``aum_basis`` and ``aum_reading_day`` are both written or
both absent, and a row written before 289 carries neither (read as "not recorded", never as
account equity). A key whose anchor is null, and a venue the table below does not name (Deribit,
sFOX, anything else), writes neither. No basis is invented for a key the table does not cover.

Phase 301 coupling: the Bybit live-read row is ``wallet_only`` because the live arm reads wallet
balances. Phase 301 UTAMARK changed that arm to ``fetch_bybit_anchor_with_btc`` (the stable-coin
wallet plus the BTC wallet quantity at the stored daily BTC close; ``fetch_bybit_stable_wallet_with_status``
when no close is passed). Both are wallet balances with no open profit in them, so the row stays
``wallet_only``. A change that puts open profit into the live arm edits the one row of
``_BASIS_BY_VENUE`` below, and ``test_basis_table`` fails loudly until it does. 289 never edits
the Bybit read code.

Pure: no I/O. Imports only the standard library and ``services.nav_marks.mark_day_for``.
"""
from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Final, Literal

from services.nav_marks import mark_day_for

AumBasis = Literal["account_equity", "wallet_only"]

#: The closed token set, the persisted contract the compose reader validates against.
AUM_BASIS_TOKENS: Final[frozenset[str]] = frozenset({"account_equity", "wallet_only"})

#: venue -> (basis when the anchor is a stored mark, basis when it is the live read).
_BASIS_BY_VENUE: Final[Mapping[str, tuple[AumBasis, AumBasis]]] = {
    # OKX: the account's total equity in USD (``totalEq`` of the account balance read), balance
    # plus open profit and loss, on both arms. An unreadable open profit refuses a NEW mark
    # (``upnl_unreadable``), so the anchor is then an older stored mark: still account equity,
    # named by its own older reading day, never wallet-only.
    "okx": ("account_equity", "account_equity"),
    # Bybit: a stored mark is ``totalEquity`` of the unified account (account equity); the live
    # read is wallet balances only (``walletBalance``: the stable coins, plus BTC at the stored
    # daily close since Phase 301), so open profit and loss is not in it.
    "bybit": ("account_equity", "wallet_only"),
    # MT5: ``account_info().equity`` (the account's equity in its deposit currency, balance plus
    # the floating profit and loss) on both arms; a native-unit key reads the same field and is
    # priced in USD by the epilogue.
    "mt5": ("account_equity", "account_equity"),
    # Binance: a stored mark is the marked equity; the live read is the USDT wallet total, which
    # is realized only.
    "binance": ("account_equity", "wallet_only"),
}


#: The mark refusals that say OKX's ``totalEq`` is not shown to carry option value (D-18, D-19).
#: A live OKX anchor read under one of them is not named: "balance plus open profit and loss" would
#: claim more than was read.
_OKX_OPTION_REFUSALS: Final[frozenset[str]] = frozenset(
    {"option_value_unverified", "option_value_unreadable"}
)


def aum_basis_for(venue: str, *, from_stored_mark: bool) -> AumBasis | None:
    """The basis of one venue's anchor, or ``None`` for a venue the table does not name.

    ``venue`` is looked up stripped and lower-cased. ``from_stored_mark`` is True when the final
    anchor is a stored mark (the label day's or an older carried one), False for the live read."""
    row = _BASIS_BY_VENUE.get(str(venue).strip().lower())
    if row is None:
        return None
    return row[0] if from_stored_mark else row[1]


def aum_reading_day(
    *,
    mark_day: str | None,
    native_key: bool,
    realized_terminal_day: str | None,
    live_read_at: datetime | None,
) -> str | None:
    """The ISO day the anchor's reading rests on.

    A stored mark (carried or not) gives that mark's own day, so an older carried mark shows its
    older day. Otherwise a native-unit key gives its realized terminal day, and any other live
    read gives the label day of the read instant (``mark_day_for``). ``None`` when none of those
    is known: the caller then writes no pair at all."""
    if mark_day is not None:
        return mark_day
    if native_key:
        return realized_terminal_day
    if live_read_at is not None:
        return mark_day_for(live_read_at).isoformat()
    return None


def aum_basis_fields(
    venue: str,
    *,
    anchor_usd: float | None,
    mark_day: str | None,
    native_key: bool,
    realized_terminal_day: str | None,
    live_read_at: datetime | None,
    mark_refusal: str | None = None,
) -> dict[str, str]:
    """The ``key_inputs`` pair ``{"aum_basis", "aum_reading_day"}``, or ``{}``.

    ``{}`` when the anchor is null (nothing to name), when the venue has no row in the table, when
    the reading day is unknown, or on the OKX live arm when ``mark_refusal`` says the account holds
    option value the equity field is not shown to carry (``_OKX_OPTION_REFUSALS``): the two fields
    travel together or not at all."""
    if anchor_usd is None:
        return {}
    if (
        mark_day is None
        and str(venue).strip().lower() == "okx"
        and mark_refusal in _OKX_OPTION_REFUSALS
    ):
        return {}
    basis = aum_basis_for(venue, from_stored_mark=mark_day is not None)
    if basis is None:
        return {}
    day = aum_reading_day(
        mark_day=mark_day,
        native_key=native_key,
        realized_terminal_day=realized_terminal_day,
        live_read_at=live_read_at,
    )
    if day is None:
        return {}
    return {"aum_basis": basis, "aum_reading_day": day}
