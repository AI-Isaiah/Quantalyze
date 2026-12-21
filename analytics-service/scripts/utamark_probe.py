"""Phase 301 UTAMARK: the read-only, ratios-only Bybit UTA wallet probe.

The nightly NAV mark of one live Bybit key has been refused with ``uta_wallet_mismatch`` since
mark day 2026-11-30. The refusal fires when two readings of "the wallet" differ by more than
max($1, 0.5 % of our wallet). This probe measures WHY they differ, on the worker, once. A key
decrypts only inside the worker (Phase 186 D-01), so this is a reviewed script that the main
session runs once on the Railway backfill worker, modelled on ``scripts/bybitreads_probe.py``.

WHAT IT MEASURES, per eligible Bybit key (labels ``k1..kN``), the two readings by field:

  * Bybit's ``totalWalletBalance``. The Bybit v5 wallet-balance page
    (https://bybit-exchange.github.io/docs/v5/account/wallet-balance, retrieved 2026-12-20)
    says: "Account wallet balance (USD): ∑Asset Wallet Balance By USD value of each asset".
  * Our wallet: the sum of ccxt ``balance["total"]`` (which ccxt's ``bybit.parse_balance`` takes
    from each coin's ``walletBalance``) times the ``fetch_ticker("<COIN>/USDT")`` last, stable
    coins at 1.0, through the gate's own ``_price_wallet_totals``.
  * The refusal: ``_read_bybit_uta_mark`` returns ``uta_wallet_mismatch`` when the two differ by
    more than max($1, 0.5 % of our wallet). The tolerance constants are IMPORTED, never restated.

They print as one signed deviation, ``twb_vs_ours_all`` = (totalWalletBalance - our wallet) /
our wallet, beside the gate's own verdict ``gate_outcome`` (the gate function replayed on the SAME
memoised snapshot) and the probe's own comparison ``gate_mismatch``. Every component the founder's
Q1 ruling names prints beside them: the collateral-enabled wallet, the per-class basis
(``usdValue`` against equity times our ticker last), the collateral flags per class, the implied
and the tiered haircut, and ``usd_sum_vs_total_equity``. One closed verdict token
(``uta_verdict``) tells a collateral-ratio haircut, a collateral-switch exclusion, a USD-index
basis, a mix of these and an unexplained gap apart. The token is advisory: every input that
decides it is printed too, so a reader can overrule it without a re-run.

REDACTION CONTRACT (the output is pasted into a tracked file in a public repo): the label
``k<n>``, the run date, counts 0..99, booleans, closed tokens, the ccxt version and
3-significant-figure deviations bounded to |x| <= 10. No amount, id, symbol outside the closed
classes ``stable`` / ``btc`` / ``other_non_stable``, address, venue text or timestamp finer than
the run date. The only path to stdout is ``emit_record``, which refuses any key outside the
declared records and any value outside the declared vocabulary and bounds, then re-checks with
``assert_sanitized`` (which never looks at numbers, so the bounds live in the validators).
"Not measured" is the word ``field-absent``, never 0. Logging is switched off for the run, and a
failure prints the exception TYPE only.

READ-ONLY. The database is obtained once, through ``ReadOnlySupabase`` (select only). Every venue
call goes through ``UtaReadView``: it resolves implicit GET methods, the closed read methods and
its own counted ticker read only, serves each read from a memo (a failure replays, nothing is
re-sent) and stops at its ceiling. Nothing here places an order or moves funds;
``tests/test_utamark_probe.py`` pins that on this file's own text.

USAGE. No arguments, so no identifier is ever typed:
``python -m scripts.utamark_probe``. Before the run, the worker's deployed copy proves it is the
reviewed one: ``python -c 'import scripts.utamark_probe as p; print(p.deploy_fingerprint())'``
prints one line that must equal the line computed at the reviewed commit.

EXIT CODES
----------
  0  at least one eligible key was measured, every eligible key was measured, and no key's gate
     replay disagreed with the probe's own comparison (a key the backfill does not derive is not
     counted). A key is measured only when its verdict had its inputs AND the replayed gate
     returned ``uta_wallet_mismatch`` or a mark; any other gate token leaves it unmeasurable.
  1  no eligible key was measured, any eligible key could not be measured, any replay
     disagreement, or any other failure (the exception TYPE only on stderr)
"""

from __future__ import annotations

import argparse
import asyncio
import inspect
import json
import logging
import math
import re
import sys
from collections.abc import Awaitable, Callable, Mapping, Sequence
from datetime import datetime, timezone
from typing import Any, Final, NamedTuple

import ccxt

from scripts.bybit_upnl_probe import FAILURE_CLASSES, FIELD_ABSENT
from scripts.derivegaps_probe import (
    UNMEASURABLE_REASONS,
    ReadOnlyRecordingExchange,
    failure_token,
)
from scripts.deribit_ground_truth import assert_sanitized
from scripts.walletoffset_probe import ReadOnlySupabase, ratio_or_absent
from services.allocator_equity_derive import eligible_key_predicate
from services.equity_reconstruction import (
    _BYBIT_UPNL_TOLERANCE_REL,
    _BYBIT_UPNL_TOLERANCE_USD,
    _bybit_uta2_status,
    _drop_bybit_dust_unpriced,
    _finite_float,
    _price_wallet_totals,
    _read_bybit_uta_mark,
)
from services.nav_marks import MARK_REFUSAL_TOKENS
from services.okx_bills_chain import CallCeilingReached
from services.price_rule import is_stable_value, usable_price

EXIT_OK: Final[int] = 0
EXIT_FAILED: Final[int] = 1

# ---------------------------------------------------------------------------
# Budgets. Module constants (not Final) so a test can lower them.
# ---------------------------------------------------------------------------

#: A whole key's bound: a slow venue ends the key, not the shell.
READ_TIMEOUT_S: float = 120.0
#: Calls through one key's view: four GETs and a handful of tickers are expected.
KEY_CALL_CEILING: int = 30

# ---------------------------------------------------------------------------
# Bounds of what may be printed.
# ---------------------------------------------------------------------------

#: A printed deviation is a ratio of two readings of the same account, so it stays small. A
#: planted amount (98765.4321, a rounded 98800.0) is never a legitimate deviation.
DEVIATION_MAX: Final[float] = 10.0
#: A printed count is a number of coins or keys.
COUNT_MAX: Final[int] = 99
#: The component tolerance: two readings are "near" when they differ by at most
#: max(NEAR_ABS, NEAR_REL x |b|). It labels components only and never moves the gate.
NEAR_ABS: Final[float] = 1.0
NEAR_REL: Final[float] = 0.002
OUT_OF_RANGE: Final[str] = "out_of_range"

