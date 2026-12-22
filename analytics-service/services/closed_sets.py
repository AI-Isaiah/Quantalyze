"""Single source of truth for the analytics-service closed sets.

Python half of B8 (audit-2026-05-07 cross-cutting "closed-set discipline").
The TypeScript half lives in ``src/lib/closed-sets.ts`` (B8a). This module
exists so a closed set / composite-key derivation cannot be silently
re-widened or hand-copied across the analytics worker — the failure mode
flagged repeatedly by the audit (G12.A.3 conflated buy/sell/long/short as
bare ``str``; NEW-C01-09 booked phantom SHORTs from unrecognized sides;
NEW-C01-12 forked the stablecoin suffix list).

It imports nothing from the rest of ``services`` so it can be a leaf in the
import graph (no cycles): every consumer imports FROM here, never the
reverse.

Scope notes (deliberate boundaries — see B8b PR body):

* Trade ``side`` ({buy, sell}) and position direction/state are DISTINCT
  closed sets that audit G12.A.3 found conflated. They are mirrors of the
  DB CHECK constraints in migration 112 (``trades.side``) and the
  position-state column. Keep them separate here too.

* ``STABLECOINS`` is the "treat as cash / skip the price fetch" set. It is
  NOT the same concept as ``position_reconstruction._USD_QUOTE_CURRENCIES``
  (the set of quote currencies that count as USD-denominated for a
  quote-leg decision): DAI is a treat-as-cash stablecoin but almost never a
  perp quote leg, while FDUSD is a live Binance quote leg. Those two sets
  have intentionally different DAI/FDUSD membership and serve different
  decisions, so they are NOT folded together. Only the two genuinely
  same-semantic "treat-as-cash" definitions (equity reconstruction +
  allocator spot valuation) are unified through ``STABLECOINS`` here.
"""

import os
from typing import Literal

# ---------------------------------------------------------------------------
# sFOX server/worker go-live gate (Phase 122 / F2 — the STRUCTURAL gate).
#
# Python mirror of the TS `isSfoxEnabledServer()` in src/lib/closed-sets.ts.
# DISTINCT from the TS client-build flag NEXT_PUBLIC_SFOX_ENABLED (which gates
# only the wizard CARD offer): this reads the worker/server env SFOX_ENABLED and
# gates whether a sfox key is ADMITTED for validation (routers/exchange.py
# /validate-key) and for onboard/resync processing (routers/process_key.py's
# per-flow source whitelist) AT ALL. Fail-CLOSED: strict lower-cased "true" —
# unset / "" / "1" / "on" / "TRUE " all read OFF, so a sfox connect fails closed
# honestly (a clean 4xx "not yet available", NEVER a live balance probe, NEVER a
# false-verified draft) until the founder sets SFOX_ENABLED=true on the worker at
# go-live, in lockstep with the Vercel server env of the same name (121/122
# runbook). A `.strip().lower()` normalization is used (not raw `== "true"`) so a
# fat-fingered "true\n" / "True" deploy value still reads ON — this direction is
# safe because it can only ENABLE, and enabling is the founder's explicit intent.
# ---------------------------------------------------------------------------
SFOX_DISABLED_DETAIL = "sFOX integration is not yet available."


def sfox_enabled_server() -> bool:
    """True iff SFOX_ENABLED is set to "true" (fail-closed; see module note)."""
    return (os.getenv("SFOX_ENABLED") or "").strip().lower() == "true"


