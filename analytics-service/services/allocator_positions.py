"""Allocator-side holdings ingestion (Phase 06, INGEST-03 / INGEST-04 / INGEST-05).

Dual-path CCXT fetch: fetch_balance() for spot + fetch_positions() for derivatives
(D-01). Idempotent upsert into allocator_holdings via (allocator_id, venue, symbol,
asof) unique index (INGEST-04).

Key design decisions (from plan 06-02 + VOICES-ACCEPTED.md):

* Spot-only pricing: we make ONE bulk fetch_tickers() call with the list of
  non-stablecoin assets. Stablecoins (USDT/USDC/BUSD/DAI/TUSD/USD) skip the
  ticker entirely with mark_price = 1.0 — lower API cost, no rate-limit bleed
  onto the strategy-side poll_positions for shared exchanges (RESEARCH §1).

* Derivative rows reuse services.positions.fetch_positions — the same shape
  the strategy-side worker produces — so the two pipelines stay aligned.

* Deribit spot is deferred, derivatives render (Phase 71 / DRB-09). Deribit is
  a derivatives-first venue; fetch_balance() on a derivatives-only account
  returns {'total': {}} which would silently emit zero spot rows. So for
  Deribit the spot side returns [] (deferred — no spot path) WITHOUT erroring,
  and the derivative side syncs normally so the allocator sees their Deribit
  positions. (Phase 71 lifted the former f3 Path-B DeribitNotSupportedError,
  which raised before fetch_balance and failed the whole sync — hiding the
  derivatives too.) Deribit spot ingestion (Path A) stays deferred.

* raw_payload cap — JSONB rows in allocator_holdings are capped at ~4KB
  via json.dumps length check; over-cap payloads are replaced with a
  truncated preview so the table stays indexable and a runaway CCXT
  response (huge `info` blob) can't blow up row size.

* Exception → sync_status mapping lives HERE (not in job_worker.py) so the
  handler's error-UX logic is co-located with the worker concern it serves
  and can be unit-tested without importing the whole job_worker stack. Retry
  DISPOSITION (permanent vs retryable) is the opposite: it belongs to
  ``job_worker.classify_exception`` and is consulted there at call time via
  ``_must_reach_handler_unwrapped`` — never re-listed here, because the two
  classifiers cover different sets and a hand-copied list silently drifts.
  The USER-VISIBLE half of the same decision is ``sync_error_copy``, which the
  handler's failure arms call at the write: the column's text is derived from
  the sync_status, never from the exception that produced it.

* Venue-capability dispatch (Phase 151 / AUM-02): ``fetch_allocator_holdings``
  branches on the venue STRING before any fetch, mirroring the construction
  chokepoint ``job_worker._make_exchange_client``. See that function's docstring
  for why the decision is made on the venue name and never on ``hasattr`` /
  ``isinstance``.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import time
from collections.abc import Sequence
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, ClassVar, Final, Literal, cast

import ccxt.async_support as ccxt
from supabase import Client

from services.account_unit import (
    AccountCurrencyBlank,
    AccountCurrencyMalformed,
    AccountCurrencyUnsupported,
    classify_account_currency,
)
from services.closed_sets import (
    EUR_PEGGED,
    MT5_DISABLED_DETAIL,
    NON_CCXT_VENUES,
    SFOX_DISABLED_DETAIL,
    STABLECOINS,
    mt5_enabled_server,
    sfox_enabled_server,
)
from services.db import db_execute, db_read_with_retry_sync
from services.mt5_client import (
    Mt5AccountMismatchError,
    Mt5ClientError,
    Mt5ServerMismatchError,
    Mt5SessionAbandoned,
    Mt5Session,
)
from services.mt5_validation import classify_mt5_login_error, is_mt5_login_refusal
from services.exchange import read_wallet_balance
from services.fx_rates import (
    FX_MAX_CARRY_DAYS,
    FxFixingsReadError,
    FxRate,
    read_eur_rates,
)
from services.native_price_sources import (
    PRICE_READ_ERRORS,
    load_unit_prices,
    price_input_for,
)
from services.native_to_usd import (
    latest_completed_close_day,
    price_live_balance_stamped,
)
from services.price_rule import is_stable_value, usable_price
# MT5CONC-02 — the ONE terminal-lock registry, imported from the leaf module
# plan 151-01 extracted it into. NEVER re-declare a terminal-lock dict here: a
# second registry hands out perfectly functional Locks while the derive job and
# this holdings read hold DIFFERENT ones for the same Wine terminal, so both
# enter its IPC region concurrently and every lock "works" (151-RESEARCH
# Pitfall 2). `_MT5_DERIVE_READ_TIMEOUT_S` is deliberately REUSED rather than
# given its own env knob: the holdings read (login → account_info) is strictly
# shorter than the derive read that bound was sized for, and a second knob
# would be a second thing to retune when the rpyc bound moves.
# ⚠️ 151 review E2, re-cut by WIZFORM-ABANDON / plan 153.5-03: a monkeypatch on
# THIS module only binds what THIS module reads. Since the holdings acquisition
# moved to `mt5_terminal_lease` (D-36 — only the lease has a release hook to bump
# the abandoned-session epoch from), `_mt5_terminal_lock_for` is a RE-EXPORT here
# that nothing in this file reads: the lease resolves it from
# `services.mt5_concurrency`, so a test that wants to intercept the LOCK must
# patch THAT module. The name is kept in the import because the ONE-registry
# identity pins (tests/test_mt5_concurrency.py, tests/test_allocator_positions_
# non_ccxt.py) assert it through this module's binding.
from services.mt5_concurrency import (
    _MT5_DERIVE_READ_TIMEOUT_S,
    _mt5_bounded_restart,
    _mt5_terminal_lock_for,
    Mt5GatewaySilentError,
    Mt5TerminalBusyError,
    Mt5TerminalLeaseUnavailableError,
    mt5_read_through_silence,
    mt5_terminal_lease,
)
from services.mt5_handover import SITE_HOLDINGS
from services.mt5_position_read import read_open_positions_once
from services.mt5_probe import assert_expected_server
from services.mt5_read import log_mt5_poll_server_verdict
from services.positions import fetch_positions, unit_code_or_none
from services.sfox_client import (
    SFOX_DEFAULT_RATE_INTERVAL_S,
    SFOX_REQUEST_TIMEOUT_S,
    SfoxApiError,
    SfoxClient,
)


logger = logging.getLogger("quantalyze.analytics.allocator_positions")

# B8b: STABLECOINS (the "treat as cash, mark at $1, skip the ticker fetch" set)
# is single-sourced from services.closed_sets so it can't fork from the equity-
# reconstruction copy. This unifies on the canonical set, which additionally
# treats FDUSD as cash here (the local copy historically omitted it) — FDUSD is
# a $1-pegged stablecoin, so marking it at 1.0 is strictly more correct than
# fetching an FDUSD/USDT ticker.
RAW_PAYLOAD_CAP_BYTES: int = 4096  # D-02 / ~4KB JSONB cap


# ---------------------------------------------------------------------------
# AUM-02 — worker-written sync_error copy is END-USER copy.
#
# Anything this module returns as a ``warning`` (or carries in an
# AllocatorHoldingsSyncTransientError) lands in ``api_keys.sync_error`` and is
# rendered VERBATIM in the browser by AllocatorSyncStatus — there is no
# frontend translation layer. So these strings follow the 151-UI-SPEC copy
# class: ONE sentence, "{what happened} — {what happens next or what to do}",
# joined by a U+2014 em dash, no jargon, and NEVER a Python type/method name or
# a raw exception string. The PROD defect this replaces was literally
# "'Mt5Session' object has no attribute 'fetch_balance'" shown to a user.
#
# Venue names render in product casing via _venue_display below. There is
# deliberately NO shared Python EXCHANGE_DISPLAY map to import (151-PATTERNS
# Correction 2 — the TS one has no Python counterpart, and inventing an
# exported one here would be a second source of truth for venue labels).
# ---------------------------------------------------------------------------
UNSUPPORTED_VENUE_NOTE = (
    "Holdings sync isn't supported for {venue} yet — this key was skipped."
)
MT5_NON_USD_NOTE = (
    "MT5 account currency is {ccy} — USD conversion isn't supported yet, so "
    "this account was skipped."
)
# 292 / FX-05 (P-5) -- the MT5 deposit currencies the poll values 1:1 as USD. EXACTLY
# USDT and USDC, the two the requirement names. EURR is NOT a member: a euro-pegged coin
# at $1.00 is the known wrong rate. DAI is NOT a member: FX-05 does not admit it. This is a
# named two-member set on purpose, never the external-flows stablecoin family
# (``USD_FAMILY``), which also holds EURR and DAI; ``test_par_valued_codes_are_exactly_the_requirement``
# pins it. Accepted limit: a depeg is invisible (the derive applies the same 1:1).
MT5_PAR_VALUED_CODES: Final[frozenset[str]] = frozenset({"USDT", "USDC"})
# 164.6.6.2.1 / D-17, D-09 -- end-user copy rendered VERBATIM in the browser, at most 60
# characters at its longest (``Sep 30``: 57). ``{day}`` is the MISSING close's day: the
# latest completed UTC day, never today's. Transient (the daily close lands later), so it
# rides ``complete_with_warnings`` and is never an ``error``. Only a formatted date is
# interpolated; no broker text and no amount ever reaches it.
MT5_NATIVE_UNPRICED_NOTE = "No BTC close stored for {day} yet; left out of holdings."
# Phase 291 (FX-02, A-4) -- the euro twin, under the same verbatim-copy rules: at most 60
# characters at its longest (two two-digit days, ``Sep 26`` to ``Sep 30``: 58). ``{day}`` is
# the latest completed UTC day and ``{start}`` is ``FX_MAX_CARRY_DAYS`` before it, the window
# in which no ECB fixing is stored. Only formatted dates are interpolated.
MT5_EUR_NATIVE_UNPRICED_NOTE = "No ECB fixing from {start} to {day}; left out of holdings."


class NativeUnpricedNote(str):
    """The ``MT5_NATIVE_UNPRICED_NOTE`` or ``MT5_EUR_NATIVE_UNPRICED_NOTE`` warning, typed
    (164.6.6.2.1 CR-01).

    A native-unit poll with no stored price for the latest completed day writes NO row
    (``allocator_holdings.value_usd`` is NOT NULL, and a zero would state a value no price
    backs), so the key's EARLIER row, priced at an older day, stays its latest. The
    poll handler must record that where the readers can trust it
    (``persist_native_unpriced_marker``). It decides that from this type and never from
    the words, which are end-user copy and get reworded. Still a ``str``: it is stored,
    compared and rendered exactly as before.
    """

    __slots__ = ()


class OkxPositionsUnreadNote(str):
    """Phase 292. The warning of an OKX poll that read the balances but not the positions. Its spot
    rows carry the open profit, so they do not fit beside position rows an earlier poll of the day
    stored. The poll handler decides on this type, never on the words (as ``NativeUnpricedNote``)."""

    __slots__ = ()


# 164.6.6.2.1 CR-01. The ``allocator_equity_derived.kind`` prefix of the poll's record that a
# native account's latest completed day was unpriced. The table is written by the service
# role only (its sole policy for writes is ``allocator_equity_derived_service_all``), so an
# owner cannot forge it; the owner may read it. Read by ``nativeUnpricedDay`` and
# ``fetchNativeUnpricedDays`` in ``src/lib/latest-holdings-per-key.ts``, which pins this
# literal in its own test.
NATIVE_UNPRICED_KIND_PREFIX = "native_unpriced:"


# 164.6.6.2.1 SFH-01 -- the closes READ failed, which is not "no close stored": the close may
# well be there. Names the real cause; transient, so the poll retries. At most 60 characters,
# like the unpriced note it must never be mistaken for.
MT5_BTC_CLOSES_UNREADABLE_NOTE = "Couldn't read BTC prices — sync will retry automatically."
# Phase 291 FX-03 -- the EUR rate READ failed, which is not "no fixing stored": the fixing may
# well be there. Same shape and limit as the BTC note above: rendered verbatim as the key's
# sync note, 60 characters or fewer; transient, so the poll retries instead of writing gaps.
EUR_RATES_UNREADABLE_NOTE = "Couldn't read EUR rates — sync will retry automatically."
MT5_UNREACHABLE_NOTE = "MT5 terminal unreachable — sync will retry automatically."
MT5_MISSING_ACCOUNT_REF_NOTE = (
    "MT5 holdings sync couldn't identify this account — sync will retry "
    "automatically."
)
# Review [1] — a flat/negative MT5 account is a MEASURED state, and one the
# allocator should be told about: their book just lost this account's balance.
MT5_NON_POSITIVE_EQUITY_NOTE = (
    "This MT5 account's equity is zero or negative — it's counted as $0 in "
    "your book."
)
SFOX_FETCH_FAILED_NOTE = (
    "Couldn't fetch balances from sFOX — sync will retry automatically."
)
SFOX_UNPRICED_ASSETS_NOTE = (
    "sFOX balances in {assets} can't be valued in USD yet — those balances "
    "were skipped."
)
# 151 review WR-03 — how many asset codes the note may NAME before it switches
# to "and N more". The point is the SENTENCE, not the inventory: the copy lands
# in a user-visible column rendered verbatim, and the asset codes come from the
# venue, so an unbounded join is both unreadable and a storage-poison surface.
_SFOX_MAX_NAMED_ASSETS = 6
# 151 review CR-03 — the ccxt DERIVATIVE arm's end-user copy. Before this the
# arm stamped ``str(exc)[:500]`` straight into api_keys.sync_error, which
# AllocatorSyncStatus renders VERBATIM: a KeyError/TypeError/ccxt parse failure
# inside fetch_positions reached the allocator as raw Python text. That is the
# very defect class this module's AUM-02 invariant above declares impossible,
# still live for binance/bybit/okx/deribit.
#
# SCOPE OF THIS CONSTANT, stated precisely (the earlier wording — "the exception
# text now lives ONLY in the log / Sentry chain" — was a claim about the WHOLE
# path, and this constant cannot make it): it covers the RETRYABLE derivative
# failure, the one case this arm turns into partial success. A failure the
# classifier calls PERMANENT is re-raised unwrapped (see
# ``_must_reach_handler_unwrapped``) and never reaches this line at all. What
# keeps THAT case's exception text out of the user-visible column is
# ``sync_error_copy`` below, at the write boundary in the handler — not this
# constant.
DERIVATIVE_FETCH_FAILED_NOTE = (
    "Couldn't read open positions from {venue} — spot balances synced and "
    "positions will retry automatically."
)
# Phase 292: the same failure when the day already holds a reading with positions, which is kept.
POSITIONS_UNREAD_EARLIER_KEPT_NOTE = (
    "Couldn't read open positions from {venue}. Today's earlier reading is kept and "
    "sync will retry automatically."
)
# Phase 167.2.1.1.1.1 (MARKSOURCE) D-02 / AUM-02 — the ccxt SPOT price-gap warning. A held
# non-stable asset whose ticker gave no usable ``last`` is stored as a named gap row
# (``mark_price`` 0.0, ``raw_payload["price_gap"]``), never as a measured $0, and the sync
# says so. It names no symbol, amount or venue text: ``api_keys.sync_error`` is rendered
# verbatim, and the asset codes come from the venue.
SPOT_PRICE_GAP_NOTE = "Couldn't read a price for some {venue} balances."
# 151 review E1 — the ccxt SPOT arm's end-user copy, the sibling
# DERIVATIVE_FETCH_FAILED_NOTE above was given and this arm was not. The spot
# fetch sat OUTSIDE any try: a malformed venue payload (KeyError('total'), a
# TypeError inside the ticker merge, any ccxt parse failure) propagated to the
# handler's generic ``except Exception``, whose ``classify_exception``
# fall-through stamps ``str(exc)[:500]`` into api_keys.sync_error — rendered
# VERBATIM by AllocatorSyncStatus. Same defect, same class, still live for
# binance/bybit/okx/deribit. Same scope caveat as the derivative note above: this
# constant covers the RETRYABLE spot failure only; a PERMANENT one is re-raised
# unwrapped and is kept out of the user-visible column by ``sync_error_copy``
# below. The spot side still FAILS the sync (partial success is a
# derivative-side-only contract), it just fails in English.
SPOT_FETCH_FAILED_NOTE = (
    "Couldn't read balances from {venue} — sync will retry automatically."
)
# Phase 167 / D-11 arm B — the SIGN-IN failure's end-user copy, and the ONE
# string behind both its raise site and its ``SYNC_ERROR_COPY_BY_STATUS`` row.
#
# ⛔ It deliberately PROMISES NO RETRY, and that is the whole point of the
# phase: the PROD defect this replaces sat on a founder's MT5 key for 17 days
# reading "MT5 terminal unreachable — sync will retry automatically", a
# sentence that named the wrong cause AND made a promise no later poll could
# keep, because nothing a retry does can guess a credential the owner changed.
# The remedy is named instead. ⚠️ It is NOT what the owner's pill renders —
# 167-UI-SPEC S1 specifies an AUTHORED TypeScript helper that ignores
# ``sync_error`` entirely. This string exists because ``sync_error`` has OTHER
# readers, so it has to stand on its own.
#
# ⭐ 167 WR-03 — the remedy is "update them", NOT "reconnect". On the owner's
# card, "Reconnect" names a control that re-runs the STORED credential — the
# very one this arm just failed to sign in with — so following the old wording
# literally could not fix the condition it described. The control that does
# fix it replaces the credential ("Update password" for MT5), so the copy names
# that action, venue-agnostically.
SIGN_IN_FAILED_NOTE = (
    "Couldn't sign in to {venue} with these credentials — update them to "
    "resume syncing."
)

# Phase 167 / D-11 arm B — the api_keys.sync_status value the sign-in arm
# writes, admitted by the CHECK constraint since migration 20260922120000
# (plan 03). Declared HERE and imported by ``services.job_worker`` rather than
# re-spelled at the write: a second spelling of a CHECK-constrained literal is
# a constraint violation waiting for a typo, and the violation would abort the
# very write that clears the UI's 'syncing' spinner.
SIGN_IN_FAILED_SYNC_STATUS = "sign_in_failed"

# Product casing for the venues this module names in copy. Kept LOCAL and
# private (see the note above): a small display helper, not a registry. Only
# codes whose product casing differs from ``.title()`` need an entry — "binance"
# / "bybit" / "deribit" render correctly from the fallback.
_VENUE_DISPLAY: dict[str, str] = {"mt5": "MT5", "sfox": "sFOX", "okx": "OKX"}


def _venue_display(venue: str) -> str:
    """Render a venue code in product casing for END-USER copy.

    Falls back to title case for a venue with no registered label, so a future
    venue still produces readable copy ("testvenue" → "Testvenue") rather than
    a raw lowercase code.
    """
    return _VENUE_DISPLAY.get(venue, venue.title())


class AllocatorHoldingsSyncTransientError(Exception):
    """A genuine, RETRY-WORTHY venue transport failure during a holdings fetch.

    ``str(self)`` IS end-user copy: the job_worker handler has a DEDICATED
    ``except`` arm for this type that stamps the message verbatim into
    ``api_keys.sync_error`` with ``sync_status='error'`` and
    ``error_kind='transient'`` (so the job retries via the DB backoff).

    It exists so a venue-specific exception (``Mt5ClientError``,
    ``Mt5AccountMismatchError``, a future ``SfoxApiError``) can be converted to
    human copy INSIDE its venue branch and can never reach the handler's generic
    ``except Exception`` arm, whose ``classify_exception`` fall-through stamps
    ``str(exc)`` — the exact arm that put a raw Python AttributeError in front of
    three founder accounts (AUM-02).

    Callers MUST pass a fixed copy constant, never an interpolated exception.

    ⭐ 167 WR-05 — the exception CARRIES what the handler writes. The worker's
    ONE arm for this type (and its subclass) reads ``sync_status`` and
    ``error_kind`` off the instance, so a subclass that changes the status or
    the job disposition declares it here rather than through a second,
    order-sensitive ``except`` arm that duplicates the write.
    """

    #: The ``api_keys.sync_status`` value the handler writes for this failure.
    sync_status: ClassVar[str] = "error"
    #: The ``compute_jobs`` disposition the handler returns. ``transient`` sends
    #: the job up the DB backoff ladder, the right answer for a transport blip.
    error_kind: ClassVar[Literal["transient", "permanent"]] = "transient"


class AllocatorHoldingsTerminalWaitError(AllocatorHoldingsSyncTransientError):
    """The poll could not use the shared MT5 terminal: another job held it, or its
    gateway stayed silent (Phase 307 D-07, D-08). Nothing was measured about the
    account. The handler defers the job without spending an attempt; a job too old to
    be deferred again fails exactly like the parent."""


#: Phase 307 D-05/D-08 — the poll's own time plan inside its 180 s handler limit
#: (``TIMEOUT_PER_KIND["poll_allocator_positions"]``, which ``job_worker`` owns and this
#: module cannot import; ``tests/test_mt5_gateway_silence.py`` pins the margin). The
#: terminal part must end by the first number, and at most the second is spent queueing.
_MT5_HOLDINGS_TIME_LIMIT_S: Final[float] = 160.0
_MT5_HOLDINGS_LEASE_WAIT_S: Final[float] = 90.0


class AllocatorHoldingsSignInFailedError(AllocatorHoldingsSyncTransientError):
    """A venue SIGN-IN that was attempted and did not succeed (D-11 arm B).

    VENUE-NEUTRAL by construction: it names no venue, carries no venue-specific
    field, and any venue arm may raise it. The venue reaches the copy through
    ``{venue}`` interpolation at the raise site, exactly like every sibling
    note.

    ⭐ **The two honesty levels, and why they must not be collapsed.** This
    type is the LESS confident of two claims the holdings path can make about a
    credential:

      * ``revoked`` — the VENUE ASSERTED the rejection. ccxt's
        ``AuthenticationError`` / ``PermissionDenied`` are exactly that, and
        ``_map_exception_to_sync_status`` keeps sending them there with copy
        that says the venue rejected the credentials. A confident claim the
        venue itself made stays confident; ⛔ do NOT re-route it here.
      * ``sign_in_failed`` (this type) — WE could not sign in and cannot say
        why. The measured case is an MT5 login that returns an opaque False:
        a wrong investor password and a wrong server are indistinguishable at
        that boundary, so naming a cause would be a guess.

    SUBCLASS of ``AllocatorHoldingsSyncTransientError`` so it shares the
    parent's handler arm and its copy contract: ``str(self)`` IS end-user copy.
    It differs in two declared ways, both below.

    ⭐ 167 WR-04 (orchestrator decision under the founder's standing
    instruction) — the job disposition is ``permanent``, NOT the parent's
    ``transient``. A transient disposition sent the job up the full 30s → 6h
    backoff ladder, and every rung re-ran ``login()`` with the SAME stored
    password against the ONE shared MT5 terminal. D-08 names exactly that as
    the harm: repeated validate attempts against that terminal are the
    operation implicated in wedging and account eviction (164.6.5 / 164.6.6).
    The ladder bought nothing a later check does not already give: the daily
    ``enqueue_poll_allocator_positions_for_all_keys`` cron re-enqueues every
    active key that is not ``revoked`` (``sign_in_failed`` included), so a
    rotated credential is still re-checked ONCE PER DAY, and ``rotate-secret``
    resets the key to ``idle`` with fresh ciphertext. ⚠️ Only a login-stage
    refusal reaches this type (CR-01), so a transport fault never loses its
    retry ladder here.

    ⭐ 167 WR-05 — the difference is DECLARED on the class (``sync_status``
    below), and ``run_poll_allocator_positions_job`` has ONE arm for the parent
    that reads it off the instance. The first version gave this type its own
    ``except`` arm, a line-for-line copy of the parent's, which made the arm
    ORDER load-bearing and its failure SILENT (an arm below the parent's is
    dead code, and every sign-in failure reverts to ``error``). With one arm
    there is no order to get wrong. The behavioural pin in
    tests/test_allocator_positions.py still drives the real handler.
    """

    sync_status: ClassVar[str] = SIGN_IN_FAILED_SYNC_STATUS
    error_kind: ClassVar[Literal["transient", "permanent"]] = "permanent"


def _extract_bybit_unified_walletbalances(info: dict[str, Any]) -> dict[str, float]:
    """Extract per-coin `walletBalance` from a Bybit V5 unified-account
    `info` payload.

    Bybit Unified Trading Account (UTA) quirk: when an allocator has
    funds locked as derivative collateral, the raw V5 response sets
    `availableToWithdraw: ""` (empty string) on each coin. In the
    pinned ccxt 4.5.88 `bybit.parse_balance`, `total` is set from this same
    `walletBalance`, and an empty `availableToWithdraw` changes `free`, not
    `total`. The merge in `_fetch_spot_rows` therefore stays as a defensive
    fallback that reads the same figure ccxt does, so a collateral-backed
    unified account cannot drop out of the Holdings panel if ccxt's parsing
    ever changes.

    The raw V5 payload at
    `info["result"]["list"][N]["coin"][*]["walletBalance"]` is the
    truthful number we want — it's the asset balance the allocator
    actually holds, before unrealised PnL. We extract it directly and
    let the existing pricing path (stablecoin shortcut + fetch_tickers
    for non-stables) value it.

    Returns `{}` on any parse failure (missing keys, non-iterable
    payload, unparseable floats) so the caller can fall through to
    CCXT's parsed `total` dict without crashing the whole sync.
    """
    try:
        accounts = info.get("result", {}).get("list", []) or []
        if not accounts:
            return {}
        # Prefer the UNIFIED account row when multiple are present
        # (sub-account API keys can surface CONTRACT / FUND rows too).
        unified = next(
            (row for row in accounts if row.get("accountType") == "UNIFIED"),
            accounts[0],
        )
        out: dict[str, float] = {}
        for c in unified.get("coin", []) or []:
            symbol = c.get("coin")
            raw_wb = c.get("walletBalance")
            if not symbol or raw_wb in (None, ""):
                continue
            try:
                qty = float(raw_wb)
            except (TypeError, ValueError):
                continue
            if qty > 0:
                out[symbol] = qty
        return out
    except Exception:  # noqa: BLE001
        return {}


def _extract_okx_cash_balances(info: dict[str, Any]) -> dict[str, float]:
    """Extract per-currency wallet ``cashBal`` from an OKX ``/api/v5/account/balance``
    payload (``info["data"][0]["details"][*]``).

    MARKSOURCE R-1 / D-01 (167.2.1.1.1.1 plan 04). ccxt's ``okx.parse_trading_balance``
    sets each currency's ``total`` to OKX's ``eq``, and ``eq = cashBal + upl`` (verified
    in ``tests/cassettes/okx/happy.yaml``). The derivative rows already carry ``upl`` as
    ``unrealized_pnl_usd``, so a spot quantity read from ``eq`` counted the open profit
    twice in the Holdings USDT row and the AUM. ``cashBal`` is the wallet before open
    profit, the same figure ``_extract_bybit_unified_walletbalances`` reads for Bybit.

    Returns ``{}`` on any parse failure so the caller falls through to ccxt's parsed
    ``total`` without crashing the whole sync. A currency whose ``cashBal`` is missing,
    empty, unparseable or not finite is left out (the caller keeps ccxt's total for it).
    Zero and negative balances ARE returned: a zero ``cashBal`` beside a positive ``eq``
    means the whole figure is open profit, which the derivative row already carries.
    """
    try:
        data = info.get("data") or []
        if not data:
            return {}
        details = data[0].get("details") or []
        out: dict[str, float] = {}
        for entry in details:
            ccy = entry.get("ccy")
            raw = entry.get("cashBal")
            if not ccy or raw in (None, ""):
                continue
            try:
                qty = float(raw)
            except (TypeError, ValueError):
                continue
            if math.isfinite(qty):
                out[ccy] = qty
        return out
    except Exception as exc:  # noqa: BLE001
        # Review SF-M3 — a parse failure must be told apart from a missing field.
        logger.warning(
            "_extract_okx_cash_balances: could not parse the okx balance payload (%s)",
            type(exc).__name__,
        )
        return {}


def _cap_raw_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Truncate a raw_payload JSON dict to fit the ~4KB JSONB cap.

    If the serialized payload exceeds RAW_PAYLOAD_CAP_BYTES, return a
    replacement dict {'truncated': True, 'preview': str[:3900]} so the
    row still persists and the operator can see the first ~4KB of the
    original in the admin UI. default=str handles Decimal/datetime.
    """
    encoded = json.dumps(payload, default=str)
    if len(encoded) <= RAW_PAYLOAD_CAP_BYTES:
        return payload
    return {"truncated": True, "preview": encoded[:3900]}


def _must_reach_handler_unwrapped(exc: Exception) -> bool:
    """True when ``exc`` must reach the job_worker handler AS ITSELF, i.e. must
    NOT be converted into ``AllocatorHoldingsSyncTransientError`` copy.

    Two, and only two, reasons:

    1. **``job_worker.classify_exception`` calls it PERMANENT.** That function
       — not this module, and not ``_map_exception_to_sync_status`` below — is
       THE AUTHORITY on retry disposition, so it is CONSULTED here rather than
       mirrored. A hand-copied allow-list is what broke this: the first version
       of the wrapper listed the three types ``_map_exception_to_sync_status``
       names, which is a DIFFERENT classifier with a different set, so two
       permanent failures were downgraded to transient — an egress GEO-BLOCK
       (``is_geo_blocked`` intercepts it before the ccxt hierarchy, and Binance
       delivers it as ``ExchangeNotAvailable``, outside any ccxt allow-list)
       and ``ccxt.BadRequest``. Downgrading either buys the full 30s→6h retry
       ladder plus the daily cron re-enqueue against a host that will never
       answer, under the copy "sync will retry automatically" — a promise that
       cannot be kept. The handler's transient arm returns the exception's
       declared ``error_kind`` (``transient`` for the parent type) and never
       re-reads the ``__cause__`` chain, so a downgrade here is FINAL.
    2. **``ccxt.RateLimitExceeded``**, which the classifier calls transient but
       the handler has a DEDICATED arm for (``_stamp_429`` + the per-exchange
       cooldown shared with strategy-side ``poll_positions``). Swallowing it
       would skip the stamp entirely.

    ``services.job_worker`` is imported INSIDE the function, mirroring the way
    job_worker imports this module: the import graph stays acyclic and this
    module still imports (and unit-tests) without the worker stack. A failure
    to classify — including a rogue ``__str__`` raising inside the classifier —
    returns False, so the caller falls back to fixed end-user copy. Losing the
    diagnosis to the log is strictly better than losing the copy guarantee.
    """
    if isinstance(exc, ccxt.RateLimitExceeded):
        return True
    try:
        from services.job_worker import classify_exception

        kind, _ = classify_exception(exc)
    except Exception:  # noqa: BLE001 - never let classification break the copy path
        # 167 SFH-L1 — ERROR, not WARNING. The classifier raising is a defect in
        # OUR code, and its fallback decides the retry disposition: a permanent
        # failure lost here is retried for good under a retry-promising note.
        # That has to reach Sentry rather than sit at a level nobody alerts on.
        logger.error(
            "fetch_allocator_holdings: could not classify %s — treating it as "
            "retryable and surfacing end-user copy",
            type(exc).__name__,
            exc_info=True,
        )
        return False
    return kind == "permanent"


def _map_exception_to_sync_status(exc: Exception) -> str:
    """INGEST-05 / D-07: map a CCXT exception to the api_keys.sync_status value.

    Table:
      AuthenticationError / PermissionDenied  → 'revoked'
      RateLimitExceeded                       → 'rate_limited'
      everything else (Network, ExchangeNotAvailable,
        generic Exception, ...)               → 'error'

    ⛔ Phase 167 / D-11 arm B did NOT touch the 'revoked' row, and that is a
    decision rather than an omission. A ccxt ``AuthenticationError`` is the
    VENUE ASSERTING that it rejected the credentials — a confident claim the
    venue itself made — so it keeps the confident status and the copy that
    names it. ``sign_in_failed`` is the LESS confident sibling, for the arm
    where a login was attempted, did not succeed, and the boundary cannot say
    why (see ``AllocatorHoldingsSignInFailedError``). Collapsing the two would
    re-introduce the false permanent blame 164.5.4 removed; it does not reach
    this function at all, because the sign-in arms raise a typed exception
    that carries its own ``sync_status`` to the handler.
    """
    if isinstance(exc, (ccxt.AuthenticationError, ccxt.PermissionDenied)):
        return "revoked"
    if isinstance(exc, ccxt.RateLimitExceeded):
        return "rate_limited"
    return "error"


# ---------------------------------------------------------------------------
# AUM-02 — the sync_error WRITE-BOUNDARY copy.
#
# Converting each venue exception to copy inside its own branch (above) is
# necessary but NOT sufficient, and the gap is what re-opened this defect:
# ``fetch_allocator_holdings`` deliberately re-raises anything
# ``classify_exception`` calls PERMANENT (``_must_reach_handler_unwrapped``) so
# the retry disposition survives — and that exception lands in
# ``run_poll_allocator_positions_job``'s generic ``except Exception``, whose
# ``classify_exception`` fall-through returns ``str(exc)[:500]``. Written into
# ``api_keys.sync_error`` that is raw Python (or venue JSON) in front of a user:
# ``binance {"code":-1121,"msg":"Invalid symbol."}``.
#
# The fix is at the WRITE, not in the raise. The handler's failure arms derive
# the column's text from the ``sync_status`` they are about to write and from
# the venue — the two things they legitimately know — so there is no parameter
# through which an exception string can travel. Structural on purpose: the
# alternative (another list of exception types kept in step by hand) is exactly
# how the regression this replaces happened. The diagnosis is NOT lost: the
# classifier's sanitized text still goes to ``compute_jobs.last_error`` via
# DispatchResult, to the ``allocator.holdings.sync_failed`` audit metadata, and
# to the log / Sentry chain — all operator surfaces, none of them rendered to
# the key's owner.
#
# Keys are the ``_map_exception_to_sync_status`` outputs; an unknown status
# falls back to the generic 'error' sentence rather than raising, because a
# KeyError here would abort the very write that clears the UI's 'syncing'
# spinner.
# ---------------------------------------------------------------------------
SYNC_ERROR_COPY_BY_STATUS: dict[str, str] = {
    "revoked": (
        "{venue} rejected these API credentials — reconnect the key to resume "
        "syncing."
    ),
    "rate_limited": (
        "{venue} is rate-limiting us — sync will retry automatically."
    ),
    # Deliberately promises nothing about retrying: this arm covers both a
    # permanent failure (the job will NOT retry) and a retryable one, and the
    # one thing true in both is what the allocator is looking at right now.
    "error": (
        "Couldn't sync holdings from {venue} — the balances shown are from the "
        "last successful sync."
    ),
    # ⛔ Phase 167 / D-11 arm B — THIS ROW IS NOT OPTIONAL, and its absence is
    # SILENT. ``sync_error_copy`` below answers an unknown status with
    # ``SYNC_ERROR_COPY_BY_STATUS["error"]``, so a status written WITHOUT its
    # row renders "Couldn't sync holdings from {venue}" — a sentence claiming
    # we could not REACH the venue, for a credential the venue actively
    # refused. Keyed by the module's own status constant rather than a second
    # spelling of the literal. Pinned by a FALLBACK-SPECIFIC case and by a
    # roster case over every status this module can write; ⛔ a case that only
    # asserts the key exists cannot fail the way the fallback fails.
    SIGN_IN_FAILED_SYNC_STATUS: SIGN_IN_FAILED_NOTE,
}


def sync_error_copy(sync_status: str, venue: str) -> str:
    """The ONLY value a worker FAILURE arm may write to ``api_keys.sync_error``.

    Takes a sync_status and a venue — never an exception, and never a string
    derived from one. See the block comment above for why the guarantee is made
    by the signature rather than by vetting what callers pass.
    """
    template = SYNC_ERROR_COPY_BY_STATUS.get(
        sync_status, SYNC_ERROR_COPY_BY_STATUS["error"]
    )
    return template.format(venue=_venue_display(venue))


async def _fetch_spot_rows(
    exchange_name: str, exchange: Any, okx_cash_bal: bool = True
) -> list[dict[str, Any]]:
    """Build spot allocator_holdings rows from fetch_balance() + bulk fetch_tickers().

    Deribit: spot is deferred (Phase 71). Return [] BEFORE any network call —
    the Unified CCXT shape for Deribit derivatives-only accounts returns
    {'total': {}}, which would silently emit zero spot rows, and Deribit spot
    ingestion (Path A) is out of scope. The derivative side still syncs, so the
    allocator sees their Deribit positions.

    Stable-value assets (``price_rule.is_stable_value``: STABLECOINS plus
    STABLECOIN_SPLIT_SUFFIXES, the rule the reconstruct anchor applies) get
    mark_price=1.0 without a ticker call.

    Euro-pegged assets (``closed_sets.EUR_PEGGED``: EUR, EURC, EURI; 291 FX-03) are
    valued at the ECB EUR rate ``fx_rates.read_eur_rates`` gives the latest completed UTC
    day (1 EURC = 1 EURI = 1 EUR), read ONCE per poll and only when such an asset is held,
    never at $1 and never at the venue ticker, which is not requested for them. The row
    stores ``raw_payload["price_basis"] = {unit, rate, fixing_day}`` with the fixing's own
    date. A day with no fixing within ``FX_MAX_CARRY_DAYS`` is the named gap below; a failed
    read raises ``AllocatorHoldingsSyncTransientError(EUR_RATES_UNREADABLE_NOTE)``.

    Any other asset whose ticker gives no usable ``last`` is a NAMED GAP row
    (MARKSOURCE D-02), never a measured $0: ``mark_price`` 0.0, ``value_usd`` 0.0 and
    ``raw_payload["price_gap"] = True``. The columns are NOT NULL, and ``mark_price
    <= 0`` is exactly the gap ``holding_marks`` already skips. Every gap is written
    whatever its size (D-06): whether it is dust is decided in the refresh, which holds
    one account's rows together (plan 12), and the Holdings tab labels it unpriced
    (D-07, plans 09 and 11).

    ``okx_cash_bal`` is False only when the OKX derivative read failed: the open profit is
    then in no derivative row, so the spot rows keep ccxt's ``eq`` and carry it (review
    WR-01).
    """
    # Deribit — spot deferred (no spot path). Skip gracefully; derivatives sync.
    if getattr(exchange, "id", None) == "deribit":
        return []

    balance = await read_wallet_balance(exchange)
    totals = balance.get("total") or {}

    # Bybit Unified Trading Account fallback (2026-05-20): for UTA users
    # whose funds are locked as derivative collateral, the V5 payload sets
    # `availableToWithdraw: ""`. (Phase 167.2.1.1: in the pinned ccxt 4.5.88
    # `bybit.parse_balance` that changes `free`, not `total`, which comes from
    # the same `walletBalance`; the merge below is a defensive fallback.)
    # Read the raw `walletBalance` per coin
    # from `info` and merge it OVER CCXT's parsed totals so the actual
    # collateral surfaces as a spot holding. Without this, an allocator
    # with $200k USDT backing their Bybit perp positions sees zero
    # Bybit spot rows in the Holdings panel even though the unified
    # account is fully funded.
    if getattr(exchange, "id", None) == "bybit":
        raw_wbs = _extract_bybit_unified_walletbalances(balance.get("info") or {})
        if raw_wbs:
            # Merge: raw walletBalance wins when CCXT's parsed total is
            # 0 / missing, but never drops a non-zero CCXT total (defensive
            # against shape drift in either direction).
            merged = dict(totals)
            for asset, qty in raw_wbs.items():
                existing = merged.get(asset)
                if existing is None or float(existing or 0) <= 0:
                    merged[asset] = qty
            totals = merged

    # OKX (MARKSOURCE R-1, D-01): ccxt's ``total`` is OKX's ``eq`` (= ``cashBal + upl``),
    # so it already contains the open profit the derivative rows carry as
    # ``unrealized_pnl_usd``. Take the wallet ``cashBal`` instead, as an OVERRIDE and not
    # the Bybit-style fill: ``eq`` is non-zero, so a fill would never fire. The reconstruct
    # anchor and the NAVMTM mark keep reading ``totalEq``, which is the venue's equity.
    if getattr(exchange, "id", None) == "okx" and okx_cash_bal:
        cash_balances = _extract_okx_cash_balances(balance.get("info") or {})
        overridden = dict(totals)
        # Review SF-M3 — only currencies ccxt already reports: OKX's raw ``ccy`` can differ
        # from ccxt's common code (AE vs AET), and a raw code would add a phantom row.
        overridden.update({a: q for a, q in cash_balances.items() if a in totals})
        left_on_eq = sum(
            1
            for asset, qty in totals.items()
            if asset not in cash_balances and qty is not None and float(qty) > 0
        )
        if left_on_eq:
            # ERROR, not warning: a currency left on ``eq`` is the open-profit double count
            # returning, and this module sends ERROR to Sentry (review SF-M3).
            logger.error(
                "fetch_allocator_holdings: %d okx currenc%s without a usable cashBal "
                "kept on ccxt's total (eq)",
                left_on_eq,
                "y" if left_on_eq == 1 else "ies",
            )
        totals = overridden

    non_zero = {
        asset: float(qty)
        for asset, qty in totals.items()
        if qty is not None and float(qty) > 0
    }
    if not non_zero:
        return []

    # FX-03: one EUR rate read per poll, only when a euro-pegged asset is held. A failed
    # read retries; it is never turned into gap rows (that would hide the outage).
    eur_rate: FxRate | None = None
    if any(asset in EUR_PEGGED for asset in non_zero):
        eur_day = latest_completed_close_day(_utc_now()).date()
        try:
            eur_rates = await read_eur_rates(eur_day, eur_day)
        except FxFixingsReadError as exc:
            if _must_reach_handler_unwrapped(exc):
                raise
            logger.warning(
                "fetch_allocator_holdings: EUR rates unreadable on %s (%s) -- "
                "retrying rather than writing price gaps",
                exchange_name,
                type(exc).__name__,
            )
            raise AllocatorHoldingsSyncTransientError(EUR_RATES_UNREADABLE_NOTE) from exc
        eur_rate = eur_rates.get(eur_day)

    # Bulk ticker fetch for non-stablecoin, non-euro assets only.
    need_tickers = [
        f"{asset}/USDT" for asset in non_zero
        if not is_stable_value(asset) and asset not in EUR_PEGGED
    ]
    tickers: dict[str, dict[str, Any]] = {}
    if need_tickers:
        try:
            tickers = await exchange.fetch_tickers(need_tickers) or {}
        except ccxt.RateLimitExceeded:
            # Review SF-M4 — a 429 reaches the handler's rate-limit arm (cooldown stamp).
            raise
        except Exception as bulk_exc:
            logger.warning(
                "fetch_allocator_holdings: bulk fetch_tickers failed for %d symbols on "
                "%s (%s) — falling back to per-symbol reads",
                len(need_tickers),
                exchange_name,
                type(bulk_exc).__name__,
            )
            # Per-symbol fallback if bulk fails (some exchanges don't
            # accept a symbol list). Best effort — if a single ticker
            # still fails it has NO price (a named gap below), never a
            # fabricated 0.0 that would read as a measured value.
            tickers = {}
            failed = 0
            last_failure = ""
            for sym in need_tickers:
                try:
                    tickers[sym] = await exchange.fetch_ticker(sym)
                except ccxt.RateLimitExceeded:
                    raise
                except Exception as single_exc:
                    failed += 1
                    last_failure = type(single_exc).__name__
            if failed:
                logger.warning(
                    "fetch_allocator_holdings: fetch_ticker failed for %d of %d symbols "
                    "on %s (last: %s) — those balances are price gaps",
                    failed,
                    len(need_tickers),
                    exchange_name,
                    last_failure,
                )

    rows: list[dict[str, Any]] = []
    for asset, qty in non_zero.items():
        price_gap = False
        price_basis: dict[str, Any] | None = None
        if is_stable_value(asset):
            mark_price = 1.0
        elif asset in EUR_PEGGED:
            # FX-03: the ECB rate for the day, with the fixing's own date. No usable rate
            # is a gap, never $1 and never the venue ticker.
            eur_usable = usable_price(eur_rate.rate) if eur_rate is not None else None
            if eur_rate is None or eur_usable is None:
                mark_price = 0.0
                price_gap = True
            else:
                mark_price = eur_usable
                price_basis = {
                    "unit": "EUR",
                    "rate": eur_usable,
                    "fixing_day": eur_rate.fixing_date.isoformat(),
                }
        else:
            t = tickers.get(f"{asset}/USDT") or {}
            usable = usable_price(t.get("last"))
            if usable is None:
                # D-02: a gap, never a measured $0. 0.0 is the stored encoding only
                # because the columns are NOT NULL; ``price_gap`` is what tells it
                # apart from a real zero, and ``mark_price <= 0`` is what
                # ``holding_marks`` skips.
                mark_price = 0.0
                price_gap = True
            else:
                mark_price = usable
        raw_payload: dict[str, Any] = {
            "asset": asset,
            "total": float(qty),
            "mark_price": mark_price,
        }
        if price_gap:
            raw_payload["price_gap"] = True
        if price_basis is not None:
            raw_payload["price_basis"] = price_basis
        spot_row: dict[str, Any] = {
            "venue": exchange_name,
            "symbol": asset,              # D-16: raw currency code, no suffix
            "holding_type": "spot",
            "side": "flat",
            "quantity": float(qty),
            "value_usd": float(qty) * mark_price,
            "entry_price": None,           # D-06: spot has no basis from the worker
            "mark_price": mark_price,
            "unrealized_pnl_usd": None,
            "cost_basis_usd": None,
            "raw_payload": _cap_raw_payload(raw_payload),
        }
        if exchange_name == "okx":
            # FX-04: an OKX balance names its own unit, the asset code. A code the
            # allocator_holdings_quantity_unit_code CHECK would refuse writes no unit,
            # because one upsert carries the key's whole batch.
            unit = unit_code_or_none(asset)
            if unit is not None:
                spot_row["quantity_unit"] = unit
        rows.append(spot_row)
    return rows


async def _fetch_derivative_rows(exchange_name: str, exchange: Any) -> list[dict[str, Any]]:
    """Build derivative allocator_holdings rows by reusing positions.fetch_positions.

    Remaps the strategy-side snapshot shape to the allocator_holdings
    column list (D-01 / D-05). Deribit derivative path IS supported (Phase 71,
    inverse contracts normalized in positions._normalize_deribit_position);
    only the spot side is deferred.
    """
    snapshots = await fetch_positions(exchange_name, exchange)
    rows: list[dict[str, Any]] = []
    for s in snapshots:
        qty = float(s.get("size_base") or 0)
        entry_raw = s.get("entry_price")
        entry = float(entry_raw) if entry_raw is not None else None
        if entry == 0:
            entry = None
        cost_basis = (entry * abs(qty)) if entry is not None else None
        row: dict[str, Any] = {
            "venue": exchange_name,
            "symbol": s["symbol"],          # already stripped by _normalize_ccxt_position (D-16)
            "holding_type": "derivative",
            "side": s["side"],
            "quantity": qty,
            "value_usd": float(s.get("size_usd") or 0),
            "entry_price": entry,
            "mark_price": float(s.get("mark_price") or 0),
            # 167.1.1.2 D-05: None means the venue reported no P&L (readers
            # withhold it by name); a reported 0 stays 0.0.
            "unrealized_pnl_usd": (
                float(pnl_raw) if (pnl_raw := s.get("unrealized_pnl")) is not None else None
            ),
            "cost_basis_usd": cost_basis,
            "raw_payload": _cap_raw_payload(s),
        }
        # The normalizer sets a unit only for an OKX SWAP / FUTURES position, through
        # ``unit_code_or_none``; every other venue's row keeps no such key.
        if "quantity_unit" in s:
            row["quantity_unit"] = s["quantity_unit"]
        rows.append(row)
    return rows


# The currency arrives from the broker's terminal and is interpolated into
# MT5_NON_USD_NOTE — i.e. into ``api_keys.sync_error``, which the browser renders
# VERBATIM. Anything that is not a bare alphabetic code renders as "unknown" rather
# than being echoed (T-151-05 / ASVS V7): the copy channel is not a place to pass
# through third-party text. The code shape is decided by ``classify_account_currency``
# (164.6.6.2), the one parser, so this module no longer carries its own copy of it.

# The account-scoped ``symbol`` token must satisfy the commit route's
# HOLDING_REF_RE alphabet (route.ts:81) because holdings fingerprints are
# ``symbol:venue:holding_type`` — a colon/slash/space in the token would break
# the ref parse far downstream, long after this write.
_HOLDING_SYMBOL_RE = re.compile(r"[A-Za-z0-9_-]+")


_MONTH_ABBR = (
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
)  # fixed English labels: ``strftime("%b")`` follows the process locale


def _utc_now() -> datetime:
    """The poll's clock seam: tz-aware UTC, so a test freezes the day a live
    balance is priced at (D-17)."""
    return datetime.now(timezone.utc)


async def _fetch_mt5_account_rows(
    exchange_name: str, exchange: Any, api_key_id: str | None
) -> tuple[list[dict[str, Any]], str | None]:
    """AUM-02 — ONE account-equity holdings row for an MT5 account.

    MT5 has no per-asset holdings to enumerate: the read-only gateway facade
    exposes no open-positions read, and the economically meaningful figure is
    ``account_info().equity`` — balance PLUS the floating uPnL of open
    positions, i.e. the account's mark-to-market value. That single number is
    exactly what an allocator's book needs from this venue, so this branch
    emits exactly one row for it. Using ``balance`` instead would silently drop
    open-position P&L from AUM.

    Mirrors the derive arm's terminal discipline (``job_worker``'s mt5 branch)
    minus the deal ledger: kill switch → shared per-terminal lock → bounded
    off-loop read → login bracket → fail-loud extraction.

    LOGIN BRACKET — PRE only, deliberately. The derive arm brackets pre AND
    post because it does a second economic read (``history_deals_get``) after
    the first assertion, so the account could change between them. Here there
    is exactly ONE economic read, and the login assertion is made on the very
    same ``account_info`` payload that supplies the equity — a mid-read account
    switch therefore cannot produce a wrong-account figure. A POST re-read would
    add a second terminal round-trip and a second failure mode for no additional
    guarantee.

    Raises ``AllocatorHoldingsSyncTransientError`` (str = end-user copy) on any
    genuine transport / trust failure, so the handler retries and no
    venue-specific exception can reach ``classify_exception``'s ``str(exc)``.
    """
    # (a) Kill switch FIRST — the derive arm's exact posture, so turning
    # MT5_ENABLED off during an incident stops live terminal READS on this path
    # too. Routed through the honest-skip channel rather than an error: the
    # founder disabled it deliberately, and "not available yet" is the truthful
    # thing to tell the user.
    #
    # 151 review WR-08 — WHAT THIS GATE ACTUALLY STOPS, stated precisely because
    # an operator makes an incident decision on it. By the time this runs,
    # `_allocator_key_preflight` has already decrypted the credentials and built
    # the client through `job_worker._make_exchange_client` →
    # `_make_mt5_session` → `Mt5Client(...)`, whose `__init__` opens the RPyC
    # transport to the gateway. So flipping MT5_ENABLED off stops every
    # login / account_info / deal read against the terminal — the operations
    # that touch the broker — but NOT the transport connect the preflight
    # already made. (The derive arm at `job_worker`'s mt5 branch has the same
    # shape.) Making "no connect while disabled" true would mean gating at the
    # CONSTRUCTION chokepoint `_make_exchange_client`, which each caller's
    # disabled-path semantics would have to be taught to expect: the holdings
    # arm's honest skip here and the derive arm's permanent-fail DispatchResult
    # both currently depend on a session existing. Deliberately not done in a
    # review fix pass; logged rather than half-built.
    # ⛔ CORRECTED 2026-12-23 (Phase 307 D-01): the preflight builds the session without
    # connecting, so MT5_ENABLED off now stops the connect as well. Kept as lineage.
    if not mt5_enabled_server():
        return ([], MT5_DISABLED_DETAIL)

    # The row needs an account-scoped symbol; without the key id there is no
    # safe token to write (see the symbol note below). Defensive only —
    # api_keys.id is NOT NULL and the handler always passes it.
    if not api_key_id:
        raise AllocatorHoldingsSyncTransientError(MT5_MISSING_ACCOUNT_REF_NOTE)

    # venue == "mt5" ⇒ the preflight built an Mt5Session. cast() narrows the
    # ccxt.Exchange | SfoxClient | Mt5Session union for mypy --strict, which is
    # why there is no silencing comment here — and note this is a TYPE
    # assertion derived from the venue string, not a runtime isinstance
    # dispatch.
    session = cast(Mt5Session, exchange)

    def _assert_expected_login(info: dict[str, Any]) -> None:
        # MT5CONC-02: the live terminal's account MUST be this key's account.
        # STRICT equality — a MISSING "login" field (info.get → None) FAILS
        # LOUD rather than default-matching, because a terminal that cannot
        # say which account it is on is exactly the case where a wrong-account
        # equity figure would slip into someone's AUM.
        actual_login = info.get("login")
        if actual_login != session.login:
            raise Mt5AccountMismatchError(session.login, actual_login)

    def _mt5_read() -> dict[str, Any]:
        # Blocking RPyC — runs OFF the event loop via to_thread below.
        session.client.login(
            session.login, session.investor_password, session.server
        )
        info = session.client.account_info()  # None → typed raise, never {}
        _assert_expected_login(info)
        # 225-20 (PR-2c0) — the server verdict LINE, after the login bracket
        # accepted the snapshot. The line itself cannot raise and never changes the row
        # built. The server bracket after it (225-21, CONTEXT Q6 items 1 and 2, review
        # WR-01 of PR-2c) refuses into the `except Mt5AccountMismatchError` arm below:
        # no row, a terminal restart, the transient note. The line is already written,
        # so the refused read is still attributed to its key.
        log_mt5_poll_server_verdict(
            info,
            requested_server=session.server,
            site=SITE_HOLDINGS,
            holder=api_key_id,
        )
        assert_expected_server(info, login=session.login, server=session.server)
        return info

    # Phase 307 D-05: the latest a second read may start and still end inside the
    # poll handler's own limit.
    until = time.monotonic() + _MT5_HOLDINGS_TIME_LIMIT_S - _MT5_DERIVE_READ_TIMEOUT_S

    # MT5CONC-02 / WEDGE-01: serialize the ENTIRE terminal-IPC region — the
    # bounded read AND the restart each except arm performs — on the ONE shared
    # per-terminal lock, so this job kind can never interleave with the derive
    # job against the same Wine terminal. The post-read work (currency gate,
    # extraction, row build) stays OUTSIDE the lock: it is pure computation and
    # holding the terminal through it would serialize work that needs no
    # terminal.
    #
    # WIZFORM-ABANDON / D-36 — acquired through the LEASE, not the raw Lock: the
    # lease's `finally` is the ONE release hook, and it is what BUMPS THE TERMINAL
    # EPOCH so a `to_thread` body that outlived the `wait_for` below is refused
    # rather than driving the next holder's terminal. `wait_s` is deliberately
    # omitted (= unbounded acquire, byte-equivalent to the raw
    # `await lock.acquire()` this replaced): ⛔ the bounded arm's
    # `Mt5TerminalBusyError` is the INTERACTIVE validate path's contract (D-29),
    # never this batch poll's — refusing to wait here would drop an allocator's
    # holdings row whenever the derive job happened to hold the terminal.
    # ⛔ CORRECTED 2026-12-23 (Phase 307 D-08): the acquire IS bounded now, and no row
    # is dropped, because the poll is deferred and runs again. A derive may hold the
    # terminal for 10 minutes while the gateway is silent; an unbounded queue inside
    # this handler's 3 minutes would spend the poll's attempts on that wait. The
    # sentences above are kept as lineage.
    #
    # ⭐ Phase 164.6.6 criterion 1 — taken in this key's name (`api_key_id`), so
    # a login that switches the shared terminal to it is recorded against the
    # holder it displaced.
    # ⭐ Phase 230 (MT5D-02). The cross-process lease can fail CLOSED at its ENTRY:
    # `Mt5TerminalLeaseUnavailableError` (a busy subclass) when its database is
    # unreachable, or a plain `Mt5TerminalBusyError`. Both are plain `Exception`s
    # raised by `mt5_terminal_lease(...)` itself, OUTSIDE the body's own arms, so
    # without this arm they leave `fetch_allocator_holdings` as a raw type the
    # handler's dedicated `AllocatorHoldingsSyncTransientError` arm cannot see, and
    # the allocator-visible `sync_error` falls to generic copy instead of the
    # unreachable-terminal note. Infrastructure state must not cross as text: the
    # user-safe answer is the fixed note, with the lease error kept as the cause.
    # The body below raises no busy error of its own (each function holds the lease
    # exactly once, pinned by `_PRODUCTION_LEASE_SITES`), so this arm sees only the
    # entry. NO terminal restart: the terminal was never touched.
    try:
        async with mt5_terminal_lease(
            session.client.terminal_key,
            wait_s=_MT5_HOLDINGS_LEASE_WAIT_S,
            holder=api_key_id,
            site=SITE_HOLDINGS,
        ):
            try:
                info = await mt5_read_through_silence(
                    session.client,
                    _mt5_read,
                    bound_s=_MT5_DERIVE_READ_TIMEOUT_S,
                    until=until,
                )
            except Mt5GatewaySilentError as exc:
                # D-09/D-10 (167-02) — see the Mt5ClientError arm below.
                if _must_reach_handler_unwrapped(exc):
                    raise
                # NO terminal restart: it would travel through the silent gateway.
                raise AllocatorHoldingsTerminalWaitError(MT5_UNREACHABLE_NOTE) from exc
            except asyncio.TimeoutError as exc:
                # D-09/D-10 (167-02) — see the Mt5ClientError arm below for why
                # this is consulted before anything else in the arm.
                if _must_reach_handler_unwrapped(exc):
                    raise
                # A blocked RPyC/Wine pipe does NOT self-unblock, so actively (and
                # boundedly) restart the terminal before the transient, or every
                # retry inherits the same wedge and burns to failed_final.
                logger.warning(
                    "poll_allocator_positions: mt5 holdings read exceeded its "
                    "wall-clock bound — classified transient, restarting the "
                    "terminal (FLIPRETRY-01 / MT5CONC-01)"
                )
                await _mt5_bounded_restart(session.client, log_prefix="poll_allocator_positions")
                raise AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE) from exc
            except Mt5SessionAbandoned as exc:
                # D-09/D-10 (167-02) — see the Mt5ClientError arm below.
                if _must_reach_handler_unwrapped(exc):
                    raise
                # ⭐ WIZFORM-ABANDON / D-40. `Mt5SessionAbandoned` is a plain
                # `Exception` (D-42), so it matches none of the three sibling arms
                # here; without this one it left `fetch_allocator_holdings` as a raw
                # type the caller's dedicated `AllocatorHoldingsSyncTransientError`
                # arm cannot see — which is how a fault whose user copy is a FIXED
                # constant ends up as `str(exc)` in an allocator's `sync_error`.
                #
                # ⚠️ On the genuinely abandoned path nobody awaits this read, so the
                # raise reaches no one and this arm never runs (D-39). It exists for
                # the FALSE-POSITIVE path: a legitimate read refused by the fence
                # must be retried and must never be dressed as the allocator's fault.
                #
                # ⛔ NO `_mt5_bounded_restart`, unlike the two arms around it. Those
                # heal a pipe that is OURS and wedged; a fence refusal means the
                # terminal was handed on, so a restart here would fire the one
                # permitted `mt5.shutdown()` on the NEXT holder's session — the
                # -10004 cross-holder outage this phase closes.
                logger.warning(
                    "poll_allocator_positions: mt5 holdings read was refused by the "
                    "abandoned-session fence — classified transient, retrying; NOT "
                    "restarting, because another holder owns the hardware now "
                    "(WIZFORM-ABANDON / D-40)"
                )
                raise AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE) from exc
            except Mt5AccountMismatchError as exc:
                # D-09/D-10 (167-02) — see the Mt5ClientError arm below.
                if _must_reach_handler_unwrapped(exc):
                    raise
                # A mis-routed / stale terminal is an INFRA fault, never user blame:
                # nothing is returned, nothing is persisted, and the restart heals
                # exactly the stale pipe that causes it. The mismatch detail (two
                # int logins) reaches the log and the exception chain, never the
                # user-visible copy; the server subclass (225-21) carries a fixed
                # message with no server value and no login instead.
                if isinstance(exc, Mt5ServerMismatchError):
                    # 225-21 review round 1 (MEDIUM-1/2): the server bracket refused.
                    # ERROR, not warning — a persistent false refusal (a broker
                    # spelling its server differently, or reporting none) would
                    # otherwise stop this key's holdings with only a WARNING. The
                    # bounded restart stays, since a real stale session on another
                    # server is healed by it. Early exit (not an else) keeps the
                    # `str(exc)` logger call below at the arm's top level, which the
                    # AUM-02 AST gate in test_allocator_positions_non_ccxt.py requires.
                    logger.error(
                        "poll_allocator_positions: mt5 server bracket refused the "
                        "terminal session (%s, key=%s) — classified transient, "
                        "restarting the terminal; NO row emitted",
                        type(exc).__name__,
                        api_key_id,
                    )
                    await _mt5_bounded_restart(
                        session.client, log_prefix="poll_allocator_positions"
                    )
                    raise AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE) from exc
                logger.warning(
                    "poll_allocator_positions: mt5 login bracket rejected a "
                    "mismatched terminal account (%s) — classified transient, "
                    "restarting the terminal; NO row emitted (MT5CONC-02)",
                    str(exc),
                )
                await _mt5_bounded_restart(session.client, log_prefix="poll_allocator_positions")
                raise AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE) from exc
            except Mt5ClientError as exc:
                # D-09/D-10 (167-02) — consult the same authority the two ccxt
                # arms below already do, ahead of anything else in this arm. This
                # is the MEASURED wrong-password path (`Mt5ClientError(0, "Invalid
                # account")` — services/mt5_validation.py's `_AUTH_PHRASES`
                # corpus). `job_worker.classify_exception` has no MT5-specific
                # branch today, so a real instance still falls to its generic
                # 'unknown' bucket and this stays a structural fix rather than a
                # behavior change for THAT shape — see 167-02-SUMMARY.md. It stops
                # being a no-op the day a future classifier addition (or a later
                # phase) makes an MT5 read-time failure classify permanent.
                if _must_reach_handler_unwrapped(exc):
                    raise
                # ⭐ Phase 167 / D-11 arm B, NARROWED by CR-01 — ONLY A LOGIN-STAGE
                # REFUSAL IS A SIGN-IN FAILURE. This arm sees every `Mt5ClientError`
                # `_mt5_read` can produce, and most of them are NOT one:
                # `initialize()` failing or its transport dropping (no credential
                # sent yet — a gateway redeploy or wedge hits every MT5 key on the
                # terminal at once), the transport dropping mid-login, and
                # `account_info()` failing AFTER a successful login. Stamping those
                # `sign_in_failed` told every owner to fix a working credential.
                #
                # `is_mt5_login_refusal` is the ONE predicate the wizard's
                # `validate_key` applies to the same boundary: the terminal answered
                # the `login()` call itself falsy (`Mt5LoginRefusedError`, the shape
                # a wrong investor password and a wrong server BOTH produce) AND the
                # code is not one of the -10000…-10004 IPC-infrastructure codes or
                # the success code 1. A login-stage -10005 IS a refusal (D-17: the
                # modal login dialog D-08 measured for a wrong password). Everything
                # else keeps the pre-167 posture byte-unchanged:
                # MT5_UNREACHABLE_NOTE, transient.
                #
                # ⭐ 167 SFH-LOW-2 — and a message the ONE classifier reads as
                # naming the credential or the broker server (`"auth"` /
                # `"wrong_server"` from `classify_mt5_login_error`) is a sign-in
                # failure too, whatever stage raised it. The wizard answers that
                # verdict with a confident 400 (AUTH_FAILED / wrong server) at any
                # stage; before this, the holdings poll called the SAME error a
                # transport blip and promised a retry. Same copy and `permanent`
                # disposition as the login-stage refusal: the terminal's own text
                # blamed the credential, so re-sending it on every backoff rung is
                # the D-08 harm.
                #
                # The exception's own text is already secret-scrubbed at
                # construction, but it is still INTERNAL text (it can echo the
                # terminal's `last_error()` back at us); only the authored copy
                # constant is surfaced, and only the numeric code is logged.
                login_verdict = classify_mt5_login_error(exc)
                names_credential_or_server = login_verdict in ("auth", "wrong_server")
                if not (names_credential_or_server or is_mt5_login_refusal(exc)):
                    logger.warning(
                        "poll_allocator_positions: mt5 holdings read hit a client "
                        "error that is not a login-stage refusal (code=%s) — "
                        "classified transient, retrying",
                        exc.code,
                    )
                    raise AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE) from exc
                #
                # ⛔ The three SIBLING arms above are deliberately NOT moved. A
                # stage timeout, an abandoned-session fence refusal and an
                # account mismatch are transport, lease and concurrency faults in
                # which no sign-in is implicated; telling their owner that their
                # credentials may have changed would be the same false blame this
                # phase exists to remove, pointed at a different cause. They keep
                # MT5_UNREACHABLE_NOTE and sync_status='error', byte-unchanged.
                #
                # ⛔ The ccxt `AuthenticationError` path is NOT moved either. The
                # VENUE asserted that rejection, so it stays the confident
                # `revoked` claim — see `AllocatorHoldingsSignInFailedError` for
                # the two-honesty-level split this preserves.
                logger.warning(
                    "poll_allocator_positions: mt5 holdings sign-in failed "
                    "(code=%s, login_verdict=%s) — surfacing the sign-in copy "
                    "(D-11 arm B)",
                    exc.code,
                    login_verdict,
                )
                raise AllocatorHoldingsSignInFailedError(
                    SIGN_IN_FAILED_NOTE.format(venue=_venue_display(exchange_name))
                ) from exc
            # One night, one account, then nothing (292). It never raises and changes no row.
            await read_open_positions_once(session.client, info, until=until)
    except Mt5TerminalBusyError as exc:
        # D-09/D-10 (167-02) — consult the classifier first, like every sibling arm
        # (`test_every_retry_promising_raise_is_guarded_by_the_classifier` gates it).
        # Both lease raises classify transient or unknown, so this never re-raises today.
        if _must_reach_handler_unwrapped(exc):
            raise
        if not isinstance(exc, Mt5TerminalLeaseUnavailableError):
            # Phase 307 D-08: another job holds the terminal. Wait for a later turn.
            raise AllocatorHoldingsTerminalWaitError(MT5_UNREACHABLE_NOTE) from exc
        logger.warning(
            "poll_allocator_positions: mt5 terminal lease unavailable or busy at "
            "entry (%s) — classified transient, retrying (MT5D-02)",
            type(exc).__name__,
        )
        raise AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE) from exc

    # (f) Currency gate — [A3] fail-loud. An account denominated in anything but
    # USD cannot be valued here without an FX rate we do not have, and silently
    # treating it as USD IS a fabricated rate of 1.0 inside an AUM total. We
    # never guess the denomination.
    #
    # 151 specialist F-2 — but "the terminal reported no currency at all" and
    # "the terminal reported a currency that is not USD" are DIFFERENT
    # conditions and were being collapsed into one, with no log on either arm:
    #
    #   • ABSENT / blank field  → PAYLOAD DEGRADATION, exactly like a missing
    #     `equity` below, and it belongs on the same TRANSIENT posture. Pre-fix
    #     a terminal glitch that dropped only this field from an otherwise
    #     healthy USD account produced the copy "MT5 account currency is unknown
    #     — USD conversion isn't supported yet", which blames a product FX
    #     limitation and implies no retry will ever help, while the sync stamped
    #     `complete_with_warnings` (a HEALTHY-looking state) and the account
    #     contributed $0 to AUM. The next sync would very likely have succeeded.
    #   • PRESENT but not a bare code (garbled / hostile) → still an honest skip
    #     under the "unknown" copy: the terminal DID report a denomination, we
    #     just cannot parse it, and the raw text must never be echoed into
    #     `api_keys.sync_error` (T-151-05 / ASVS V7).
    #   • PRESENT, well-formed, non-USD → the genuine, honest FX skip.
    #
    # Every arm now logs. Pre-fix the currency arms were the ONLY refusals in
    # this function with no logger call, so a fleet-wide gateway regression that
    # dropped the field would have shown ZERO log/Sentry signal — the only
    # evidence being per-user copy in `api_keys.sync_error`.
    #
    # ⭐ 164.6.6.2 / D-01, D-04 — the three decisions above (blank, malformed, a code) are
    # made by the ONE shared classifier (``services.account_unit``), not a local copy of
    # its regex. ⛔ What stays LOCAL is the valuation: this poll values positions at a $1.00
    # mark for "USD" and, since 292 / FX-05, for ``MT5_PAR_VALUED_CODES`` (USDT, USDC). A
    # USD-FAMILY code outside that set (EURR, DAI) is still skipped here, exactly as before:
    # for the family the derive treats them as USD, but pricing an EURR holding at $1.00
    # would invent data.
    # A code with no floors (GBP) is skipped the same way, by name.
    raw_ccy = info.get("currency")
    reported_ccy = raw_ccy.strip() if isinstance(raw_ccy, str) else ""
    # The blank raise is made OUTSIDE the except arm on purpose: it has no exception worth
    # classifying (``_must_reach_handler_unwrapped`` is for arms that caught a real fault),
    # and the D-09 census (``test_every_retry_promising_raise_is_guarded_by_the_classifier``)
    # names a retry-promising raise from inside an except arm that lacks that guard. It is
    # the plain-``if`` residual it always was, now fed by the shared classifier.
    blank = False
    try:
        unit = classify_account_currency(raw_ccy)
    except AccountCurrencyBlank:
        blank = True
    except AccountCurrencyMalformed:
        # Bounded, non-echoing diagnostic: enough to recognise a gateway-wide
        # shape regression, never the raw string in full.
        logger.warning(
            "poll_allocator_positions: mt5 account currency is not a bare "
            "code (%d chars, starts %r) — honest skip as 'unknown'",
            len(reported_ccy),
            reported_ccy[:8],
        )
        return ([], MT5_NON_USD_NOTE.format(ccy="unknown"))
    except AccountCurrencyUnsupported as unsupported:
        logger.info(
            "poll_allocator_positions: mt5 account denominated in %s — honest "
            "skip (no FX rate available)",
            unsupported.code,
        )
        return ([], MT5_NON_USD_NOTE.format(ccy=unsupported.code))
    if blank:
        logger.warning(
            "poll_allocator_positions: mt5 account_info reported no currency "
            "(absent/blank) — payload degradation, classified transient "
            "(NOT an FX-support gap)"
        )
        raise AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE)
    ccy = unit.code
    # 164.6.6.2.1 / D-17 -- a NATIVE unit (BTC) is no longer skipped: it is priced at the
    # stored close of the latest completed UTC day below. USDT and USDC are valued 1:1
    # (292 / FX-05). Every OTHER non-"USD" code (EURR, DAI, and the codes with no floors)
    # keeps this skip.
    if ccy != "USD" and ccy not in MT5_PAR_VALUED_CODES and not unit.native:
        logger.info(
            "poll_allocator_positions: mt5 account denominated in %s — honest "
            "skip (no FX rate available)",
            ccy,
        )
        return ([], MT5_NON_USD_NOTE.format(ccy=ccy))

    # (g) Extraction with the derive arm's fail-loud discipline: a NaN/Inf or
    # non-numeric equity would sail past every downstream denominator guard as a
    # silently poisoned AUM figure. Refuse the anchor rather than publish it.
    #
    # 151 review WR-02 — fail loud on EQUITY only. `balance` is DIAGNOSTIC: it
    # appears nowhere but `raw_payload` below, and nothing economic reads it.
    # Extracting it in the same fail-loud breath meant a broker/terminal whose
    # account_info() omits it (or returns it non-numeric) raised a transient, so
    # the allocator saw "MT5 terminal unreachable" forever and the account
    # contributed ZERO to AUM — even though the one figure this branch needs was
    # present and healthy. An absent diagnostic must never veto a real anchor.
    try:
        equity = float(info["equity"])
    except (KeyError, TypeError, ValueError) as exc:
        # D-09/D-10 (167-02) — a malformed/missing payload field is the same
        # class of failure the ccxt arms' `KeyError`/`TypeError` params already
        # cover (see the module-level oracle in test_allocator_positions.py);
        # see the Mt5ClientError arm above for why this is consulted first.
        if _must_reach_handler_unwrapped(exc):
            raise
        logger.warning(
            "poll_allocator_positions: mt5 account_info missing/non-numeric "
            "equity — refusing to emit a row"
        )
        raise AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE) from exc
    if not math.isfinite(equity):
        logger.warning(
            "poll_allocator_positions: mt5 equity non-finite — refusing a "
            "poisoned anchor"
        )
        raise AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE)

    # The diagnostic half: absent / non-numeric / non-finite ⇒ None, which is the
    # conforming "not reported" value for the raw_payload (a 0.0 would read as a
    # measured zero balance, the same lie the row's None fields avoid).
    raw_balance: Any = info.get("balance")
    balance: float | None
    try:
        balance = float(raw_balance)
    except (TypeError, ValueError):
        balance = None
    if balance is not None and not math.isfinite(balance):
        balance = None
    # `credit` is diagnostic in the same way: stored for the 287 FIND-13
    # measurement (does MT5 equity already include credit?), read by nothing, and
    # it feeds no figure (CONTEXT F-9: any use is a founder ruling after 155.2).
    # In the deposit currency, as reported; absent / malformed ⇒ None, never 0.0.
    raw_credit: Any = info.get("credit")
    credit: float | None
    try:
        credit = float(raw_credit)
    except (TypeError, ValueError):
        credit = None
    if credit is not None and not math.isfinite(credit):
        credit = None

    # 151 review WR-01 — a stopped-out MT5 account can report NEGATIVE equity (a
    # real broker state), and a negative `value_usd` would silently DEFLATE the
    # allocator's AUM, including the commit route's server-side audit recompute.
    #
    # Review [1] — WR-01 clamped that by emitting NO ROW, borrowing the ccxt spot
    # path's `float(qty) > 0` filter. The parity does not hold, and the omission
    # is worse than the number it avoided. On the spot path a row is ONE asset
    # among many and a zero balance is genuinely an absence. Here the row IS the
    # account's entire contribution — and `persist_allocator_holdings` only
    # upserts what it is given: it never deletes or zeroes yesterday's row, and
    # the dashboard collapses `allocator_holdings` to the LATEST asof per symbol.
    # So emitting nothing froze the last POSITIVE equity in place forever. An
    # account that blew up kept counting its pre-blowup money in the Holdings
    # tab, in every AUM-derived figure, and in the commit audit — under a
    # `sync_status` of `complete`, with no warning anywhere.
    #
    # A zero here is not the "measured zero" the None fields below avoid: MT5
    # answered, and its answer was "nothing left". Publish that, floored at 0 so
    # WR-01's no-deflation ruling still holds, and SAY SO — losing an account's
    # balance is exactly the kind of change a warning column exists for.
    #
    # Review [2] — the floor gets its OWN name. Rebinding `equity` in place also
    # rewrote the figure that feeds `raw_payload` forty lines down, and
    # raw_payload is the NORMALIZER'S INPUT: the thing the venue actually
    # reported. A broker-reported -4200.0 stored as 0.0 is indistinguishable
    # from a genuinely flat account the moment the logs roll, which destroys the
    # only record of a blow-up. `equity` stays REPORTED; `equity_usd` is the
    # floored, economic figure and is the only one allowed near quantity /
    # value_usd.
    if equity <= 0:
        logger.info(
            "poll_allocator_positions: mt5 account equity is not positive "
            "(%r) — emitting a floored $0 row so the stale prior row cannot "
            "survive as the latest asof",
            equity,
        )
        non_positive_note = MT5_NON_POSITIVE_EQUITY_NOTE
    else:
        non_positive_note = None
    equity_usd = max(equity, 0.0)

    # 164.6.6.2.1 / D-17, D-09 -- a native balance is valued at its unit's price for the
    # latest COMPLETED UTC day (``benchmark_prices`` never holds today's row), never at
    # $1.00. Phase 291 (FX-02, FX-03, A-4): the price comes from the per-unit registry
    # (``native_price_sources``). BTC is the stored close of that day and no older one. EUR
    # is the ECB rate the read rule gives that day, which may be an earlier day's fixing;
    # the row stores that fixing's own date. No price for that day means NO ROW and a named,
    # transient note: a quantity of BTC written as dollars would inflate AUM.
    # ``price_live_balance_stamped`` owns the exact-day lookup; pricing ONE unit yields the
    # price itself, so the row's value is ``quantity x mark_price`` by construction. The log
    # carries the unit only, no amount. ``unit.native`` is set only by a successful
    # classification, so no unit is priced here before it is admitted.
    #
    # ⚠️ CR-01: "no row" leaves the key's EARLIER row (priced at an older close) as its
    # latest, because ``persist_allocator_holdings`` never deletes and ``value_usd`` is
    # NOT NULL. The returned ``NativeUnpricedNote`` is how the handler knows to write the
    # service-only ``native_unpriced:<key>`` record; the readers honour it.
    native_close: float | None = None
    price_basis: dict[str, Any] | None = None
    if unit.native:
        now = _utc_now()
        day = latest_completed_close_day(now).date()
        is_eur = price_input_for(unit.code) == "eur_rate"
        try:
            prices = await load_unit_prices(unit.code, day, day)
        except PRICE_READ_ERRORS as exc:
            if _must_reach_handler_unwrapped(exc):
                raise
            # SFH-01: an outage is not an absence. Raising keeps it from being told to the
            # allocator as "no close stored" and from being recorded as an unpriced day
            # (CR-01), which would pull the key's row out of the readers on a guess.
            logger.warning(
                "poll_allocator_positions: stored %s closes unreadable (%s) -- "
                "retrying rather than treating the day as unpriced",
                unit.code,
                exc,
            )
            if is_eur:
                raise AllocatorHoldingsSyncTransientError(
                    EUR_RATES_UNREADABLE_NOTE
                ) from exc
            raise AllocatorHoldingsSyncTransientError(
                MT5_BTC_CLOSES_UNREADABLE_NOTE
            ) from exc
        priced = price_live_balance_stamped(1.0, unit.code, prices, now)
        if priced is None:
            logger.info(
                "poll_allocator_positions: no stored %s close for the latest completed "
                "day -- account left out of holdings",
                unit.code,
            )
            day_label = f"{_MONTH_ABBR[day.month - 1]} {day.day}"
            if is_eur:
                start = day - timedelta(days=FX_MAX_CARRY_DAYS)
                note = MT5_EUR_NATIVE_UNPRICED_NOTE.format(
                    start=f"{_MONTH_ABBR[start.month - 1]} {start.day}", day=day_label
                )
            else:
                note = MT5_NATIVE_UNPRICED_NOTE.format(day=day_label)
            return ([], NativeUnpricedNote(note))
        native_close = priced.usd
        if is_eur:
            price_basis = {
                "unit": unit.code,
                "rate": priced.rate,
                "fixing_day": priced.rate_day.isoformat(),
            }

    # (h) THE row. `symbol` is ACCOUNT-SCOPED because allocator_holdings is
    # UNIQUE (allocator_id, venue, symbol, asof) with NO api_key_id in the key:
    # a per-venue constant token (e.g. the currency) would make the founder's
    # three MT5 accounts upsert over each other, so AUM would report ONE of them
    # and the surviving row's api_key_id attribution would flip between syncs
    # (151-RESEARCH Pitfall 1).
    #
    # The token is the api_key_id prefix, NOT the broker login: the symbol is
    # user-visible in the Holdings tab and rides inside commit scope-refs, and a
    # broker account number does not belong in either (T-151-06 / ASVS V8).
    #
    # ⚠️ Changing this token later ORPHANS every row written under the old one
    # (they key on symbol) — it is a data-migration decision, not a rename.
    symbol = f"ACCOUNT-{api_key_id[:8]}"
    if not _HOLDING_SYMBOL_RE.fullmatch(symbol):
        # Unreachable for a UUID key id; a loud refusal beats writing a token
        # the commit route's ref parser would later reject.
        raise AllocatorHoldingsSyncTransientError(MT5_MISSING_ACCOUNT_REF_NOTE)

    row: dict[str, Any] = {
        "venue": exchange_name,
        "symbol": symbol,
        # A USD account balance is cash-equivalent: quantity IS the USD
        # amount and the mark is 1.0, the same convention the ccxt spot
        # path uses for stablecoins.
        "holding_type": "spot",
        "side": "flat",
        "quantity": equity_usd,
        "value_usd": equity_usd,
        "mark_price": 1.0,
        # No basis, and no derivative uPnL to report: None is the
        # conforming value. A 0.0 here would read downstream as a real
        # measured zero rather than "not applicable".
        "entry_price": None,
        "unrealized_pnl_usd": None,
        "cost_basis_usd": None,
        # REPORTED, never floored — raw_payload is what the venue said.
        "raw_payload": _cap_raw_payload(
            {
                "currency": ccy,
                "equity": equity,
                "balance": balance,
                "credit": credit,
            }
        ),
    }
    if native_close is not None:
        # A native row: quantity stays in its own unit, the stored unit rides the
        # row so the table never prints a BTC amount as dollars, and the USD value
        # is quantity x the price of the latest completed day (D-17).
        row["mark_price"] = native_close
        row["value_usd"] = equity_usd * native_close
        row["quantity_unit"] = unit.code
        if price_basis is not None:
            row["raw_payload"] = _cap_raw_payload(
                {**row["raw_payload"], "price_basis": price_basis}
            )
    elif ccy in MT5_PAR_VALUED_CODES:
        # 292 / FX-05 -- a USDT/USDC account: ACCOUNT_EQUITY is "Account equity in the
        # deposit currency" (MQL5 AccountInfo), so the equity is a number of that coin,
        # valued 1:1 (mark 1.0 above) and stored under its own code. A plain USD row
        # gets no key, so it stays byte-identical.
        row["quantity_unit"] = unit.code
    return ([row], non_positive_note)