#: The label k1..kN carries up to two digits, so every key count fits the count bound.
_MAX_KEYS: Final[int] = 99
_LABEL_RE = re.compile(r"^k[0-9]{1,2}$")
_DATE_RE = re.compile(r"^20[0-9]{2}-[0-9]{2}-[0-9]{2}$")
_CCXT_VERSION_RE = re.compile(r"^4\.[0-9]+\.[0-9]+$")

# ---------------------------------------------------------------------------
# The closed record vocabulary, declared once and used by the validator and the builders.
# ---------------------------------------------------------------------------

#: The verdict tokens, in the order the summary counts them.
VERDICTS: Final[tuple[str, ...]] = (
    "agreement",
    "collateral_ratio_haircut",
    "collateral_switch_exclusion",
    "index_basis",
    "haircut_and_index_basis",
    "exclusion_and_haircut",
    "unexplained",
    "our_wallet_unpriced",
    "no_non_stable_coin",
    "tier_unread",
    "unmeasured",
)
#: An optional read: ``refused`` is a permission or authentication refusal, ``failed`` any other
#: exception or an unparseable reply.
READ_STATES: Final[tuple[str, ...]] = ("ok", "refused", "failed")
MARGIN_MODES: Final[tuple[str, ...]] = (
    "REGULAR_MARGIN",
    "PORTFOLIO_MARGIN",
    "ISOLATED_MARGIN",
    "other",
)
#: What the gate returned on this snapshot: a refusal token, or ``marked`` for a tuple.
GATE_OUTCOMES: Final[tuple[str, ...]] = (*sorted(MARK_REFUSAL_TOKENS), "marked")
KEY_UNMEASURABLE_REASONS: Final[tuple[str, ...]] = (*UNMEASURABLE_REASONS, "record_refused")

KEY_RECORD_KEYS: Final[tuple[str, ...]] = (
    "record",
    "key",
    "run_date",
    "measured",
    "unmeasurable_reason",
    "failure_class",
    "tier_read",
    "collateral_info_read",
    "gate_outcome",
    "gate_mismatch",
    "gate_replay_consistent",
    "uta2",
    "margin_mode",
    "borrow_present",
    "coins_stable",
    "coins_btc",
    "coins_other_non_stable",
    "coin_codes_join",
    "our_wallet_unpriced",
    "btc_collateral_switch",
    "btc_margin_collateral",
    "other_non_stable_all_collateral_on",
    "stable_all_collateral_on",
    "non_stable_collateral_off",
    "collateral_flags_match_info",
    "twb_vs_ours_all",
    "twb_vs_ours_collateral",
    "twb_vs_usd_sum",
    "usd_sum_vs_total_equity",
    "usd_sum_plus_perp_upl_vs_total_equity",
    "basis_dev_stable",
    "basis_dev_btc",
    "basis_dev_other_non_stable",
    "implied_haircut_non_stable",
    "tier_haircut_non_stable",
    "implied_minus_tier_haircut",
    "usd_value_tracks_tier",
    "tmb_minus_twb_equals_perp_upl",
    "equity_gap_not_perp_upl",
    "equity_gap_over_equity",
    "agrees_ours_all",
    "agrees_usd_sum",
    "agrees_excluding_off",
    "agrees_tiered_all",
    "agrees_tiered_excluding_off",
    "verdict",
)

SUMMARY_RECORD_KEYS: Final[tuple[str, ...]] = (
    "record",
    "run_date",
    "keys",
    "keys_measured",
    "keys_unmeasurable",
    "keys_not_eligible",
    "gate_refused_by_mismatch",
    "gate_replay_inconsistent",
    *(f"verdict_{token}" for token in VERDICTS),
    "ccxt_version",
)


def _is_bool(x: Any) -> bool:
    return isinstance(x, bool)


def _is_bool_or_absent(x: Any) -> bool:
    return isinstance(x, bool) or (isinstance(x, str) and x == FIELD_ABSENT)


def _is_count(x: Any) -> bool:
    return (
        isinstance(x, int)
        and not isinstance(x, bool)
        and x >= 0
        and x <= COUNT_MAX
    )


def _is_count_or_absent(x: Any) -> bool:
    if isinstance(x, str):
        return x == FIELD_ABSENT
    return (
        isinstance(x, int)
        and not isinstance(x, bool)
        and x >= 0
        and x <= COUNT_MAX
    )


def _is_deviation(x: Any) -> bool:
    """``field-absent``, ``out_of_range``, or a finite float that is its own 3-significant-figure
    rounding with |x| <= ``DEVIATION_MAX`` and never ``-0.0``."""
    if isinstance(x, str):
        return x in (FIELD_ABSENT, OUT_OF_RANGE)
    return (
        isinstance(x, float)
        and math.isfinite(x)
        and abs(x) <= DEVIATION_MAX
        and float(f"{x:.3g}") == x
        and not (x == 0.0 and math.copysign(1.0, x) < 0)
    )


def _is_str_matching(pattern: re.Pattern[str]) -> Callable[[Any], bool]:
    return lambda x: isinstance(x, str) and pattern.match(x) is not None


def _is_one_of(allowed: Sequence[str]) -> Callable[[Any], bool]:
    return lambda x: isinstance(x, str) and x in allowed


def _is_token_or_absent(allowed: Sequence[str]) -> Callable[[Any], bool]:
    return _is_one_of((*allowed, FIELD_ABSENT))