# ---------------------------------------------------------------------------
# MT5 server/worker go-dark gate + cross-plan error-detail contract (Phase 135
# / MT5SRC — the Q-C go-dark decision; verbatim clone of the sfox seam above).
#
# These three detail strings are the SHARED cross-plan contract consumed by the
# Phase-135 validate branch (plan 135-01 Mt5Adapter.validate) and the FastAPI
# `is_mt5` router branch + Next.js key routes (plans 03/04). They are defined
# HERE (the single closed-set source) so the copy cannot be silently re-worded
# or hand-forked across the worker + router.
#
# STRING-SAFETY INVARIANT (D: Q-B resolved): the wizardErrors.ts
# classifyKeyValidationError matcher is SUBSTRING-based. These three strings
# were collision-checked against every substring branch in that matcher
# ("signature", "invalid secret", "authentication failed", "invalid_credentials",
# "ip"+"allow", "rate", "429", "timeout", "could not verify", "permission scope",
# "probe", "trading", "withdraw") and collide with NONE. Any reword MUST re-run
# that collision check before landing — a stray "rate"/"trading"/"timeout"
# substring would silently mis-classify the MT5 failure.
# MT5_SERVER_UNKNOWN_DETAIL (below) is swept by an EXECUTABLE test,
# tests/test_mt5_server_known.py::test_server_unknown_detail_collides_with_no_cascade_needle,
# whose needle list also carries "master password", "broker server" and "etimedout".
#
# mt5_enabled_server() mirrors sfox_enabled_server byte-for-byte: fail-CLOSED
# strict lower-cased "true" (unset / "" / "1" / "on" / "TRUE " all read OFF), read
# per-call (never a module-load const) so a go-live env flip takes effect without
# a reimport. The seam ships DARK (Q-C) until the founder sets MT5_ENABLED=true at
# go-live (Phase 139), in lockstep with the Vercel server env of the same name.
# ---------------------------------------------------------------------------
MT5_DISABLED_DETAIL = "MT5 integration is not yet available."
MT5_MASTER_PASSWORD_DETAIL = (
    "MT5 master password detected — this login can place trades. Reconnect "
    "using your read-only investor password."
)
MT5_WRONG_SERVER_DETAIL = (
    "Broker server not found — check the exact server name shown in your MT5 "
    "terminal login window."
)

# Phase 164.6.6.3 D-09 / D-10 — the refusal for a broker server that is not on the
# curated list (`services/mt5_probe.py::assert_mt5_server_known`). ⛔ It must NOT
# contain the words "broker server": `wizardErrors.ts` has a `lower.includes("broker
# server")` branch (the one MT5_WRONG_SERVER_DETAIL above relies on) that would turn
# this into KEY_MT5_WRONG_SERVER. `tests/test_mt5_server_known.py::
# test_server_unknown_detail_collides_with_no_cascade_needle` sweeps every needle.
MT5_SERVER_UNKNOWN_DETAIL = (
    "Our MetaTrader terminals do not recognise this server yet. Check the "
    "spelling of the name; if it is right, we have been notified and will add it."
)

# Phase 265 (CARRIEDMEDIUMS) / `[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]` - the refusal when the
# session the validation just opened reports ANOTHER broker server than the one requested, OR
# reports none (absent, None, empty, blank): `assert_expected_server` refuses both, so the
# sentence must be true of both. Founder ruling 2026-12-06, "New retryable message": a distinct
# 424 `MT5_SERVER_MISMATCH`, still `recoverable`, replacing the NETWORK_UNAVAILABLE answer that
# told the user "try again" as if a network blip had happened. It is NOT the permanent
# `MT5_WRONG_SERVER`: the aliasing case (one trade server reachable under several access-point
# names) is unmeasured, so a correct input must not be blamed. Static: it interpolates no user
# text and no server value, does not claim the name is wrong, and does not claim nothing was
# sent to the broker (the sign-in happened). It says that submitting the same name again can
# end at the same place.
# ⛔ It is forwarded VERBATIM by the dashboard key forms, where a 4xx `detail` meets the
# TypeScript classifier's substring cascade, so it must hit no needle ("broker server" in
# particular, which would make it KEY_MT5_WRONG_SERVER);
# `tests/test_mt5_server_known.py::test_server_mismatch_detail_collides_with_no_cascade_needle`
# sweeps it.
MT5_SERVER_MISMATCH_DETAIL = (
    "We signed in, but your broker reported a different server name than the one you "
    "entered, or reported none. Check the server name against your MT5 login window, "
    "character for character. If it matches, submitting it again can end here too."
)

# Phase 225 (SIGNINREFUSED) - the refusal for a login-stage `last_error` of exactly -6
# (`RES_E_AUTH_FAILED`, "authorization failed" in the MT5 Python docs' `mt5lasterror_py`
# table). The broker ANSWERED and refused, so unlike `SIGN_IN_FAILED_DETAIL`
# (`services/exchange.py`, "did not complete") this may say so. Emitted ONLY by the
# validate surface (`routers/exchange.py::_validate_mt5_key_probe`); the poll paths never
# read it. -6 is the same answer for a wrong login, a wrong investor password and a wrong
# server, so the detail names all three and never claims one.
# ⛔ It is forwarded by the dashboard key forms, where a 4xx `detail` meets the TypeScript
# classifier's substring cascade, so it must hit no needle (`"broker server"` in
# particular, which would make it KEY_MT5_WRONG_SERVER); `tests/test_mt5_server_known.py::
# test_sign_in_refused_detail_collides_with_no_cascade_needle` sweeps it.
MT5_SIGN_IN_REFUSED_DETAIL = (
    "Your broker answered and refused this sign-in. Check the account number, the "
    "investor password and the server name."
)

