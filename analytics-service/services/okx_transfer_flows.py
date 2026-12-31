"""Phase 264 KEYBASE plan 03 (D-02): OKX funding <-> trading transfer bills as capital flows.

Why this module exists
----------------------
The nightly OKX derive anchors on ``totalEq``, which OKX documents as the TRADING account's equity
(Get balance: "Retrieve a list of assets (with non-zero balance), remaining balance, and available
amount in the trading account."; ``totalEq``: "Total account assets denominated in USD"). Its only
flow sources were the deposit-history and withdrawal-history endpoints, and neither lists a move
between the account's own funding and trading wallets. After such a move every day inside the next
bills reach was rebuilt on a base that was wrong by the amount moved, and since Phase 262 those days
freeze once they age past the reach.

Founder ruling 3 (CONTEXT D-02, verbatim): "Live defect: "Fix it in 264 (Recommended)". OKX
funding↔trading transfers become flows on the key path, with a test that is RED on current code."

The rules (CONTEXT "Planning decisions", orchestrator 2026-12-06, quoted)
-------------------------------------------------------------------------
* Replace rule: "For OKX, type-1 transfer bills REPLACE the deposit-history and withdrawal-history
  reads at the derive's flow seam (key and strategy mode)." Cited basis, OKX v5 docs: the anchor is
  the trading account (above); Withdrawal, "Only supported withdrawal of assets from funding
  account."; Get deposit address, ``to``, "The beneficiary account 6: Funding account 18: Trading
  account The users under some entity (e.g. Brazil) only support deposit to trading account." So the
  trading account only gains or loses capital by a transfer bill, and an on-chain withdrawal leaves
  from the funding account: booking a transfer AND the withdrawal that follows it would count one
  movement twice. Precedent: Phase 186 D-02 (Bybit), whose Unified-wallet rows REPLACE the on-chain
  reads for the same reason.
* Currency rule: "a transfer follows the same currency rule as a realized bill on the same path."
  A transfer in a currency the realized read values at par (``price_rule.is_stable_value``:
  ``closed_sets.STABLECOINS`` plus USDE, PYUSD and USDB) is valued at 1.0 like a stable realized
  bill; this module keeps those rows (``stable_deposits``, ``stable_withdrawals``) apart from every
  other currency (``coin_rows``), because what to do with a coin row depends on the path (the
  switched unit values a switch-coin transfer, plan 264-05; since Phase 308 the non-switched derive
  counts it at the coin's price of that minute, founder 2026-12-31).
  Stable set for transfers (CONTEXT "Planning decisions", orchestrator 2026-12-06, after plan
  264-03, which had shipped the narrower ``STABLECOINS`` test): the set is the realized read's, so a
  USDE, PYUSD or USDB transfer is a stable row, not a refused coin row. ``ccxt_rows_to_dated_flows``
  (the valuer these rows feed) and the flow price index key on ``STABLECOINS`` alone, so a row in
  one of the three codes outside it is stated in USD (``currency`` ``"USD"``, par), with the
  venue's code kept beside it as ``source_currency``; no price is read or invented.

What a transfer bill is (OKX v5 docs, fetched 2026-12-06)
---------------------------------------------------------
* Get bill types: type "1" is "Transfer", subType "11" "Transfer in", subType "12" "Transfer out".
  ``okx_archive_classify._FLOW_SUBTYPES`` is the single source of the two subTypes kept here.
* ``from`` / ``to``: "The remitting account 6: Funding account 18: Trading account Only applicable
  to transfer. When bill type is not transfer, the field returns ""."
* A transfer bill carries a blank ``instType`` (Phase 184 records), so the instType-filtered bills
  walk never returns it; the derive reads it by ``type`` (``services.exchange``, ``okx_transfers``).

Direction and magnitude
-----------------------
Direction comes from the subType (11 in is a deposit to the trading account, 12 out is a
withdrawal) and the magnitude is ``abs(balChg)``. The bill's own side must agree when present
(review 264 WR-01): an inbound bill refuses by name when ``to`` is set and is not 18, an outbound
one when ``from`` is set and is not 18; the counterpart side is not checked, since a master <->
sub-account move can be trading-to-trading (18 to 18). A blank value passes. A sign that
contradicts the subType refuses too (review 264 M1): 11 with a negative ``balChg``, 12 with a
positive one.

Amount basis (the plan's W2) and ``ARCHIVE_BALCHG_IS_CCY_AMOUNT``
-----------------------------------------------------------------
``balChg`` is worded two ways. Get bills details (last 7 days): "Signed change in account balance
for this event, in the currency specified by the ccy field." Get bills details (last 3 months,
bills-archive): "Change in balance amount at the account level", beside ``bal``, "Balance at the
account level", and ``posBalChg``, "Change in balance amount at the position level". Settled on
2026-12-06 (the plan's evidence, recorded in this phase's 264-03-SUMMARY): the archive figure IS an
amount in the bill's currency. The docs name only two scopes for a change figure, the position
(``posBalChg``) and the account (``balChg``), and the account-level ``bal`` is the per-currency
running balance; the repo's own use agrees: ``services/okx_opening_balance.py`` reads THIS
endpoint (bills-archive), chains ``bal`` and ``balChg`` per currency EXACTLY and requires the newest
``bal`` to match the balance endpoint's ``cashBal`` (to 1e-12 of the larger, Phase 179 D-07), and
refuses the whole opening if any currency breaks. On a live OKX account that read came back
``opening_check=measured`` with ``reason=none`` and ``bal_over_cashbal=1`` on 2026-10-28 and again
after the Phase 179 fix (records: 179-05-SUMMARY and 179-07-SUMMARY of milestone v1.20), so the
archive's ``balChg`` and ``bal`` are in one currency's units, per currency, on a real account. (The
quarterly ``bills-history-archive`` files that ``okx_archive_classify.verify_bal_chain`` chains are
a DIFFERENT endpoint and are not cited as evidence.) No doc text says either endpoint's ``balChg``
is in a unit other than ``ccy``. Caveat kept: the live reading is the account-level chain, not a
transfer bill in particular, and this plan made no live measurement (no PROD access).
It is recorded in ``ARCHIVE_BALCHG_IS_CCY_AMOUNT``. Where both endpoints serve one ``billId`` the
7-day endpoint's copy is the one the walk keeps (its wording is the stronger one).

Closed refusal reasons (``OkxTransferBillRefused.reason``)
----------------------------------------------------------
``type_filter_ignored`` (a row of another bill type came back from a ``type=1`` read),
``unknown_subtype`` (a type-1 subType outside ``_FLOW_SUBTYPES`` with a nonzero amount),
``direction_conflict`` and ``malformed`` (an unreadable amount, currency code, ``ts`` or ``billId``).
A zero amount contributes nothing and refuses nothing unless the row is of another type or its
amount cannot be read. The text and the log line carry the closed reason and, for an unknown
subType, a label only when it matches a short digit grammar: never an amount, an id or a timestamp.

Known limit L1
--------------
Entities whose deposits land directly in the trading account (the Get deposit address text above)
are recorded, not built: such a deposit leaves no type-1 bill, and the replace rule means no
deposit-history read catches it either.
"""
from __future__ import annotations