# A plain ASSET code and nothing else. sFOX's `currency` is VENUE-controlled
# text that reaches BOTH a user-visible warning (SFOX_UNPRICED_ASSETS_NOTE →
# api_keys.sync_error, rendered verbatim) and the row's ``symbol`` column (which
# rides inside commit scope-refs). The alphabet is exactly _HOLDING_SYMBOL_RE's
# plus a length bound, so a code that passes here is HOLDING_REF_RE-safe by
# construction and there is no second, forkable symbol check. Anything else is
# named "unknown" rather than echoed (T-151-10 / ASVS V7) — the same allow-list
# posture the MT5 currency gate takes, for the same reason: the copy channel is
# not a place to pass through third-party text.
_SFOX_ASSET_CODE_RE = re.compile(r"[A-Za-z0-9_-]{1,16}")

# Outer wall-clock bound on the balances read. SfoxClient already bounds the
# HTTP transport at SFOX_REQUEST_TIMEOUT_S; this wait_for is the belt for
# everything OUTSIDE that bound — chiefly `_rate_gate`'s min-interval sleep — so
# a wedged client can never hold the SEQUENTIAL worker loop past a known ceiling
# (T-151-12 / WEDGE-01). DERIVED from the client's own constants rather than
# given a new env knob: a second knob would be a second thing to retune when the
# transport bound moves, and this must always sit strictly ABOVE it or the outer
# bound would pre-empt the transport's own timeout.
_SFOX_HOLDINGS_READ_TIMEOUT_S = SFOX_REQUEST_TIMEOUT_S + SFOX_DEFAULT_RATE_INTERVAL_S