# Phase 164.6.6.3.2 D-02 - the refusal when the validation terminal cannot take this
# check right now: it owes a scrub or a relaunch from an earlier check
# (`routers/exchange.py`, the owed-scrub gate), or it is still held when the interactive
# lease bound expires (`except Mt5TerminalBusyError`). Both used to answer
# NETWORK_UNAVAILABLE and told the user a network timeout.
# ⛔ It is forwarded VERBATIM by the dashboard key forms
# (`src/app/api/keys/validate-and-encrypt/route.ts`), so it is written for users: it
# names a duration and none of "terminal", "lease", "queue" or "lock" (WIZFORM-03).
# ⛔ It must be TRUE at BOTH emitters. At the owed-scrub gate nothing else is running,
# so it must never say another check is using the connection. "was busy and could not
# take this check yet" is true of an owed scrub and of a held lease alike.
# ⛔ CORRECTED 2026-11-19 (Phase 218): since Phase 218 its ONLY emitter is the held-lease
# `except Mt5TerminalBusyError` arm. The owed-scrub gate pays the scrub inline and refuses
# with MT5_TERMINAL_NOT_READY_DETAIL below instead. The paragraph above is kept as lineage.
# ⛔ Do not use the words "timeout" or "rate", "ip"+"allow", "probe", "trading" or
# "withdraw": `tests/test_mt5_server_known.py::
# test_terminal_busy_detail_collides_with_no_cascade_needle` sweeps every needle of the
# TypeScript classifier's substring cascade.
MT5_TERMINAL_BUSY_DETAIL = (
    "Our MetaTrader connection was busy and could not take this check yet. "
    "Try again in a minute."
)

# Phase 218 (SELFHEAL) - the refusal when the inline scrub could not make the validation
# terminal ready for THIS check. Emitted only by the owed gate in
# `routers/exchange.py::_validate_mt5_key_probe`: a scrub kind other than `scrubbed`, or
# (plan 02) a scrub that left less than the probe floor. The text is written to be true
# for both: the check did not run, and a retry in a minute is the remedy.
# ⛔ It is forwarded VERBATIM by the dashboard key forms, so, as for the BUSY detail above,
# it names none of "terminal", "lease", "queue" or "lock" (WIZFORM-03) and no needle of
# the TypeScript classifier's substring cascade; `tests/test_mt5_server_known.py::
# test_terminal_not_ready_detail_collides_with_no_cascade_needle` sweeps it.
# ⛔ It never says another check is using the connection: nothing else is running here.
MT5_TERMINAL_NOT_READY_DETAIL = (
    "Our MetaTrader connection could not be made ready for this check, so it did "
    "not run. Try again in a minute."
)


def mt5_enabled_server() -> bool:
    """True iff MT5_ENABLED is set to "true" (fail-closed; see module note)."""
    return (os.getenv("MT5_ENABLED") or "").strip().lower() == "true"


# ---------------------------------------------------------------------------
# WR-14 (Phase 164.6.4 round 3) — the kill-switch MISCONFIGURATION detector.
#
# mt5_enabled_server() above is fail-CLOSED on any value that is not exactly
# "true" — by design, and correct for the go-live gate it serves. But that
# means "1", "on" and "yes" read OFF exactly like a deliberate "" or "false":
# an operator who typed one of those MEANT to switch MT5 ON and got the kill
# switch instead. That is a MISCONFIGURATION, not a decision, and the ONE call
# site that classifies the difference (the session monitor's tick, which
# records a `not_measured` reading either way) needs to tell them apart so
# only a genuine decision is exempt from the blind-run escalation. This does
# NOT widen mt5_enabled_server() itself — every OTHER caller (the go-live
# gate in routers/exchange.py, routers/process_key.py,
# services/allocator_positions.py, services/job_worker.py,
# services/ingestion/long_fetch.py) keeps the strict fail-closed "true" match
# unchanged.
# ---------------------------------------------------------------------------
def mt5_enabled_is_deliberate() -> bool:
    """True only when MT5_ENABLED names a value the reader RECOGNISES as off.

    ⛔ `1`, `on`, `yes` are MISCONFIGURATIONS, not decisions: they read OFF
    (see `mt5_enabled_server`) and the operator meant ON. Only absent, blank
    or an explicit `false` is a DECISION.
    """
    return (os.getenv("MT5_ENABLED") or "").strip().lower() in ("", "false")