_KEY_VALIDATORS: dict[str, Callable[[Any], bool]] = {
    "record": _is_one_of(("key",)),
    "key": _is_str_matching(_LABEL_RE),
    "run_date": _is_str_matching(_DATE_RE),
    "measured": _is_bool,
    "unmeasurable_reason": _is_one_of(KEY_UNMEASURABLE_REASONS),
    "failure_class": _is_one_of(FAILURE_CLASSES),
    "tier_read": _is_token_or_absent(READ_STATES),
    "collateral_info_read": _is_token_or_absent(READ_STATES),
    "gate_outcome": _is_token_or_absent(GATE_OUTCOMES),
    "gate_mismatch": _is_bool_or_absent,
    "gate_replay_consistent": _is_bool_or_absent,
    "uta2": _is_bool_or_absent,
    "margin_mode": _is_token_or_absent(MARGIN_MODES),
    "borrow_present": _is_bool_or_absent,
    "coins_stable": _is_count_or_absent,
    "coins_btc": _is_count_or_absent,
    "coins_other_non_stable": _is_count_or_absent,
    "coin_codes_join": _is_bool_or_absent,
    "our_wallet_unpriced": _is_bool_or_absent,
    "btc_collateral_switch": _is_bool_or_absent,
    "btc_margin_collateral": _is_bool_or_absent,
    "other_non_stable_all_collateral_on": _is_bool_or_absent,
    "stable_all_collateral_on": _is_bool_or_absent,
    "non_stable_collateral_off": _is_count_or_absent,
    "collateral_flags_match_info": _is_bool_or_absent,
    "twb_vs_ours_all": _is_deviation,
    "twb_vs_ours_collateral": _is_deviation,
    "twb_vs_usd_sum": _is_deviation,
    "usd_sum_vs_total_equity": _is_deviation,
    "usd_sum_plus_perp_upl_vs_total_equity": _is_deviation,
    "basis_dev_stable": _is_deviation,
    "basis_dev_btc": _is_deviation,
    "basis_dev_other_non_stable": _is_deviation,
    "implied_haircut_non_stable": _is_deviation,
    "tier_haircut_non_stable": _is_deviation,
    "implied_minus_tier_haircut": _is_deviation,
    "usd_value_tracks_tier": _is_bool_or_absent,
    "tmb_minus_twb_equals_perp_upl": _is_bool_or_absent,
    "equity_gap_not_perp_upl": _is_deviation,
    "equity_gap_over_equity": _is_deviation,
    "agrees_ours_all": _is_bool_or_absent,
    "agrees_usd_sum": _is_bool_or_absent,
    "agrees_excluding_off": _is_bool_or_absent,
    "agrees_tiered_all": _is_bool_or_absent,
    "agrees_tiered_excluding_off": _is_bool_or_absent,
    "verdict": _is_one_of(VERDICTS),
}

_SUMMARY_VALIDATORS: dict[str, Callable[[Any], bool]] = {
    "record": _is_one_of(("summary",)),
    "run_date": _is_str_matching(_DATE_RE),
    "ccxt_version": _is_str_matching(_CCXT_VERSION_RE),
}
for _name in SUMMARY_RECORD_KEYS:
    _SUMMARY_VALIDATORS.setdefault(_name, _is_count)

if set(_KEY_VALIDATORS) != set(KEY_RECORD_KEYS) or set(_SUMMARY_VALIDATORS) != set(
    SUMMARY_RECORD_KEYS
):  # pragma: no cover - a declaration error, caught at import
    raise RuntimeError("utamark_probe: a record vocabulary and its validators disagree")

#: The keys whose value is a deviation: Railway's attribute rendering drops a trailing ``.0``, so
#: ``revalidate_pasted_record`` turns an integer back into a float for exactly these.
_DEVIATION_KEYS: Final[frozenset[str]] = frozenset(
    name for name, check in _KEY_VALIDATORS.items() if check is _is_deviation
)


def _check_keys(path: str, got: Mapping[str, Any], want: Sequence[str]) -> None:
    extra = sorted(set(got) - set(want))
    missing = sorted(set(want) - set(got))
    if extra or missing:
        raise ValueError(f"{path}: keys differ from the whitelist extra={extra} missing={missing}")


def validate_record(record: Mapping[str, Any]) -> None:
    """Raise ``ValueError`` unless ``record`` is exactly the declared vocabulary.

    The message names the PATH of the offending entry and never its value: an unredacted
    venue string or amount must not leak through its own rejection."""
    if not isinstance(record, Mapping):
        raise ValueError("record: not a mapping")
    kind = record.get("record")
    if kind == "key":
        want, validators = KEY_RECORD_KEYS, _KEY_VALIDATORS
    elif kind == "summary":
        want, validators = SUMMARY_RECORD_KEYS, _SUMMARY_VALIDATORS
    else:
        raise ValueError("record.record: value outside the declared vocabulary")
    _check_keys("record", record, want)
    for key, check in validators.items():
        if not check(record[key]):
            raise ValueError(f"record.{key}: value outside the declared vocabulary")
    assert_sanitized(dict(record))


def emit_record(record: Mapping[str, Any]) -> str:
    """The ONLY path to stdout: validate, then serialize one compact JSON line."""
    validate_record(record)
    return json.dumps(record, sort_keys=True, separators=(",", ":"), allow_nan=False)


def revalidate_pasted_record(line: str) -> dict[str, Any]:
    """Parse one record line as the Railway log renders it and prove it still passes the emitter.

    Railway's attributes drop a trailing ``.0`` (a deviation of ``-1.0`` shows as ``-1``) and add a
    ``level`` attribute. Both are undone here, then ``validate_record`` decides: a line it refuses
    is never pasted into a tracked file. Returns the record."""
    parsed = json.loads(line)
    if not isinstance(parsed, dict):
        raise ValueError("record: not a mapping")
    parsed.pop("level", None)
    for name in _DEVIATION_KEYS:
        value = parsed.get(name)
        if isinstance(value, int) and not isinstance(value, bool):
            parsed[name] = float(value)
    validate_record(parsed)
    return parsed


# ---------------------------------------------------------------------------
# Small helpers.
# ---------------------------------------------------------------------------


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def bounded(x: float | str) -> float | str:
    """A deviation outside |x| <= ``DEVIATION_MAX`` prints as ``out_of_range``, never as a number."""
    if isinstance(x, float) and abs(x) > DEVIATION_MAX:
        return OUT_OF_RANGE
    return x


def deviation(a: float | None, b: float | None) -> float | str:
    """(a - b) / b to three significant figures, bounded; ``field-absent`` when either side is
    unread, b is 0 or the quotient is not finite. A deviation from 0, never a ratio near 1
    (``sig3(1.0004)`` would read 1.0)."""
    if a is None or b is None:
        return FIELD_ABSENT
    return bounded(ratio_or_absent(a - b, b))


def _raw_ratio(num: float | None, den: float | None) -> float | None:
    if num is None or den is None or den == 0:
        return None
    quotient = num / den
    return quotient if math.isfinite(quotient) else None


def _show(x: float | None) -> float | str:
    """An unrounded reading as a printable deviation."""
    if x is None:
        return FIELD_ABSENT
    return bounded(ratio_or_absent(x, 1.0))


def near(a: float, b: float) -> bool:
    """Two readings of one account are near when they differ by at most max(NEAR_ABS, NEAR_REL x
    |b|), on unrounded values."""
    return abs(a - b) <= max(NEAR_ABS, NEAR_REL * abs(b))


def _gate_tolerance(our_wallet: float) -> float:
    """The gate's own tolerance, from its own imported constants."""
    return max(_BYBIT_UPNL_TOLERANCE_USD, _BYBIT_UPNL_TOLERANCE_REL * abs(our_wallet))


# ---------------------------------------------------------------------------
# The read-only, counting, memoising view of an exchange client.
# ---------------------------------------------------------------------------