async def _fetch_sfox_balance_rows(
    exchange_name: str, exchange: Any, api_key_id: str | None
) -> tuple[list[dict[str, Any]], str | None]:
    """AUM-05 — spot holdings rows for an sFOX account, priceable assets only.

    `SfoxClient` is a GET-only facade with FOUR read methods, none of them the
    ccxt balance call the module docstring above names — so handing an sFOX
    client to the ccxt body is byte-identical to the MT5 PROD defect this phase
    closes, invisible today only because sFOX is dark behind ``SFOX_ENABLED``
    with zero stored keys. This branch exists so the venue is proven correct
    BEFORE its go-live flip rather than by it.

    PRICING — the honest bound. ``get_balances()`` returns per-asset STRING
    quantities with NO USD valuation field, and the facade has no ticker
    endpoint, so a non-stable asset CANNOT be priced here without a cross-venue
    price source we do not have. USD and members of ``STABLECOINS`` are
    cash-equivalent and mark at 1.0 (exactly what the ccxt spot path does for
    the same set); every other asset is SKIPPED and NAMED in the warning. A
    fabricated rate inside an AUM total is the one outcome that must never
    happen (T-151-11 / no-invented-data).

    ``get_balances`` is the CONTEXT-locked read. ``get_balance_history``'s daily
    ``usd_value`` would give an account-level NAV anchor with no pricing problem
    at all (structurally what MT5's ``account_info().equity`` is), but it is a
    different method than the one locked — logged in TODOS.md as a deferred
    improvement for the sFOX go-live phase (151-RESEARCH Open Q2), not taken
    here.

    ``symbol`` is the asset code, matching the ccxt spot path's convention
    (``_fetch_spot_rows`` writes the bare currency code). It is deliberately NOT
    account-scoped the way the MT5 row is: MT5 has no per-asset symbol at all,
    so its row needed an account token to avoid collapsing under the
    (allocator_id, venue, symbol, asof) unique index, whereas a per-asset venue
    shares the ccxt path's long-standing behaviour of aggregating an allocator's
    keys per asset. Diverging here would fork the holdings shape by venue.

    Raises ``AllocatorHoldingsSyncTransientError`` (str = end-user copy) on a
    transport failure, so the handler retries and no ``SfoxApiError`` text can
    reach ``classify_exception``'s ``str(exc)``.
    """
    # (a) Kill switch FIRST — before any network call, the MT5 arm's exact
    # posture. sFOX is dark until the founder flips SFOX_ENABLED on the worker,
    # and the honest-skip channel tells the user the truth ("not yet
    # available") rather than stamping an error on a healthy key.
    if not sfox_enabled_server():
        return ([], SFOX_DISABLED_DETAIL)

    # venue == "sfox" ⇒ the preflight built a SfoxClient (job_worker's
    # _make_exchange_client). A TYPE assertion derived from the venue string —
    # never a runtime isinstance/hasattr dispatch, which is the duck-typed probe
    # this whole class fix exists to avoid.
    client = cast(SfoxClient, exchange)

    try:
        balances = await asyncio.wait_for(
            client.get_balances(), timeout=_SFOX_HOLDINGS_READ_TIMEOUT_S
        )
    except (SfoxApiError, asyncio.TimeoutError) as exc:
        # D-09/D-10 (167-02) — see the Mt5ClientError arm's comment in
        # `_fetch_mt5_account_rows` above for why this is consulted first.
        if _must_reach_handler_unwrapped(exc):
            raise
        # ⭐ 167-04 Task 2 — THE sFOX MEASUREMENT, recorded at the site so the
        # next reader does not re-open a closed question. sFOX is the second
        # NON-CCXT venue, so "does D-11 arm B's two-honesty-level split apply
        # here too?" is the venue-agnostic question this phase had to answer.
        #
        # MEASURED: `SfoxApiError` DOES carry an auth-distinguishable shape —
        # it stores the HTTP `status`, and THREE shipped call sites already
        # dispose of 401/403 as a DEFINITIVE credential rejection
        # (`routers/exchange._validate_sfox_key`, the `routers/internal`
        # finalize probe, `services/ingestion/sfox`). But that disposition is
        # the VENUE ASSERTING the rejection, which this phase routes to the
        # CONFIDENT level (`revoked`), not to `sign_in_failed`. sFOX has no arm
        # of the ambiguous kind the new status exists for: it either tells us
        # (401/403) or the failure is transport (status 0 shape violation, 429,
        # 5xx, timeout). So the split does not apply, and this arm is left
        # exactly as plan 02 left it — guarded, still writing `error`.
        #
        # ⛔ AND PROMOTING 401/403 TO `revoked` HERE IS NOT AN EXECUTOR'S CALL.
        # `routers/internal.py`'s own note records that a 4xx behind the shared
        # static-egress proxy can be a transient IP/WAF block rather than a
        # revoked key, that the ambiguity applies to every surface identically,
        # and that changing it is a FOUNDER decision which must move
        # `validate_key` and the finalize probe together — never a unilateral
        # split at one new site. A `revoked` write is also consequential in a
        # way the validate surfaces' verdicts are not: the daily cron enqueues
        # only keys `WHERE sync_status IS DISTINCT FROM 'revoked'`, so it stops
        # the poll. Named in 167-04-SUMMARY.md, not silently skipped.
        # SfoxApiError's detail is already secret-scrubbed at construction, but
        # it is still INTERNAL text (upstream bodies, status codes). Only the
        # fixed copy constant is surfaced; the detail survives in the log and in
        # the exception chain for Sentry.
        logger.warning(
            "poll_allocator_positions: sfox balances read failed — classified "
            "transient, retrying (%s)",
            type(exc).__name__,
        )
        raise AllocatorHoldingsSyncTransientError(SFOX_FETCH_FAILED_NOTE) from exc

    rows: list[dict[str, Any]] = []
    unpriced: set[str] = set()

    for entry in balances:
        if not isinstance(entry, dict):
            # The row shape is pinned by tests/test_sfox_client.py; a non-dict
            # element is a contract violation we cannot read, so it becomes the
            # anonymous "unknown" entry rather than disappearing silently.
            unpriced.add("unknown")
            continue

        raw_ccy = entry.get("currency")
        code = raw_ccy.strip().upper() if isinstance(raw_ccy, str) else ""
        if not _SFOX_ASSET_CODE_RE.fullmatch(code):
            # We cannot name it and we cannot safely write it as a symbol, so
            # it becomes the anonymous "unknown" entry in the warning rather
            # than either an echoed hostile string or a silent disappearance.
            code = ""

        # Annotated Any: `.get` on a dict[str, Any] widens to `Any | None`, and
        # the float() below is deliberately allowed to see whatever the venue
        # sent — the except arm right beneath it IS the shape check.
        raw_qty: Any = entry.get("balance")
        try:
            qty = float(raw_qty)
        except (TypeError, ValueError):
            qty = math.nan
        if not math.isfinite(qty):
            # [A3] A null/NaN/garbage quantity has no honest USD value. Skip and
            # NAME it — coercing to 0.0 would be a fabricated zero inside an AUM
            # total. Deliberately NOT a hard failure (unlike the MT5 arm, whose
            # single row IS the whole contribution): failing the key here would
            # drop the rest of a healthy book over one malformed asset.
            logger.warning(
                "poll_allocator_positions: sfox balance for %s was not a finite "
                "number — skipping that asset, not valuing it",
                code or "unknown",
            )
            unpriced.add(code or "unknown")
            continue
        if qty <= 0:
            # A zero balance is not skipped MONEY — naming it would tell the
            # user their BTC was dropped when they hold no BTC.
            continue
        if not code:
            unpriced.add("unknown")
            continue
        if code not in STABLECOINS:
            unpriced.add(code)
            continue

        rows.append({
            "venue": exchange_name,
            "symbol": code,
            "holding_type": "spot",
            "side": "flat",
            "quantity": qty,
            # Cash-equivalent: the mark is exactly 1.0, so the USD value IS the
            # quantity — the same convention _fetch_spot_rows applies to this
            # very set of assets.
            "value_usd": qty,
            "mark_price": 1.0,
            # No basis and no derivative uPnL to report: None is the conforming
            # value; a 0.0 would read downstream as a real measured zero.
            "entry_price": None,
            "unrealized_pnl_usd": None,
            "cost_basis_usd": None,
            "raw_payload": _cap_raw_payload({"currency": code, "balance": qty}),
        })

    # 151 review WR-03 — BOUND the enumeration. `unpriced` is unbounded and its
    # members are VENUE-CONTROLLED text (`entry["currency"]`, allow-listed but up
    # to 16 chars each), and this string is written to `api_keys.sync_error`,
    # which AllocatorSyncStatus renders VERBATIM. An account holding 100+ assets
    # produced a multi-kilobyte wall of tickers where one sentence belongs. Name
    # a handful and COUNT the rest: the copy stays one readable sentence, and the
    # allocator still learns the true scale of what was skipped.
    named = sorted(unpriced)
    label = ", ".join(named[:_SFOX_MAX_NAMED_ASSETS])
    if len(named) > _SFOX_MAX_NAMED_ASSETS:
        label += f" and {len(named) - _SFOX_MAX_NAMED_ASSETS} more"
    warning = SFOX_UNPRICED_ASSETS_NOTE.format(assets=label) if unpriced else None
    return (rows, warning)