# ---------------------------------------------------------------------------
# smoothed_mtm worker kill-switch (Phase 134 — SAFE ROLLOUT of the v1.14 basis).
#
# The worker computes a THIRD factsheet basis (`smoothed_mtm`) at derive time for
# every options book (Phases 131-133). A STRUCTURAL mark-hole in that pass
# (`LedgerValuationError`) fails the WHOLE job — cash + MTM headlines included.
# This flag lets the smoothed pass ship DARK: gated OFF (the default), the
# smoothed THIRD pass is SKIPPED ENTIRELY in both the single-key and composite
# derive routes (no ledger build, no dense-marks fetch, no assert_ledger_complete,
# no persist, no metrics_json_by_basis["smoothed_mtm"] key), so a structural
# mark-hole can NEVER fail a real prod job until the founder flips it on after
# monitoring. Flag ON → behavior is exactly as v1.14 built it.
#
# ⚠️ Phase 252 (G252-MTM-PROMOTION): the COMPOSITE route no longer reads this flag. The
# founder's 2026-11-25 ruling makes the smoothed basis the headline candidate for an
# option-active composite, so `run_stitch_composite_job` runs the smoothed third pass
# whatever the flag says (GLB-3 still degrades every structural, budget and timeout
# failure). The flag still gates the SINGLE-KEY smoothed third pass and the strategy
# `pnl_basis='smoothed_mtm'` headline-config refusal in `run_derive_broker_dailies_job`.
# The paragraph above describes the flag's history; its live scope is single-key only.
#
# Read per-call (never a module-load const) so a test / go-live env change takes
# effect without a reimport. Fail-CLOSED with the SAME .strip().lower() == "true"
# normalization as sfox_enabled_server above: unset / "" / "1" / "on" / "TRUE "
# all read OFF; only an explicit "true" enables (the ENABLE-only tolerance is safe
# — it can only turn the dark basis on, the founder's explicit go-live intent).
# ---------------------------------------------------------------------------
def is_smoothed_mtm_enabled() -> bool:
    """True iff SMOOTHED_MTM_ENABLED is set to "true" (fail-closed; see note)."""
    return (os.getenv("SMOOTHED_MTM_ENABLED") or "").strip().lower() == "true"


# ---------------------------------------------------------------------------
# Trade side — the {buy, sell} fill action.
# Mirror of the DB CHECK on ``trades.side`` (migration 112). This is the
# action taken on a fill; it is NOT the resulting position direction (a
# hedge-mode short is OPENED via a 'sell' fill — G12.A.3).
# ---------------------------------------------------------------------------
TRADE_SIDES: tuple[str, str] = ("buy", "sell")
TRADE_SIDES_SET: frozenset[str] = frozenset(TRADE_SIDES)
Side = Literal["buy", "sell"]


def is_trade_side(value: object) -> bool:
    """True iff ``value`` is a recognized trade side ('buy'/'sell').

    Case-insensitive on the string form; non-strings are not sides. Mirrors
    the membership test used at the fill-ingest boundary and the equity
    replay guard so both agree on exactly one allowlist.
    """
    return isinstance(value, str) and value.lower() in TRADE_SIDES_SET


# ---------------------------------------------------------------------------
# Position direction / state.
# ``PositionDirection`` is the long/short discriminator of an OPEN position
# (what a fill establishes). ``PositionSide`` adds the resting 'flat' state
# used by the FIFO matcher. Renamed out of ``Side`` (2026-05-27 type
# hygiene) to stop the same-name/different-meaning collision with
# ``Side`` above.
# ---------------------------------------------------------------------------
POSITION_DIRECTIONS: tuple[str, str] = ("long", "short")
PositionDirection = Literal["long", "short"]
PositionSide = Literal["long", "short", "flat"]


# ---------------------------------------------------------------------------
# Stablecoins — the "treat as cash, mark at $1, skip the ticker fetch" set.
# Canonical for equity reconstruction + allocator spot valuation. See the
# module docstring for why ``_USD_QUOTE_CURRENCIES`` is deliberately NOT
# unified with this.
# ---------------------------------------------------------------------------
STABLECOINS: frozenset[str] = frozenset(
    {"USDT", "USDC", "DAI", "BUSD", "TUSD", "FDUSD", "USD"}
)