class UtaReadView(ReadOnlyRecordingExchange):
    """A GET-only, counted view that serves every read from a memo.

    The parent resolves the plain attributes, the pure helpers, the implicit GET methods and the
    closed read methods, and refuses every other name. This subclass adds (1) a memo keyed on the
    read and its arguments: the first outcome, a reply or an exception, is the only one the venue
    ever produces, and a later identical ask replays it (a failure is never retried), so the
    probe's reads and the replayed gate describe ONE snapshot; and (2) its own counted
    ``fetch_ticker``, which the parent does not resolve: without it ``_price_wallet_totals``
    would read every non-stable coin as unpriced."""

    def __init__(self, inner: Any, ceiling: int) -> None:
        super().__init__(inner, ceiling)
        self._memo: dict[tuple[str, str], tuple[bool, Any]] = {}

    async def _once(
        self,
        name: str,
        args: tuple[Any, ...],
        kwargs: Mapping[str, Any],
        call: Callable[[], Awaitable[Any]],
    ) -> Any:
        key = (name, json.dumps([list(args), dict(kwargs)], sort_keys=True, default=str))
        if key not in self._memo:
            try:
                self._memo[key] = (True, await call())
            except Exception as exc:  # noqa: BLE001 - a failure replays: no retry, no message read
                self._memo[key] = (False, exc)
        ok, value = self._memo[key]
        if ok:
            return value
        raise value

    def __getattr__(self, name: str) -> Any:
        if name.startswith("_"):
            raise AttributeError(name)
        resolved = super().__getattr__(name)
        if not inspect.iscoroutinefunction(resolved):
            return resolved  # a plain attribute or a pure helper of the client, uncounted

        async def _memoised(*args: Any, **kwargs: Any) -> Any:
            return await self._once(name, args, kwargs, lambda: resolved(*args, **kwargs))

        return _memoised

    async def fetch_ticker(self, symbol: str, params: Mapping[str, Any] | None = None) -> Any:
        async def _call() -> Any:
            if self.calls >= self.ceiling:
                self.ceiling_reached = True
                raise CallCeilingReached(self.ceiling)
            self.calls += 1
            if params:
                return await self._inner.fetch_ticker(symbol, dict(params))
            return await self._inner.fetch_ticker(symbol)

        return await self._once("fetch_ticker", (symbol,), dict(params or {}), _call)


# ---------------------------------------------------------------------------
# The snapshot, and the pure layer over it.
# ---------------------------------------------------------------------------


class UtaSnapshot(NamedTuple):
    """Everything one key's readings and verdict are computed from, taken once."""

    entry: Mapping[str, Any] | None  # balance["info"]["result"]["list"][0], the gate's own path
    account_info: Mapping[str, Any] | None  # the "result" of /v5/account/info, or None if unread
    collateral_info_rows: list[Mapping[str, Any]] | None
    collateral_info_read: str
    tier_rows: list[Mapping[str, Any]] | None
    tier_read: str
    totals: Mapping[str, Any]  # ccxt balance["total"]: walletBalance per coin
    totals_read: bool  # False when balance["total"] was missing or not a mapping: our wallet unread
    lasts: Mapping[str, float | None]  # held non-stable coin code -> our ticker last, or None
    ours_all: float
    ours_collateral: float
    unpriced: bool
    gate_outcome: str


class VerdictInputs(NamedTuple):
    """The numbers ``uta_verdict`` decides on, all already in memory and all printed."""

    measurable: bool
    has_non_stable: bool
    unpriced: bool
    any_off: bool
    tiers_known: bool
    twb: float | None
    ours_all: float
    flat: float | None
    excl: float | None
    tier_all: float | None
    excl_tier: float | None


class _Coin(NamedTuple):
    code: str
    cls: str
    w: float
    e: float | None
    u: float | None
    margin: bool | None
    switch: bool | None

    @property
    def uw(self) -> float | None:
        """Bybit's own price per unit times ``walletBalance``: the wallet-basis USD of the coin.
        ``usdValue`` is equity-basis (equity includes the coin's unrealised profit), while
        ``totalWalletBalance`` sums ``walletBalance``, so the verdict models need this and not
        the raw ``usdValue``. None when equity or ``usdValue`` is unread or equity is not > 0."""
        if self.u is None or self.e is None or self.e <= 0:
            return None
        return self.w * self.u / self.e

    @property
    def on(self) -> bool:
        return self.margin is True and self.switch is True

    @property
    def off(self) -> bool:
        return self.margin is False or self.switch is False


def coin_class(code: str) -> str:
    """The closed class of a coin code: ``stable`` by the shared rule, ``btc``, else
    ``other_non_stable``. No coin list of its own."""
    if is_stable_value(code):
        return "stable"
    if code == "BTC":
        return "btc"
    return "other_non_stable"


def _flag(value: Any) -> bool | None:
    """A JSON boolean as is; anything else is unknown, never false."""
    return value if isinstance(value, bool) else None


def _held_coins(entry: Mapping[str, Any] | None) -> list[_Coin] | None:
    """The held coins (finite ``walletBalance`` > 0, coded by the raw ``coin`` upper-cased, how
    the gate's dust rule joins), or None when the coin list is unreadable."""
    if entry is None:
        return None
    rows = entry.get("coin")
    if not isinstance(rows, list) or not all(isinstance(r, Mapping) for r in rows):
        return None
    held: list[_Coin] = []
    for row in rows:
        wallet = _finite_float(row.get("walletBalance"))
        if wallet is None or wallet <= 0:
            continue
        code = str(row.get("coin")).upper()
        held.append(
            _Coin(
                code=code,
                cls=coin_class(code),
                w=wallet,
                e=_finite_float(row.get("equity")),
                u=_finite_float(row.get("usdValue")),
                margin=_flag(row.get("marginCollateral")),
                switch=_flag(row.get("collateralSwitch")),
            )
        )
    return held


Bands = list[tuple[float, float, float]]


def _parse_bands(row: Mapping[str, Any]) -> Bands | None:
    """One tier row's bands as (minQty, maxQty, collateralRatio); maxQty ``""`` is infinity. None
    when the list is missing, empty or any band is unparseable."""
    raw = row.get("collateralRatioList")
    if not isinstance(raw, list) or not raw:
        return None
    bands: Bands = []
    for band in raw:
        if not isinstance(band, Mapping):
            return None
        low = _finite_float(band.get("minQty"))
        ratio = _finite_float(band.get("collateralRatio"))
        high_raw = band.get("maxQty")
        high = math.inf if high_raw == "" else _finite_float(high_raw)
        if low is None or high is None or ratio is None:
            return None
        bands.append((low, high, ratio))
    return bands