# The signature every non-ccxt holdings fetcher implements. It mirrors
# fetch_allocator_holdings' own contract — ``(rows, warning)`` — so a venue
# branch can emit rows, an honest skip, or (by raising
# AllocatorHoldingsSyncTransientError) a human-copy retry.
_NonCcxtHoldingsFetcher = Callable[
    [str, Any, str | None], Awaitable[tuple[list[dict[str, Any]], str | None]]
]

# AUM-02 — the venue → holdings-fetcher table. Keyed on the venue STRING,
# mirroring job_worker._make_exchange_client (the construction chokepoint this
# is the consumer half of). A venue in NON_CCXT_VENUES but absent HERE is an
# honest SKIP, never a crash — that gap is the whole class fix. Both venues the
# factory can build are registered here as of 151-04; the skip arm remains the
# standing contract for the NEXT venue added to the factory, so its first sync
# is an honest skip rather than an AttributeError in front of a user.
_NON_CCXT_HOLDINGS_FETCHERS: dict[str, _NonCcxtHoldingsFetcher] = {
    "mt5": _fetch_mt5_account_rows,
    "sfox": _fetch_sfox_balance_rows,
}


async def fetch_allocator_holdings(
    exchange_name: str, exchange: Any, api_key_id: str | None = None
) -> tuple[list[dict[str, Any]], str | None]:
    """D-01 + AUM-02: the ONE holdings chokepoint — dispatch, then fetch.

    The sfox-vs-mt5-vs-ccxt HOLDINGS decision lives in exactly ONE place: here.
    (Its construction counterpart is ``job_worker._make_exchange_client``; the
    two must stay in lockstep via ``closed_sets.NON_CCXT_VENUES``.) Dispatch is
    on the venue STRING — never ``isinstance``/``hasattr``, because a duck-typed
    probe silently re-opens this bug class the moment a future client grows a
    same-named method with different semantics, and because the venue name is
    already in hand at the only call site (``ctx.key_row["exchange"]``).

    ``api_key_id`` is threaded through for account-level venues, whose row needs
    an account-scoped ``symbol`` token: ``allocator_holdings`` is UNIQUE on
    (allocator_id, venue, symbol, asof) with NO api_key_id in the key, so two
    accounts on one venue writing the same symbol would upsert over each other
    and AUM would silently reflect one of them.

    Returns ``(rows, warning)`` where ``warning`` is None on full success and a
    string otherwise. The handler maps a non-None warning to
    sync_status='complete_with_warnings' and writes it to
    ``api_keys.sync_error`` — which the UI renders VERBATIM, so every warning
    this function returns must be end-user copy.

    On auth / rate-limit failures the ccxt path re-raises so the handler can map
    to sync_status ('revoked' / 'rate_limited' / 'error') per D-07. Deribit
    completes normally: spot returns [] (deferred) and derivatives render
    (Phase 71).
    """
    # ── AUM-02 venue dispatch (supersedes the MT5SYNC-01 hotfix no-op) ───────
    # MT5SYNC-01 (hotfix PR #667, 2026-08-06) stopgapped the PROD crash with an
    # isinstance(Mt5Session) no-op returning ([], None), on the reasoning that
    # holdings ingestion had no MT5 analog and that a live read here would sit
    # outside the derive path's lock discipline. Phase 151 supersedes BOTH
    # premises: there IS an analog (account_info().equity is exactly the
    # account-level USD anchor an allocator's book needs — and without it three
    # funded MT5 accounts contribute ZERO to AUM), and the terminal lock is now
    # importable from the leaf ``services.mt5_concurrency`` (plan 151-01), so a
    # holdings read shares the ONE registry the derive job serializes on. The
    # hotfix's real achievement — never let a raw AttributeError reach
    # sync_error — is preserved and generalized here: an unregistered non-ccxt
    # venue skips with END-USER copy instead of no-op-completing silently.
    fetcher = _NON_CCXT_HOLDINGS_FETCHERS.get(exchange_name)
    if fetcher is not None:
        return await fetcher(exchange_name, exchange, api_key_id)
    if exchange_name in NON_CCXT_VENUES:
        # Buildable by _make_exchange_client, but no holdings fetcher yet: skip
        # HONESTLY through the existing warning channel (zero new plumbing —
        # the handler already maps a warning to complete_with_warnings). NOTE:
        # a skip still reaches DONE, so `stamp_first_sync_success` fires for a
        # key that synced nothing. Conscious, accepted call: that RPC only gates
        # a one-shot PostHog onboarding event, and treating an honest skip as a
        # failure would be worse UX than a slightly early onboarding ping.
        return ([], UNSUPPORTED_VENUE_NOTE.format(venue=_venue_display(exchange_name)))

    spot_rows: list[dict[str, Any]] = []
    deriv_rows: list[dict[str, Any]] = []
    warning: str | None = None

    # Spot side — any failure (including Deribit Path B) re-raises to
    # the handler; partial success only applies to the derivative side.
    #
    # 151 review E1 — the derivative arm's posture, exactly: an exception the
    # HANDLER classifies deliberately re-raises untouched (see
    # _must_reach_handler_unwrapped — job_worker.classify_exception is the
    # authority on that, NOT a list kept here), and every OTHER exception is
    # converted to the fixed copy constant before it can reach the handler's
    # generic arm and be stamped as raw Python. Unlike the derivative arm this
    # is NOT partial success — there is no book without balances — so it raises
    # AllocatorHoldingsSyncTransientError, the type whose ``str()`` IS end-user
    # copy and which the handler retries.
    try:
        spot_rows = await _fetch_spot_rows(exchange_name, exchange)
    except AllocatorHoldingsSyncTransientError:
        raise  # already end-user copy naming its own cause (the EUR rates read)
    except Exception as exc:  # noqa: BLE001
        if _must_reach_handler_unwrapped(exc):
            raise
        logger.warning(
            "fetch_allocator_holdings: spot-side read failed for %s (%s) — "
            "surfacing end-user copy (AUM-02)",
            exchange_name,
            type(exc).__name__,
            exc_info=True,
        )
        raise AllocatorHoldingsSyncTransientError(
            SPOT_FETCH_FAILED_NOTE.format(venue=_venue_display(exchange_name))
        ) from exc

    try:
        deriv_rows = await _fetch_derivative_rows(exchange_name, exchange)
    except Exception as exc:  # noqa: BLE001
        # A PERMANENT failure is not partial success. This arm already re-raised
        # two of them (auth / permission → the handler's 'revoked' path) and
        # discarded the spot rows to do it; the predicate just completes that
        # same rule over the classifier's whole permanent set, so a geo-block or
        # a BadRequest can no longer be reported as "positions will retry
        # automatically" on a DONE job that will never retry into a different
        # answer. Everything the classifier would retry keeps the partial-
        # success posture below.
        #
        # RE-AFFIRMED 2026-08-08, after the raw-text regression that rode in with
        # this predicate. The alternative considered was restoring "permanent ⇒
        # partial success" for non-credential failures, so a healthy Binance spot
        # balance is not withheld from AUM because fetch_positions 4xx'd. Not
        # taken, for two reasons. (1) It needs a SECOND axis — "is this permanent
        # failure ALSO a key-level verdict?" — and a second hand-tuned axis is
        # exactly the mechanism that produced the regression being repaired.
        # (2) It is wrong for the venue where it would matter most: Deribit spot
        # is deferred (``_fetch_spot_rows`` returns [] with no network call), so
        # for Deribit this arm IS the whole book and "partial success" would
        # stamp complete_with_warnings on a key contributing nothing. ONE rule
        # instead: permanent ⇒ the key's sync failed; retryable derivative-only
        # failure ⇒ partial success. What the regression actually cost the user
        # was the COPY, and that is fixed at the write boundary (sync_error_copy)
        # rather than by re-opening the disposition.
        if _must_reach_handler_unwrapped(exc):
            raise
        # Review WR-01 — an OKX book without its derivative rows has the open profit
        # nowhere but in the spot ``eq``, so read the spot rows again WITHOUT the
        # ``cashBal`` override. Same posture as the spot read above if that fails.
        if getattr(exchange, "id", None) == "okx":
            try:
                spot_rows = await _fetch_spot_rows(
                    exchange_name, exchange, okx_cash_bal=False
                )
            except AllocatorHoldingsSyncTransientError:
                raise
            except Exception as spot_exc:  # noqa: BLE001
                if _must_reach_handler_unwrapped(spot_exc):
                    raise
                logger.warning(
                    "fetch_allocator_holdings: spot-side re-read failed for %s (%s) — "
                    "surfacing end-user copy (AUM-02)",
                    exchange_name,
                    type(spot_exc).__name__,
                    exc_info=True,
                )
                raise AllocatorHoldingsSyncTransientError(
                    SPOT_FETCH_FAILED_NOTE.format(venue=_venue_display(exchange_name))
                ) from spot_exc
        # Partial success: persist spot, surface the derivative-side failure as
        # sync_status='complete_with_warnings' via the handler.
        #
        # 151 review CR-03 — the warning is END-USER copy (it is rendered
        # verbatim by AllocatorSyncStatus), so it is the fixed copy constant and
        # never ``str(exc)``. The diagnosis stays in the log + the exception
        # chain, which is where an engineer reads it; the exception TYPE is
        # named in the log line so triage does not need the traceback to
        # classify it.
        logger.warning(
            "fetch_allocator_holdings: derivative-side read failed for %s (%s) "
            "— spot rows persisted, surfacing end-user copy (AUM-02)",
            exchange_name,
            type(exc).__name__,
            exc_info=True,
        )
        warning = DERIVATIVE_FETCH_FAILED_NOTE.format(
            venue=_venue_display(exchange_name)
        )
        if getattr(exchange, "id", None) == "okx":
            warning = OkxPositionsUnreadNote(warning)

    # MARKSOURCE D-02: a spot price gap is told to the user in fixed copy. When the
    # derivative arm also failed, both sentences survive, the derivative note first.
    if any(r.get("raw_payload", {}).get("price_gap") for r in spot_rows):
        gap_note = SPOT_PRICE_GAP_NOTE.format(venue=_venue_display(exchange_name))
        warning = gap_note if warning is None else type(warning)(f"{warning} {gap_note}")

    return (spot_rows + deriv_rows, warning)