import logging
import math
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final, Literal

from services.closed_sets import STABLECOINS
from services.okx_archive_classify import _FLOW_SUBTYPES
from services.price_rule import is_stable_value

logger = logging.getLogger(__name__)

#: The archive endpoint's ``balChg`` is an amount in the bill's own currency (see the module
#: docstring). Read at call time by ``okx_transfer_flow_rows``, so a test can patch it either way.
ARCHIVE_BALCHG_IS_CCY_AMOUNT: Final[bool] = True

#: OKX bill type of a funding <-> trading transfer.
_TRANSFER_TYPE: Final[str] = "1"
_SUBTYPE_IN: Final[str] = "11"
_SUBTYPE_OUT: Final[str] = "12"
#: A currency code the way ``services.exchange`` accepts one (``_OKX_CCY_CODE_RE``): letters and
#: digits only, at most 16.
_CCY_RE: Final[re.Pattern[str]] = re.compile(r"[A-Za-z0-9]{1,16}")
#: A subType label short and numeric enough to name in a message without carrying row data.
_SUBTYPE_LABEL_RE: Final[re.Pattern[str]] = re.compile(r"[0-9]{1,3}")
#: ``from`` / ``to`` account codes (OKX: 6 funding account, 18 trading account).
_FUNDING_ACCOUNT: Final[str] = "6"
_TRADING_ACCOUNT: Final[str] = "18"

RefusalReason = Literal["type_filter_ignored", "unknown_subtype", "direction_conflict", "malformed"]


class OkxTransferBillRefused(RuntimeError):
    """A transfer bill the derive must not book: the whole read is refused, never a row dropped.

    ``reason`` is one of the four closed ``RefusalReason`` values. The text names the reason, and
    the subType label only when it matches a short digit grammar; it never holds an amount, a bill
    id or a timestamp (a venue value must not reach ``last_error``, a log or a marker)."""

    def __init__(self, reason: RefusalReason, sub_type: object = None) -> None:
        self.reason: RefusalReason = reason
        label = sub_type if isinstance(sub_type, str) and _SUBTYPE_LABEL_RE.fullmatch(sub_type) else None
        text = f"okx transfer bill refused: {reason}"
        if label is not None:
            text += f" (subType {label})"
        super().__init__(text)