def _band_map(tier_rows: Sequence[Mapping[str, Any]] | None) -> dict[str, Bands]:
    out: dict[str, Bands] = {}
    for row in tier_rows or []:
        currency = row.get("currency")
        bands = _parse_bands(row)
        if isinstance(currency, str) and bands is not None:
            out[currency.upper()] = bands
    return out


def tier_weighted_qty(qty: float, bands: Bands) -> float:
    """f(q): each band's ratio applies to the quantity inside the band (marginally)."""
    return sum(max(0.0, min(qty, high) - low) * ratio for low, high, ratio in bands)


def _tier_weight(coin: _Coin, bands: Mapping[str, Bands]) -> float | None:
    """f(w) x uw / w for one coin: Bybit's own price carrying the tier ratio. A coin with no
    band list counts at ratio 1.0 (only the stable coins may have none)."""
    if coin.uw is None:
        return None
    coin_bands = bands.get(coin.code)
    weighted = tier_weighted_qty(coin.w, coin_bands) if coin_bands is not None else coin.w
    return weighted * coin.uw / coin.w


def uta_verdict(i: VerdictInputs) -> str:
    """The closed verdict token, first match wins, in this order. A pure function over numbers
    that are all printed, so a reader can overrule it without a re-run."""
    if not i.measurable or i.twb is None or i.flat is None or i.excl is None:
        return "unmeasured"
    if not i.has_non_stable:
        return "no_non_stable_coin"
    if i.unpriced:
        return "our_wallet_unpriced"
    tolerance = _gate_tolerance(i.ours_all)
    if abs(i.twb - i.ours_all) <= tolerance:
        return "agreement"
    tier_all, excl_tier = i.tier_all, i.excl_tier
    if i.any_off and near(i.twb, i.excl):
        if not i.tiers_known or (excl_tier is not None and near(i.excl, excl_tier)):
            return "collateral_switch_exclusion"
    if (
        i.any_off
        and i.tiers_known
        and excl_tier is not None
        and near(i.twb, excl_tier)
        and not near(i.excl, excl_tier)
    ):
        return "exclusion_and_haircut"
    if (
        not i.any_off
        and i.tiers_known
        and tier_all is not None
        and near(i.twb, tier_all)
        and not near(tier_all, i.flat)
    ):
        if abs(i.flat - i.ours_all) > max(NEAR_ABS, NEAR_REL * abs(i.ours_all)):
            return "haircut_and_index_basis"
        return "collateral_ratio_haircut"
    if near(i.twb, i.flat) and not near(i.flat, i.ours_all):
        return "index_basis"
    if not i.tiers_known and i.flat - i.twb > tolerance:
        return "tier_unread"
    return "unexplained"


def _sum_u(coins: Sequence[_Coin]) -> float:
    return sum(c.u for c in coins if c.u is not None)


def _sum_uw(coins: Sequence[_Coin]) -> float:
    return sum(c.uw for c in coins if c.uw is not None)


def _basis_dev(group: Sequence[_Coin], lasts: Mapping[str, float | None]) -> float | str:
    """Sum of usdValue against the sum of equity x our last over one class; ``field-absent`` for an
    empty class or any coin lacking equity, usdValue or a last."""
    if not group:
        return FIELD_ABSENT
    numerator = denominator = 0.0
    for coin in group:
        last = 1.0 if coin.cls == "stable" else lasts.get(coin.code)
        if coin.u is None or coin.e is None or last is None:
            return FIELD_ABSENT
        numerator += coin.u
        denominator += coin.e * last
    return deviation(numerator, denominator)


def _class_flag_on(group: Sequence[_Coin]) -> bool | str:
    """True when every held coin of the class is a collateral coin, False when any has a known
    false flag, ``field-absent`` for an empty class or an unknown flag."""
    if not group:
        return FIELD_ABSENT
    if any(c.margin is False or c.switch is False for c in group):
        return False
    if all(c.margin is True and c.switch is True for c in group):
        return True
    return FIELD_ABSENT


def _borrow_present(entry: Mapping[str, Any] | None) -> bool | str:
    if entry is None:
        return FIELD_ABSENT
    rows = entry.get("coin")
    if not isinstance(rows, list):
        return FIELD_ABSENT
    borrowed = False
    for row in rows:
        if not isinstance(row, Mapping):
            return FIELD_ABSENT
        amount = _finite_float(row.get("borrowAmount"))
        if amount is None:
            return FIELD_ABSENT
        if amount != 0.0:
            borrowed = True
    return borrowed


def _flags_match_info(
    coins: Sequence[_Coin] | None, rows: Sequence[Mapping[str, Any]] | None, read: str
) -> bool | str:
    """Whether every held coin's two wallet-balance flags equal the collateral-info row's."""
    if read != "ok" or rows is None or not coins:
        return FIELD_ABSENT
    by_currency = {str(r.get("currency")).upper(): r for r in rows}
    for coin in coins:
        info = by_currency.get(coin.code)
        if info is None:
            return FIELD_ABSENT
        info_margin, info_switch = _flag(info.get("marginCollateral")), _flag(info.get("collateralSwitch"))
        if None in (coin.margin, coin.switch, info_margin, info_switch):
            return FIELD_ABSENT
        if (coin.margin, coin.switch) != (info_margin, info_switch):
            return False
    return True


def _codes_join(totals: Mapping[str, Any], coins: Sequence[_Coin] | None) -> bool | str:
    if coins is None:
        return FIELD_ABSENT
    held_total: set[str] = set()
    for code, qty in totals.items():
        amount = _finite_float(qty)
        if amount is not None and amount > 0:
            held_total.add(str(code).upper())
    return held_total == {c.code for c in coins}