async def day_has_position_rows(supabase_client: Client, api_key_id: str, asof_date: str) -> bool:
    """Whether an earlier poll of ``asof_date`` stored a position of this key."""

    def _read() -> bool:
        res = (
            supabase_client.table("allocator_holdings")
            .select("id")
            .eq("api_key_id", api_key_id)
            .eq("asof", asof_date)
            .eq("holding_type", "derivative")
            .limit(1)
            .execute()
        )
        return bool(res.data)

    return await db_execute(_read)


# 170.4 D-10 (founder 2026-10-11): D-08 ("One Key is One Strategy") holds end to end, so
# two live keys on one venue holding one symbol on the same day keep ONE ROW EACH. The
# `allocator_holdings` unique index and this upsert's conflict target therefore gain
# `api_key_id`. Keys that share one exchange account stay de-duplicated downstream by the
# same-account grouping (167.1.2); that is a read-side rule, not an ingestion one.
HOLDINGS_CONFLICT_TARGET = "allocator_id,venue,symbol,asof,api_key_id"


async def persist_allocator_holdings(
    supabase_client: Client,
    holdings: list[dict[str, Any]],
    allocator_id: str,
    api_key_id: str,
    asof_date: str,
) -> int:
    """INGEST-04 / D-10: idempotent upsert on (allocator_id, venue, symbol, asof, api_key_id).

    Stamps allocator_id / api_key_id / asof onto every row before the
    upsert so a caller can pass either the raw fetch_allocator_holdings
    output or a pre-stamped list. Re-running with identical input
    produces identical rows because the DB unique index + ON CONFLICT
    DO UPDATE converges.

    The conflict target carries ``api_key_id`` (D-10, founder 2026-10-11) so every live key
    keeps its own row. The upsert is made once: any error, a 42P10 included, propagates
    unchanged after that one call so ``sync_status`` records it.
    """
    if not holdings:
        return 0

    rows = [
        {
            **h,
            "allocator_id": allocator_id,
            "api_key_id": api_key_id,
            "asof": asof_date,
        }
        for h in holdings
    ]

    def _upsert(on_conflict: str) -> None:
        supabase_client.table("allocator_holdings").upsert(
            rows,
            on_conflict=on_conflict,
        ).execute()

    await db_execute(lambda: _upsert(HOLDINGS_CONFLICT_TARGET))
    return len(rows)