# Phase 291 FX-03: the euro-pegged assets. An exchange balance in one of these is valued at
# the ECB EUR rate for the day (1 EURC = 1 EURI = 1 EUR), never at $1 and never at the
# venue's ``{asset}/USDT`` ticker. Deliberately NOT in ``STABLECOINS`` (that set means
# "mark at $1"), so ``price_rule.is_stable_value`` is untouched. EURR is not a member: it
# stays where it is (P-13).
EUR_PEGGED: frozenset[str] = frozenset({"EUR", "EURC", "EURI"})

# NEW-C01-12: extra suffixes recognised ONLY by the holdings-symbol splitter
# (``split_holdings_symbol_to_base_quote``), so it can parse non-USDT-settled
# perps like ``ETHUSDe``. These are intentionally NOT in ``STABLECOINS``
# itself, which drives price-skip logic — a token like ``PYUSDETH`` must not
# be skipped as cash.
STABLECOIN_SPLIT_SUFFIXES: frozenset[str] = frozenset({"USDE", "PYUSD", "USDB"})

# Pre-sorted longest-first so a suffix splitter picks USDC/BUSD/etc before
# USD, avoiding false-positive substring matches.
STABLECOINS_LONGEST_FIRST: tuple[str, ...] = tuple(
    sorted(STABLECOINS | STABLECOIN_SPLIT_SUFFIXES, key=len, reverse=True)
)


# ---------------------------------------------------------------------------
# Crypto exchange venues — the "annualize on the crypto (√365) clock" set (#597).
# MD-01 (Fable code-review, Phase 105.1): single-sourced HERE precisely because it
# was hand-copied — the composite blend (``job_worker._COMPOSITE_CRYPTO_VENUES``)
# and the onboarding-teaser preview (``process_key._CRYPTO_VENUES``) held two
# independent literals of the SAME #597 decision. A new venue admitted to one only
# would drift the preview clock (√365) from the blend clock (√252) — the exact
# silent re-widening / hand-copy failure mode this module exists to prevent. Both
# now import from here. ``_COMPOSITE_DEGRADE_VENUES`` derives from it (minus deribit).
# SFOX-05: sfox is spot crypto — it annualizes on the crypto (√365) clock (#597)
# everywhere this canonical set is consumed (_resolve_asset_class → asset_class
# 'crypto'; the composite blend clock). Admitting it HERE (the single MD-01 source)
# proactively closes the known unknown-asset_class √252 blend-underestimation class
# for sfox: a sole sfox crypto leg can never be mis-annualized on the traditional
# clock. (The composite DEGRADABLE-member set is a DIFFERENT question — sfox has no
# ccxt reconstruction path — and is handled at job_worker._COMPOSITE_DEGRADE_VENUES.)
CRYPTO_VENUES: frozenset[str] = frozenset(
    {"deribit", "binance", "okx", "bybit", "sfox"}
)


# ---------------------------------------------------------------------------
# Non-ccxt venues — the "this venue is NOT a ccxt.Exchange" set (Phase 151 /
# AUM-02).
#
# MD-01 discipline (mirroring CRYPTO_VENUES above): this set MIRRORS the
# non-ccxt dispatch branches of ``job_worker._make_exchange_client`` — the
# SINGLE preflight construction chokepoint. That factory hands back a
# ``SfoxClient`` or an ``Mt5Session`` for these venues, neither of which has a
# ``fetch_balance`` / ``fetch_positions`` / ``id`` surface.
#
# ⚠️ A venue added to that factory WITHOUT being added here re-opens the AUM-02
# crash class: the object gets built, reaches the holdings consumer
# (``allocator_positions.fetch_allocator_holdings``), falls through to the ccxt
# body, and raises a raw ``AttributeError`` that the worker then stamps into the
# USER-VISIBLE ``api_keys.sync_error`` column. That is exactly the PROD defect
# (census 2026-08-05: all three founder MT5 keys carried
# "'Mt5Session' object has no attribute 'fetch_balance'"). Keep them in lockstep
# — ``tests/test_allocator_positions_non_ccxt.py`` asserts set equality against
# the factory's own source, so drift fails CI rather than PROD.
#
# Membership here means "do not use the ccxt path", NOT "cannot sync": a venue
# in this set with a registered fetcher in
# ``allocator_positions._NON_CCXT_HOLDINGS_FETCHERS`` syncs through that fetcher;
# one without a fetcher yet skips HONESTLY with end-user copy.
NON_CCXT_VENUES: frozenset[str] = frozenset({"mt5", "sfox"})