def components_from_snapshot(snap: UtaSnapshot) -> dict[str, Any]:
    """Every reading from ``tier_read`` to ``verdict`` (key-record positions 7 to 46), pure: the
    snapshot in, the printable components out. An unread input leaves its readings
    ``field-absent``, never 0."""
    entry = snap.entry
    twb = _finite_float(entry.get("totalWalletBalance")) if entry is not None else None
    total_equity = _finite_float(entry.get("totalEquity")) if entry is not None else None
    total_margin = _finite_float(entry.get("totalMarginBalance")) if entry is not None else None
    perp_upl = _finite_float(entry.get("totalPerpUPL")) if entry is not None else None
    coins = _held_coins(entry)
    # An unknown flag is neither on nor off: every reading that needs the collateral set is unread.
    flags_known = bool(coins) and all(c.margin is not None and c.switch is not None for c in coins or [])
    info = snap.account_info

    out: dict[str, Any] = {
        "tier_read": snap.tier_read,
        "collateral_info_read": snap.collateral_info_read,
        "gate_outcome": snap.gate_outcome,
        "our_wallet_unpriced": snap.unpriced,
        "uta2": _bybit_uta2_status(info.get("unifiedMarginStatus")) if info is not None else FIELD_ABSENT,
        "borrow_present": _borrow_present(entry),
        "coin_codes_join": _codes_join(snap.totals, coins) if snap.totals_read else FIELD_ABSENT,
        "collateral_flags_match_info": _flags_match_info(coins, snap.collateral_info_rows, snap.collateral_info_read),
    }
    if info is None:
        out["margin_mode"] = FIELD_ABSENT
    else:
        mode = info.get("marginMode")
        out["margin_mode"] = mode if mode in MARGIN_MODES[:3] else "other"

    # Gate comparison: only against a wallet with no unpriced coin (else our wallet is a known
    # undercount and the comparison is not a reading).
    comparable = twb is not None and not snap.unpriced and snap.totals_read
    gate_mismatch: bool | None = None
    if comparable and twb is not None:
        gate_mismatch = abs(twb - snap.ours_all) > _gate_tolerance(snap.ours_all)
    out["gate_mismatch"] = FIELD_ABSENT if gate_mismatch is None else gate_mismatch
    if snap.gate_outcome in ("wallet_unpriced", "uta_wallet_mismatch", "marked") and (
        snap.gate_outcome == "wallet_unpriced"
    ) != snap.unpriced:
        # The gate reached its pricing and judged it differently from the probe.
        out["gate_replay_consistent"] = False
    elif gate_mismatch is not None and snap.gate_outcome in ("uta_wallet_mismatch", "marked"):
        out["gate_replay_consistent"] = (snap.gate_outcome == "uta_wallet_mismatch") == gate_mismatch
    else:
        out["gate_replay_consistent"] = FIELD_ABSENT
    out["twb_vs_ours_all"] = deviation(twb, snap.ours_all) if comparable else FIELD_ABSENT
    out["twb_vs_ours_collateral"] = (
        deviation(twb, snap.ours_collateral) if comparable and flags_known else FIELD_ABSENT
    )
    out["agrees_ours_all"] = near(twb, snap.ours_all) if comparable and twb is not None else FIELD_ABSENT

    for cls in ("stable", "btc", "other_non_stable"):
        out[f"coins_{cls}"] = FIELD_ABSENT if coins is None else sum(1 for c in coins if c.cls == cls)

    group_stable = [c for c in coins or [] if c.cls == "stable"]
    group_btc = [c for c in coins or [] if c.cls == "btc"]
    group_other = [c for c in coins or [] if c.cls == "other_non_stable"]
    non_stable = group_btc + group_other
    out["btc_collateral_switch"] = group_btc[0].switch if group_btc and group_btc[0].switch is not None else FIELD_ABSENT
    out["btc_margin_collateral"] = group_btc[0].margin if group_btc and group_btc[0].margin is not None else FIELD_ABSENT
    out["other_non_stable_all_collateral_on"] = _class_flag_on(group_other)
    out["stable_all_collateral_on"] = _class_flag_on(group_stable)
    out["non_stable_collateral_off"] = (
        sum(1 for c in non_stable if c.off) if coins is not None and flags_known else FIELD_ABSENT
    )
    out["basis_dev_stable"] = _basis_dev(group_stable, snap.lasts)
    out["basis_dev_btc"] = _basis_dev(group_btc, snap.lasts)
    out["basis_dev_other_non_stable"] = _basis_dev(group_other, snap.lasts)

    # Models, in Bybit's own prices on the wallet basis (so basis is separated from haircut, and
    # open profit in a coin's equity is not mistaken for either).
    usd_known = bool(coins) and all(c.uw is not None for c in coins or [])
    on_coins = [c for c in coins or [] if c.on]
    flat = _sum_uw(coins or []) if usd_known else None
    excl = _sum_uw(on_coins) if usd_known and flags_known else None
    bands = _band_map(snap.tier_rows)
    tiers_known = (
        usd_known
        and snap.tier_read == "ok"
        and all(c.code in bands for c in non_stable if not c.off)  # an off coin has no tier row
    )
    # An off coin may have no tier row: the readings over ALL non-stable coins then are unread.
    bands_all = all(c.code in bands for c in non_stable)
    tier_all = excl_tier = None
    if usd_known and tiers_known:
        if bands_all:
            tier_all = sum(w for w in (_tier_weight(c, bands) for c in coins or []) if w is not None)
        if flags_known:
            excl_tier = sum(w for w in (_tier_weight(c, bands) for c in on_coins) if w is not None)

    # Q1's two equity readings use the raw usdValue (equity basis), as the question words them.
    raw_usd_sum = _sum_u(coins or []) if coins and all(c.u is not None for c in coins) else None
    out["twb_vs_usd_sum"] = deviation(twb, flat)
    out["usd_sum_vs_total_equity"] = deviation(raw_usd_sum, total_equity)
    out["usd_sum_plus_perp_upl_vs_total_equity"] = (
        deviation(raw_usd_sum + perp_upl, total_equity)
        if raw_usd_sum is not None and perp_upl is not None
        else FIELD_ABSENT
    )

    sum_non_stable = _sum_uw(non_stable)
    sum_stable = _sum_uw(group_stable)
    implied: float | None = None
    tier_hc: float | None = None
    if usd_known and non_stable:
        if twb is not None:
            implied = _raw_ratio(sum_non_stable - (twb - sum_stable), sum_non_stable)
        if tiers_known and bands_all:
            tiered_non_stable = sum(
                w for w in (_tier_weight(c, bands) for c in non_stable) if w is not None
            )
            tier_hc = _raw_ratio(sum_non_stable - tiered_non_stable, sum_non_stable)
    out["implied_haircut_non_stable"] = _show(implied)
    out["tier_haircut_non_stable"] = _show(tier_hc)
    out["implied_minus_tier_haircut"] = (
        _show(implied - tier_hc) if implied is not None and tier_hc is not None else FIELD_ABSENT
    )

    # A6: does the per-coin usdValue itself already carry the tier ratio?
    tracks: bool | str = FIELD_ABSENT
    if usd_known and non_stable and tiers_known and bands_all:
        priced = [snap.lasts.get(c.code) for c in non_stable]
        if all(p is not None for p in priced):
            expected = sum(
                tier_weighted_qty(c.w, bands[c.code]) * (p or 0.0) for c, p in zip(non_stable, priced)
            )
            tracks = near(sum_non_stable, expected)
    out["usd_value_tracks_tier"] = tracks

    out["tmb_minus_twb_equals_perp_upl"] = (
        near(total_margin - twb, perp_upl)
        if total_margin is not None and twb is not None and perp_upl is not None
        else FIELD_ABSENT
    )
    out["equity_gap_not_perp_upl"] = (
        _show(_raw_ratio(total_equity - twb - perp_upl, total_equity))
        if total_equity is not None and twb is not None and perp_upl is not None
        else FIELD_ABSENT
    )
    out["equity_gap_over_equity"] = (
        _show(_raw_ratio(total_equity - twb, total_equity))
        if total_equity is not None and twb is not None
        else FIELD_ABSENT
    )
    out["agrees_usd_sum"] = near(twb, flat) if twb is not None and flat is not None else FIELD_ABSENT
    out["agrees_excluding_off"] = near(twb, excl) if twb is not None and excl is not None else FIELD_ABSENT
    out["agrees_tiered_all"] = near(twb, tier_all) if twb is not None and tier_all is not None else FIELD_ABSENT
    out["agrees_tiered_excluding_off"] = (
        near(twb, excl_tier) if twb is not None and excl_tier is not None else FIELD_ABSENT
    )

    out["verdict"] = uta_verdict(
        VerdictInputs(
            measurable=twb is not None and usd_known and snap.totals_read,
            has_non_stable=bool(non_stable),
            unpriced=snap.unpriced,
            any_off=any(c.off for c in non_stable),
            tiers_known=tiers_known,
            twb=twb,
            ours_all=snap.ours_all,
            flat=flat,
            excl=excl,
            tier_all=tier_all,
            excl_tier=excl_tier,
        )
    )
    return out