_ISO_DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def native_unpriced_day(payload: Any) -> str | None:
    """The day a ``native_unpriced:<key>`` record names, or ``None`` when ``payload`` is not
    one. Mirrors ``nativeUnpricedDay`` in ``src/lib/latest-holdings-per-key.ts``: the record
    needs ``native_unpriced`` true AND a recorded ISO day."""
    if not isinstance(payload, dict) or payload.get("native_unpriced") is not True:
        return None
    asof = payload.get("asof")
    return asof if isinstance(asof, str) and _ISO_DAY_RE.match(asof) else None


def read_native_unpriced_days(
    supabase_client: Client,
    allocator_id: str,
    api_key_ids: Sequence[str],
) -> dict[str, str]:
    """R2-WR-01 (D-02, D-08, D-17): for each of ``api_key_ids``, the LATEST day a poll
    declared that native-unit account unpriced (``persist_native_unpriced_marker``).

    The one Python reader of the marker, so the rule has one definition per runtime (the TS
    one is ``fetchNativeUnpricedDays``). A reader of a key's latest ``allocator_holdings`` row
    drops a key's rows dated BEFORE the returned day: they are priced at an older close than
    the poll just named. Rows on or after it stand (a later priced poll writes rows at its
    own, later, day), so the rule needs no "newest poll" bookkeeping.

    Synchronous, like the sibling helpers of its callers (``db_execute`` wraps it in the
    async ones). It RAISES on a failed read and never reports "no markers" for one: the
    caller decides what a failure costs it (the daily refresh fails its job, because its
    snapshot is first-writer-wins and a short read would pin the stale value for the day;
    a request-time reader logs and keeps its rows).
    """
    if not api_key_ids:
        return {}
    kinds = [NATIVE_UNPRICED_KIND_PREFIX + k for k in api_key_ids]

    # QUANTALYZE-2G (Phase 166.5.1, D-02a): this single select retries a transient
    # ReadTimeout through the synchronous twin (every caller runs in a worker thread).
    # Only the select is wrapped; a read that still fails after the budget raises as before.
    def _read() -> Any:
        return (
            supabase_client.table("allocator_equity_derived")
            .select("kind, payload")
            .eq("allocator_id", allocator_id)
            .in_("kind", kinds)
            .execute()
        )

    res = db_read_with_retry_sync(_read)
    day_by_key: dict[str, str] = {}
    for row in getattr(res, "data", None) or []:
        kind = row.get("kind")
        day = native_unpriced_day(row.get("payload"))
        if not isinstance(kind, str) or not kind.startswith(NATIVE_UNPRICED_KIND_PREFIX):
            continue
        if day is not None:
            day_by_key[kind[len(NATIVE_UNPRICED_KIND_PREFIX):]] = day
    return day_by_key


async def persist_native_unpriced_marker(
    supabase_client: Client,
    allocator_id: str,
    api_key_id: str,
    asof_date: str,
) -> None:
    """CR-01 (D-02, D-08, D-17): record that this poll, on ``asof_date``, found a native
    account's latest completed day unpriced and so wrote no row.

    One row per key (``native_unpriced:<api_key_id>``), overwritten by each such poll. It
    is never cleared: a reader drops only the key's rows dated BEFORE ``asof``, and a
    later priced poll writes rows dated on or after it, so a stale record hides nothing.
    A failed write raises into the handler's persist arm, so the poll fails loudly
    instead of leaving the earlier row counted at an older close.
    """

    def _upsert() -> None:
        supabase_client.table("allocator_equity_derived").upsert(
            {
                "allocator_id": allocator_id,
                "kind": NATIVE_UNPRICED_KIND_PREFIX + api_key_id,
                "payload": {"native_unpriced": True, "asof": asof_date},
                "computed_at": datetime.now(timezone.utc).isoformat(),
            },
            on_conflict="allocator_id,kind",
        ).execute()

    await db_execute(_upsert)