@dataclass(frozen=True, slots=True)
class OkxTransferRows:
    """The transfer bills one read held, as ccxt-transfer-shaped rows (``id``, ``type`` deposit or
    withdrawal, upper-case ``currency``, absolute float ``amount``, int ms ``timestamp``, ``fee``
    ``None``: ``normalise_unified_flow_row``'s shape), stable currencies apart from coins.

    ``coin_rows`` carry one more key, ``amount_established``: True when the amount is known to be in
    the bill's currency (the 7-day endpoint served it, or ``ARCHIVE_BALCHG_IS_CCY_AMOUNT``)."""

    stable_deposits: tuple[dict[str, Any], ...] = ()
    stable_withdrawals: tuple[dict[str, Any], ...] = ()
    coin_rows: tuple[dict[str, Any], ...] = ()


def _refuse(reason: RefusalReason, sub_type: object = None) -> OkxTransferBillRefused:
    exc = OkxTransferBillRefused(reason, sub_type)
    # The closed reason only: no venue value is logged.
    logger.warning("okx transfer bill refused: reason=%s", reason)
    return exc


def _amount(raw: object) -> float | None:
    """A finite float from a venue amount string, or ``None``."""
    if isinstance(raw, bool) or not isinstance(raw, (str, int, float)):
        return None
    try:
        value = float(raw)
    except ValueError:
        return None
    return value if math.isfinite(value) else None


def okx_transfer_flow_rows(bills: Sequence[Mapping[str, Any]]) -> OkxTransferRows:
    """Classify the transfer bills a ``type=1`` read returned. Raises ``OkxTransferBillRefused``
    rather than return less than the venue held; a zero amount contributes nothing."""
    deposits: list[dict[str, Any]] = []
    withdrawals: list[dict[str, Any]] = []
    coins: list[dict[str, Any]] = []
    for bill in bills:
        if str(bill.get("type", "")).strip() != _TRANSFER_TYPE:
            raise _refuse("type_filter_ignored")
        sub_type = str(bill.get("subType", "")).strip()
        magnitude = _amount(bill.get("balChg"))
        if magnitude is None:
            raise _refuse("malformed", sub_type)
        if magnitude == 0.0:
            continue
        if sub_type not in _FLOW_SUBTYPES:
            raise _refuse("unknown_subtype", sub_type)
        # Review 264 M1: the subType gives the direction, and a signed ``balChg`` that disagrees
        # with it refuses (a zero amount was skipped above and is never a conflict).
        if (sub_type == _SUBTYPE_IN and magnitude < 0.0) or (
            sub_type == _SUBTYPE_OUT and magnitude > 0.0
        ):
            raise _refuse("direction_conflict", sub_type)
        remitting = str(bill.get("from", "") or "").strip()
        beneficiary = str(bill.get("to", "") or "").strip()
        # Review 264 WR-01: only the bill's OWN side can contradict the subType. The endpoint lists
        # this trading account's bills, so an inbound bill's ``to`` and an outbound bill's ``from``
        # must be the trading account when set; the counterpart side is unconstrained (a master
        # <-> sub-account move can be trading-to-trading, ``from`` 18 and ``to`` 18).
        if sub_type == _SUBTYPE_IN and beneficiary not in ("", _TRADING_ACCOUNT):
            raise _refuse("direction_conflict", sub_type)
        if sub_type == _SUBTYPE_OUT and remitting not in ("", _TRADING_ACCOUNT):
            raise _refuse("direction_conflict", sub_type)
        bill_id = bill.get("billId")
        ccy = bill.get("ccy")
        stamp = bill.get("ts")
        if not isinstance(bill_id, str) or not bill_id.strip():
            raise _refuse("malformed", sub_type)
        if not isinstance(ccy, str) or not _CCY_RE.fullmatch(ccy):
            raise _refuse("malformed", sub_type)
        if not (isinstance(stamp, str) and stamp.isascii() and stamp.isdigit()):
            raise _refuse("malformed", sub_type)
        currency = ccy.upper()
        row: dict[str, Any] = {
            "id": bill_id,
            "type": "deposit" if sub_type == _SUBTYPE_IN else "withdrawal",
            "currency": currency,
            "amount": abs(magnitude),
            "timestamp": int(stamp),
            "fee": None,
        }
        if is_stable_value(currency):
            if currency not in STABLECOINS:
                # USDE, PYUSD, USDB: par for the realized read, but outside the valuer's
                # ``STABLECOINS``; stated in USD so the valuer takes 1.0 and no price is looked up.
                row["source_currency"] = currency
                row["currency"] = "USD"
            (deposits if sub_type == _SUBTYPE_IN else withdrawals).append(row)
        else:
            served_by = bill.get("_served_by")
            # Review 264 M3: ``amount_assumed`` marks a row whose amount basis rests on the
            # unmeasured ``ARCHIVE_BALCHG_IS_CCY_AMOUNT`` rather than on the 7-day endpoint's wording,
            # so the derive can say how many rows it valued on that assumption.
            assumed = served_by != "bills" and bool(ARCHIVE_BALCHG_IS_CCY_AMOUNT)
            row["amount_established"] = served_by == "bills" or assumed
            if assumed:
                row["amount_assumed"] = True
            coins.append(row)
    return OkxTransferRows(tuple(deposits), tuple(withdrawals), tuple(coins))