# ---------------------------------------------------------------------------
# One key: the snapshot, then the gate replayed on it.
# ---------------------------------------------------------------------------


def _entry_of(balance: Any) -> Mapping[str, Any] | None:
    try:
        entries = balance["info"]["result"]["list"]
    except (KeyError, TypeError):
        return None
    if isinstance(entries, list) and entries and isinstance(entries[0], Mapping):
        return entries[0]
    return None


def _result_dict(reply: Any) -> Mapping[str, Any] | None:
    result = reply.get("result") if isinstance(reply, Mapping) else None
    return result if isinstance(result, Mapping) else None


def _result_rows(reply: Any) -> list[Mapping[str, Any]] | None:
    result = _result_dict(reply)
    rows = result.get("list") if result is not None else None
    if isinstance(rows, list) and all(isinstance(r, Mapping) for r in rows):
        return list(rows)
    return None


async def _optional_read(call: Callable[[], Awaitable[Any]]) -> tuple[str, list[Mapping[str, Any]] | None]:
    """One optional read as a closed state. A refusal is a permission or authentication refusal;
    every other exception (a 429 included), and a reply without ``result.list``, is ``failed``.
    Never read the exception text."""
    try:
        reply = await call()
    except (ccxt.PermissionDenied, ccxt.AuthenticationError):
        return "refused", None
    except Exception:  # noqa: BLE001 - the state is the reading; class and message are not printed
        return "failed", None
    rows = _result_rows(reply)
    if rows is None:
        return "failed", None
    return "ok", rows


async def _last_of(view: UtaReadView, code: str) -> float | None:
    """Our ticker last for one held non-stable coin: a memo hit after ``_price_wallet_totals``."""
    try:
        ticker = await view.fetch_ticker(f"{code}/USDT")
    except Exception:  # noqa: BLE001 - an unpriced coin reads None, never 0
        return None
    return usable_price(ticker.get("last")) if isinstance(ticker, dict) else None


async def take_snapshot(view: UtaReadView) -> UtaSnapshot:
    """The key's venue reads, each at most once, then the gate replayed on the same snapshot.

    A raise from the balance read propagates (the key is unmeasurable by class). The account
    info read is caught into an unread account. The two optional reads are caught into a read
    state. Our wallet is priced with the gate's own ``_price_wallet_totals`` (``RateLimitExceeded``
    propagates), over all coins and over the collateral-enabled coins only."""
    balance = await view.fetch_balance()
    try:
        account_info = _result_dict(await view.privateGetV5AccountInfo())
    except Exception:  # noqa: BLE001 - the account reads as unread; the gate replay gets the same failure
        account_info = None
    collateral_read, collateral_rows = await _optional_read(view.privateGetV5AccountCollateralInfo)
    tier_read, tier_rows = await _optional_read(view.publicGetV5SpotMarginTradeCollateral)

    entry = _entry_of(balance)
    raw_totals = balance.get("total") if isinstance(balance, Mapping) else None
    totals: dict[Any, Any] = dict(raw_totals) if isinstance(raw_totals, Mapping) else {}

    ours_all, unpriced_set = await _price_wallet_totals(view, totals)
    _drop_bybit_dust_unpriced(unpriced_set, balance)  # the gate's own rule, on the same balance
    on_codes = {c.code for c in _held_coins(entry) or [] if c.on}
    collateral_totals = {code: qty for code, qty in totals.items() if str(code).upper() in on_codes}
    ours_collateral, _ = await _price_wallet_totals(view, collateral_totals)

    lasts: dict[str, float | None] = {}
    for code, qty in totals.items():
        amount = _finite_float(qty)
        upper = str(code).upper()
        if amount is None or amount <= 0 or is_stable_value(upper):
            continue
        lasts[upper] = await _last_of(view, upper)

    gate = await _read_bybit_uta_mark(view)
    gate_outcome = gate if isinstance(gate, str) else "marked"
    return UtaSnapshot(
        entry=entry,
        account_info=account_info,
        collateral_info_rows=collateral_rows,
        collateral_info_read=collateral_read,
        tier_rows=tier_rows,
        tier_read=tier_read,
        totals=totals,
        totals_read=isinstance(raw_totals, Mapping),
        lasts=lasts,
        ours_all=ours_all,
        ours_collateral=ours_collateral,
        unpriced=bool(unpriced_set),
        gate_outcome=gate_outcome,
    )


async def measure_key(view: UtaReadView) -> dict[str, Any]:
    """One key's readings: the snapshot, then every component computed from it."""
    snapshot = await take_snapshot(view)
    return components_from_snapshot(snapshot)


# ---------------------------------------------------------------------------
# Run layer.
# ---------------------------------------------------------------------------


def _key_record(label: str, run_date: str, **values: Any) -> dict[str, Any]:
    """A key record with every reading ``field-absent`` and ``measured`` false until given."""
    unknown = sorted(set(values) - set(KEY_RECORD_KEYS))
    if unknown:
        raise ValueError(f"_key_record: keys outside the whitelist {unknown}")
    defaults: dict[str, Any] = {key: FIELD_ABSENT for key in KEY_RECORD_KEYS}
    return {
        **defaults,
        "record": "key",
        "key": label,
        "run_date": run_date,
        "measured": False,
        "unmeasurable_reason": "none",
        "failure_class": "none",
        "verdict": "unmeasured",
        **values,
    }


def _unmeasured_record(
    label: str, run_date: str, exc: BaseException | None = None, reason: str | None = None
) -> dict[str, Any]:
    """The record of a key that was not measured: a closed reason and class, every reading
    ``field-absent``. No exception and no reason means the key is not eligible."""
    if reason is not None:
        return _key_record(label, run_date, unmeasurable_reason=reason)
    if exc is None:
        return _key_record(label, run_date, unmeasurable_reason="key_not_eligible")
    token, failure_class = failure_token(exc)
    return _key_record(label, run_date, unmeasurable_reason=token, failure_class=failure_class)


async def _read_one_key(key_row: Mapping[str, Any], kek: bytes) -> dict[str, Any]:
    """Decrypt, build the client and its view, measure within the key's bound, and close the
    client in every case. Raises on any failure; ``failure_token`` names it."""
    from services.encryption import decrypt_credentials
    from services.exchange import aclose_exchange
    from services.job_worker import _make_exchange_client

    client: Any = None
    try:
        api_key, api_secret, passphrase = decrypt_credentials(dict(key_row), kek)
        client = _make_exchange_client("bybit", api_key, api_secret, passphrase)
        view = UtaReadView(client, KEY_CALL_CEILING)
        values = await asyncio.wait_for(measure_key(view), READ_TIMEOUT_S)
        if view.ceiling_reached:
            # The gate and the pricing swallow a ceiling raise, so the flag is the only signal.
            raise CallCeilingReached(view.ceiling)
        return values
    finally:
        if client is not None:
            await aclose_exchange(client)


def summarize(records: Sequence[Mapping[str, Any]], run_date: str) -> dict[str, Any]:
    """Counts derived from the key records in code. ``keys`` counts every record printed;
    ``keys_unmeasurable`` counts the eligible keys the probe could not measure (a key the
    backfill does not derive is counted in ``keys_not_eligible`` only)."""
    measured = [r for r in records if r["measured"]]
    not_eligible = [r for r in records if r["unmeasurable_reason"] == "key_not_eligible"]
    summary: dict[str, Any] = {
        "record": "summary",
        "run_date": run_date,
        "keys": len(records),
        "keys_measured": len(measured),
        "keys_unmeasurable": len(records) - len(measured) - len(not_eligible),
        "keys_not_eligible": len(not_eligible),
        "gate_refused_by_mismatch": sum(1 for r in records if r["gate_outcome"] == "uta_wallet_mismatch"),
        "gate_replay_inconsistent": sum(1 for r in records if r["gate_replay_consistent"] is False),
        "ccxt_version": ccxt.__version__,
    }
    for token in VERDICTS:
        summary[f"verdict_{token}"] = sum(1 for r in measured if r["verdict"] == token)
    return summary


async def run() -> int:
    """Select the Bybit keys, measure each key the backfill derives, and print one JSON line per
    key and a summary."""
    from services.db import db_execute, get_supabase, rows
    from services.encryption import get_kek

    supabase = ReadOnlySupabase(get_supabase())

    def _load_keys() -> Any:
        return (
            supabase.table("api_keys")
            .select("*")
            .in_("exchange", ["bybit"])
            .order("created_at")
            .order("id")
            .execute()
        )

    key_rows = rows(await db_execute(_load_keys))
    if len(key_rows) > _MAX_KEYS:
        print("refused: more keys than the label can carry", file=sys.stderr)
        return EXIT_FAILED
    run_date = _utc_now().strftime("%Y-%m-%d")
    kek: bytes | None = None
    records: list[dict[str, Any]] = []
    for index, key_row in enumerate(key_rows, start=1):
        label = f"k{index}"
        if not eligible_key_predicate(key_row):
            record = _unmeasured_record(label, run_date)
        else:
            if kek is None:
                kek = get_kek()
            try:
                values = await _read_one_key(key_row, kek)
                # Measured means the gate's own refusal or mark was reproduced AND the verdict
                # had its inputs; any other gate token (balance_error, borrow_present, ...) or an
                # unmeasured verdict leaves the readings printed but counts the key unmeasurable.
                measured = values["verdict"] != "unmeasured" and values["gate_outcome"] in (
                    "uta_wallet_mismatch",
                    "marked",
                )
                record = _key_record(label, run_date, measured=measured, **values)
                if not measured:
                    print(f"{label} not measured: the gate replay did not reproduce a mark or the mismatch refusal", file=sys.stderr)
            except Exception as exc:  # noqa: BLE001 - mapped to a closed token; the message is never read
                print(f"{label} failed: {type(exc).__name__}", file=sys.stderr)
                record = _unmeasured_record(label, run_date, exc)
        try:
            line = emit_record(record)
        except ValueError as refused:
            # The one place an exception's text is printed: ``validate_record`` builds it from the
            # key path only, never from a value. The run goes on to the next key.
            print(f"{label} refused: {refused}", file=sys.stderr)
            record = _unmeasured_record(label, run_date, reason="record_refused")
            line = emit_record(record)
        records.append(record)
        print(line, flush=True)
    summary = summarize(records, run_date)
    print(emit_record(summary), flush=True)
    if summary["keys_measured"] == 0:
        # An empty key list, or only keys the backfill does not derive, measured nothing: that is
        # no evidence, not a pass.
        print("refused: no eligible key was measured", file=sys.stderr)
        return EXIT_FAILED
    return (
        EXIT_OK
        if summary["keys_unmeasurable"] == 0 and summary["gate_replay_inconsistent"] == 0
        else EXIT_FAILED
    )


def deploy_fingerprint() -> str:
    """One line naming the shape of the deployed probe: the two exit codes and the sizes of the
    key record, the summary record and the verdict vocabulary. The main session prints it on the
    worker and compares it with the line computed at the reviewed commit, so the worker is shown
    to run the reviewed code."""
    return " ".join(
        [
            "utamark",
            str(EXIT_OK),
            str(EXIT_FAILED),
            str(len(KEY_RECORD_KEYS)),
            str(len(SUMMARY_RECORD_KEYS)),
            str(len(VERDICTS)),
        ]
    )


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="UTAMARK read-only Bybit UTA wallet probe (takes no arguments)"
    )
    parser.parse_args(argv)
    logging.disable(logging.CRITICAL)
    try:
        return asyncio.run(run())
    except Exception as exc:  # noqa: BLE001 - the TYPE only; a message can carry an id
        print(f"failed: {type(exc).__name__}", file=sys.stderr)
        return EXIT_FAILED


if __name__ == "__main__":
    sys.exit(main())
