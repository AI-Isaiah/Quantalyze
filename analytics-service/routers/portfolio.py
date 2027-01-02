import asyncio
import enum
import hashlib
import logging
import time
import uuid
from functools import partial
from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException, Request
from supabase import Client

from models.schemas import (
    BridgeRequest,
    PortfolioAnalyticsRequest,
    PortfolioAnalyticsResponse,
    PortfolioBridgeResponse,
    PortfolioOptimizerRequest,
    PortfolioOptimizerResponse,
    VerifyStrategyRequest,
    VerifyStrategyResponse,
)
from services.audit import log_audit_event
from services.benchmark import get_benchmark_returns, get_btc_closes
from services.db import chunked_in_query, get_supabase, one, paginated_select, rows
from services.dispersion import dispersing_corrwith, pairwise_correlation_or_none
from services.native_to_usd import (
    UsdSeriesConverter,
    native_units_by_id,
)
# PYAPI-05 — the shared status contract (analytics-service/docs/STATUS_CONTRACT.md).
from services.error_contract import RETRY_AFTER_SECONDS, service_error
# PYAPIFIX2-01 — the FLAT venue-transient shape. C7 (the verify-strategy verdict
# collapse) is the seventh member of the class whose other six live in
# routers/exchange.py; the shape rationale is documented at the C6 raise there.
from services.error_contract import VenueTransientHTTPException
from services.exchange import aclose_exchange, create_exchange, daily_pnl_read_verdict, fetch_all_trades, fetch_usdt_balance, get_and_clear_last_dq_flags, validate_key_permissions, PERMANENT_VALIDATION_ERROR_CODES
from services.metrics import (
    _safe_float,
    interval_matched_benchmark_pair,
    blend_periods_per_year,
    sanitize_metrics,
    sharpe_vol_status_from_backbone,
    total_return_from_equity,
)
from services.portfolio_metrics import compute_mwr, compute_period_returns
from services.portfolio_optimizer import _max_drawdown, find_improvement_candidates, generate_narrative
from services.portfolio_risk import (
    compute_attribution,
    compute_avg_pairwise_correlation_with_pairs,
    compute_correlation_matrix,
    compute_risk_decomposition,
    compute_rolling_correlation,
)
from services.transforms import trades_to_daily_returns
# Phase 164.6.6.2.2 (D-01, D-02, D-04): the one boundary from a stored
# strategy_analytics row to DAILY RETURNS, plus the endpoint-ratio scaffold the
# TWRs are read from.
from services.wealth_returns import daily_returns_from_row, equity_from_daily_returns
from services.weekend_market import blend_weekend_market, fold_weekends, risk_clock
# NEW-C19-07: OWN-membership cap lives in a shared module so every OWN-portfolio
# O(N^2) path imports the same guard (no router-to-router import / cycle).
from services.portfolio_limits import (
    MAX_PORTFOLIO_STRATEGIES as _MAX_PORTFOLIO_STRATEGIES,
    assert_portfolio_within_cap as _assert_portfolio_within_cap,
)
# PYAPI-03 — the canonical process-wide Limiter. This module used to declare its
# own ``Limiter(key_func=get_remote_address)``, giving all four of its routes
# (analytics, optimizer, bridge, verify-strategy) buckets keyed on the Railway
# EDGE ip (G-10/G-11) — platform-wide, in isolated ``memory://`` storage (G-3)
# that ``app.state.limiter`` could not see. The L-0045 comment below this import
# block was the existing in-file record of exactly this defect.
from services.rate_limit import limiter, tenant_or_platform_key

router = APIRouter(prefix="/api", tags=["portfolio"])
logger = logging.getLogger("quantalyze.analytics")


# ---------------------------------------------------------------------------
# HONEST-01 / D-162-4 (strict) — the catch-all's user copy.
# ---------------------------------------------------------------------------
# `portfolio_analytics.computation_error` is a USER-VISIBLE column: the
# portfolio dashboard's StaleWarning renders it verbatim
# (src/app/(dashboard)/portfolios/[id]/page.tsx). Until Phase 162 the catch-all
# wrote `f"{type(exc).__name__}: {str(exc)[:400]}"` into it, so a KeyError or a
# numpy broadcast error was shown to the account holder as an error message.
#
# The raw class + message are NOT lost — `logger.exception` at the catch-all
# already carries them with `exc_info=True`, which is the operator surface (log
# line + Sentry). Curating the user surface must not curate that one too; the
# standing api_keys.sync_error invariant
# (analytics-service/tests/test_allocator_positions.py) asserts both halves.
#
# ⚠️ Unlike the strategy side there is NO SQL bridge here: nothing downstream
# re-writes portfolio_analytics.computation_error from a job row, so this
# writer IS the boundary and a constant here is sufficient. (On the strategy
# side the equivalent boundary turned out to be the bridge — see migration
# 20260826120000 and 162-02-DECISION.md.)
PORTFOLIO_COMPUTE_FAILED_COPY = (
    "Portfolio analytics could not complete due to an unexpected error. "
    "Retry the computation."
)

# Phase 166.4.1 D-04 / D-05 (HONEST-01): why `benchmark_comparison` is empty.
# FIXED sentences, never `str(exc)`: both the comparison's `note` and
# `data_quality.benchmark_note` reach the account holder, and the exception text
# stays on the operator surface (`data_quality.benchmark_error`, the log).
BENCHMARK_NOTE_STALE = "benchmark unavailable: stale"
# Phase 222 ERRC-02 (founder 2026-11-25): written on the `(None, True)` exit of
# `get_benchmark_returns`, no price source and no cached day within 48 h. An
# outage, not a lag, so the comparison's `stale` is False: muted, not amber.
BENCHMARK_NOTE_NO_SOURCE = "benchmark unavailable: no price source"
BENCHMARK_NOTE_THIN = "benchmark unavailable: fewer than 30 shared days"
BENCHMARK_NOTE_ERROR = "benchmark unavailable: computation failed"


# Audit M-0620 — canonical enums for the literal strings the DB CHECK
# constraints enforce. The literals used to be hard-coded across the
# router; a typo like 'completed' instead of 'complete' would only
# surface at INSERT-time at the end of a 1-3 minute pipeline. These
# enums give the type system a chance to flag drift at edit time.

class ComputationStatus(str, enum.Enum):
    PENDING = "pending"
    COMPUTING = "computing"
    COMPLETE = "complete"
    FAILED = "failed"


class AlertType(str, enum.Enum):
    DRAWDOWN = "drawdown"
    CORRELATION_SPIKE = "correlation_spike"
    REGIME_SHIFT = "regime_shift"
    UNDERPERFORMANCE = "underperformance"
    CONCENTRATION_CREEP = "concentration_creep"
    REBALANCE_DRIFT = "rebalance_drift"


class AlertSeverity(str, enum.Enum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


def _to_utc_iso(value: datetime | pd.Timestamp) -> str:
    """Coerce a datetime or pd.Timestamp into a tz-aware UTC ISO string.

    Audit M-0621 — without a single coercion point, callers sprinkled
    `datetime.now(timezone.utc).isoformat()` and `pd.Timestamp.isoformat()`
    inconsistently. A naive pd.Timestamp .isoformat() produced a tz-naive
    string that Postgres TIMESTAMPTZ silently assumed UTC for; mixing the
    two surfaces was a wall-clock-shift hazard.
    """
    if isinstance(value, pd.Timestamp):
        if value.tzinfo is None:
            value = value.tz_localize(timezone.utc)
        else:
            value = value.tz_convert(timezone.utc)
        return str(value.isoformat())
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        else:
            value = value.astimezone(timezone.utc)
        return value.isoformat()
    raise TypeError(f"_to_utc_iso: unsupported value type {type(value).__name__}")

# Alert / matching thresholds. Named so config review and future tuning
# don't have to chase bare literals scattered through the file.
_DRAWDOWN_ALERT_THRESHOLD = -0.10        # drawdown ratio that triggers a medium alert
_DRAWDOWN_HIGH_SEVERITY_THRESHOLD = -0.20  # below this we mark the alert "high"
_CORRELATION_SPIKE_THRESHOLD = 0.70      # avg pairwise correlation that triggers a spike alert
_REGIME_SHIFT_DELTA_THRESHOLD = 0.15     # rolling-corr delta that triggers a regime_shift alert
_UNDERPERFORMANCE_GAP_THRESHOLD = 0.005  # min gap between worst and second-worst contribution
_CONCENTRATION_MULTIPLIER = 1.5          # weight_pct over equal-weight that flags concentration_creep
_REBALANCE_DRIFT_THRESHOLD = 0.05        # min weight drift to fire a rebalance_drift alert
_REBALANCE_DRIFT_HIGH_THRESHOLD = 0.10   # above this we mark the alert "high"

# Strategy matching (verify_strategy endpoint).
#
# audit-2026-05-07 H-0594 — bounded payload. The pre-fix limit of 100
# candidates × ~500-1000 daily {date,value} records per `returns_series`
# materialised up to 100k JSON objects into Python memory per
# verification call. Two-tier mitigation:
#   1. `_MATCH_CANDIDATE_LIMIT` shortlists to the 30 most-recent
#      published strategies (recency-ordered SELECT) before the heavy
#      `returns_series` fetch. Recency is a coarse signal but is
#      enough to bound a single call's memory while a follow-up
#      schema-level fix (per-strategy fingerprint column or a
#      lower-dimensional embedding) is sized.
#   2. `_MATCH_RETURNS_SERIES_MAX_POINTS` caps each `returns_series`
#      payload to its trailing N entries before the in-memory DataFrame
#      is built. A bad upstream write that ballooned a single series
#      to 10k+ records would otherwise still pin tens of MB per call
#      even with the candidate count capped.
_MATCH_CANDIDATE_LIMIT = 30
_MATCH_RETURNS_SERIES_MAX_POINTS = 750  # ~3 years of daily returns
_MATCH_CORRELATION_THRESHOLD = 0.95

# How long an analytics row can sit in 'computing' before a watchdog is
# allowed to reap it (queryable from the cron sweep).
_COMPUTING_ROW_STALE_MINUTES = 30


# Per-email sliding-window rate limit for verify_strategy.
#
# PYAPI-03 (2026-07-26): the slowapi decorator on this route no longer keys on
# the remote address — it keys on the verified tenant claim, falling back to the
# documented `platform:/api/verify-strategy` ceiling. The prose here used to say
# "IP-only limiting is decorative against rotated-IP attackers"; the sharper
# statement now is that the slowapi tier is a PLATFORM ceiling and cannot
# distinguish one submitter from another at all. This per-email window is
# therefore still the only per-submitter dimension. NOT distributed-safe across
# workers; the slowapi limiter remains authoritative for the global ceiling.
_VERIFY_STRATEGY_EMAIL_RATE_LIMIT = 5          # max per window
_VERIFY_STRATEGY_EMAIL_RATE_WINDOW_SEC = 3600  # 1 hour
# Bound on distinct emails tracked simultaneously. Without a cap an attacker
# submitting unique addresses could leak unbounded memory (review CR-1/PERF-2).
# When the cap is hit we evict the oldest-touched email (LRU-ish: dict insertion
# order is the activity order since we re-insert on every check).
_VERIFY_STRATEGY_EMAIL_CACHE_MAX = 10_000
_verify_strategy_email_attempts: dict[str, list[float]] = {}

# Per-user sliding-window rate limit for portfolio-bridge.
#
# audit-2026-05-07 L-0045 — slowapi's @limiter.limit("10/hour") on the
# bridge endpoint used get_remote_address by default. Behind Next.js
# Vercel-functions every request arrives from the same egress IP pool,
# so the 10/hour ceiling collapsed to a SINGLE bucket shared across
# every authenticated user — a noisy or hostile user could starve the
# bucket for everyone on the same IP. The Next.js per-user
# `bridge:${user.id}` Upstash limiter (src/app/api/bridge/route.ts:20,
# 5/min) is the only EFFECTIVE quota today; if that ever degrades
# (Upstash outage) or is bypassed by a future caller, the Python tier
# provides no per-user cap.
#
# PYAPI-03 (2026-07-26) — the IP key is GONE (see the decorator below), but
# L-0045's substance is NOT closed: without an `X-Tenant-Claim` on the wire the
# key falls to `platform:/api/portfolio-bridge`, which is one bucket by design
# rather than one bucket by accident. `src/lib/analytics-client.ts` minting the
# claim (a 140.2 obligation) is what turns this into a real per-user cap — at
# which point THIS in-process window becomes the redundant tier, not the only
# one. Keep it until then.
#
# In-process per-user limit is the defense-in-depth. Same cap+window
# as the email limiter; bound on distinct users tracked to keep memory
# safe; LRU-ish eviction via insertion-order re-insertion.
_BRIDGE_USER_RATE_LIMIT = 30           # max per window (covers expected legit usage)
_BRIDGE_USER_RATE_WINDOW_SEC = 3600    # 1 hour
_BRIDGE_USER_CACHE_MAX = 10_000
_bridge_user_attempts: dict[str, list[float]] = {}


def _check_sliding_window_rate(
    bucket_map: dict[str, list[float]],
    key: str | None,
    *,
    limit: int,
    window_sec: int,
    cache_max: int,
) -> bool:
    """Sliding-window per-key rate-limit check with LRU-bounded cache.

    Returns True if the key is under budget. Side-effects:
      * prunes expired timestamps from the key's bucket,
      * records the current attempt when under budget,
      * re-inserts the key to preserve insertion-order LRU semantics
        BOTH on the under-budget AND over-budget branches (audit
        2026-05-07 red-team finding — see below),
      * evicts oldest entries when `len(bucket_map) > cache_max`.

    Empty/None keys are passed through as `True` — the trust-boundary
    smell is handled by the caller's downstream filter (e.g. the
    ownership SELECT will 404 a missing user_id; the verify_strategy
    fast-path returns early on a missing email).

    Pure (no I/O). Uses `time.time()` (wall clock) rather than the
    process-local monotonic clock so a worker recycle / cold-start
    does NOT silently invalidate every stored timestamp
    (audit-2026-05-07 red-team L-0045: the monotonic clock restarts
    at 0 on a new process, which pushes every stored `now` outside
    the new cutoff window → all buckets prune to empty → free
    30-call quota refill on every restart). Wall clock is
    process-portable; the existing documented limitation (NOT
    distributed-safe across workers) remains — see
    `_check_bridge_user_rate` docstring.

    NOTE: the regression test
    `test_portfolio_bridge_rate_limit_uses_wall_clock_not_monotonic`
    inspects this function's source and asserts the literal
    `time`-dot-`monotonic` token is absent — keep references to the
    rejected clock prose-only ("monotonic clock") so the contract
    stays pinned without re-tripping the assertion.

    Audit-2026-05-07 red-team (HIGH conf 8): an over-budget key used
    to skip the `pop+reinsert` move-to-tail step (`bucket_map[key] =
    bucket` on an existing key does NOT change dict insertion order
    in CPython). With the key pinned at the dict head, a fresh
    `_BRIDGE_USER_CACHE_MAX` distinct attackers (or legitimate
    callers) would evict the rate-limited user's bucket via the
    `next(iter(bucket_map))` LRU pop — letting them start a brand
    new 30-call window. Both branches now refresh LRU position so
    rejected buckets compete fairly for the cache slot.

    Mirrors the prior duplicated `_check_bridge_user_rate` and
    `_check_verify_strategy_email_rate` bookkeeping so future tuning
    (e.g. switching to a deque or a distributed store) only touches
    one site.
    """
    if not key:
        return True
    now = time.time()
    cutoff = now - window_sec
    bucket = bucket_map.get(key, [])
    bucket = [t for t in bucket if t >= cutoff]
    if len(bucket) >= limit:
        # audit-2026-05-07 red-team HIGH — refresh LRU position even
        # on reject so a rate-limited user can't be evicted by a
        # wave of fresh callers and silently regain their quota.
        bucket_map.pop(key, None)
        bucket_map[key] = bucket
        while len(bucket_map) > cache_max:
            oldest = next(iter(bucket_map))
            bucket_map.pop(oldest, None)
        return False
    bucket.append(now)
    # Re-insert (move to dict-end) to preserve insertion-order LRU semantics.
    bucket_map.pop(key, None)
    bucket_map[key] = bucket
    while len(bucket_map) > cache_max:
        oldest = next(iter(bucket_map))
        bucket_map.pop(oldest, None)
    return True


def _check_bridge_user_rate(user_id: str | None) -> bool:
    """Return True if user_id is under the per-user bridge budget.

    Thin wrapper over `_check_sliding_window_rate` so the rate-limit
    bookkeeping stays in lockstep with the email limiter. Returning
    False means the caller should reject with HTTP 429 even though the
    slowapi IP-based limiter let the request through. Not
    distributed-safe across workers; the IP-based slowapi limit +
    Next.js per-user Upstash limit remain the authoritative bounds on
    multi-worker abuse, but same-process abuse from a single IP pool
    gets full per-user replay protection.

    A missing user_id is itself a trust-boundary smell (see L-0047)
    but we don't reject here — `.eq("user_id", req.user_id)` on the
    portfolios SELECT will 404 the request immediately.
    """
    return _check_sliding_window_rate(
        _bridge_user_attempts,
        user_id,
        limit=_BRIDGE_USER_RATE_LIMIT,
        window_sec=_BRIDGE_USER_RATE_WINDOW_SEC,
        cache_max=_BRIDGE_USER_CACHE_MAX,
    )


def _check_verify_strategy_email_rate(email: str) -> bool:
    """Return True if the email is under the per-email rate budget.

    Thin wrapper over `_check_sliding_window_rate`. Returning False
    means the caller should reject with HTTP 429 even though the
    IP-based limiter let the request through.
    """
    return _check_sliding_window_rate(
        _verify_strategy_email_attempts,
        email,
        limit=_VERIFY_STRATEGY_EMAIL_RATE_LIMIT,
        window_sec=_VERIFY_STRATEGY_EMAIL_RATE_WINDOW_SEC,
        cache_max=_VERIFY_STRATEGY_EMAIL_CACHE_MAX,
    )


# Audit H-0592 — in-process idempotency cache for verify_strategy. Keyed
# by (email, exchange, api_key fingerprint, idempotency_key) with a 24h TTL.
# api_key is hashed into the key (review SEC-2) so two callers sharing an
# email but using different keys can't read each other's cached response.
# Not distributed-safe across workers; the IP rate limit + per-email
# throttle remain the authoritative bound on multi-worker abuse, but
# same-process flaky-client retries get full replay protection.
_VERIFY_STRATEGY_IDEMPOTENCY_TTL_SEC = 24 * 3600
# Bound on simultaneously-cached idempotency responses. Reviewed under CR-2 /
# PERF-2 — without a cap the dict grows unbounded. Eviction follows the same
# insertion-order LRU pattern as the email cache.
_VERIFY_STRATEGY_IDEMPOTENCY_CACHE_MAX = 10_000
_verify_strategy_idempotency: dict[str, tuple[float, dict[str, Any]]] = {}


def _api_key_fingerprint(api_key: str | None) -> str:
    """Return a short hex digest of api_key for inclusion in the
    idempotency-cache key (review SEC-2). 12 hex chars (48 bits) is plenty
    of collision resistance for an in-process cache while staying short.
    """
    raw = (api_key or "").encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:12]


def _verify_strategy_idempotency_key(
    email: str, exchange: str, api_key: str | None, ik: str,
) -> str:
    return (
        f"{(email or '').strip().lower()}|{exchange}|"
        f"{_api_key_fingerprint(api_key)}|{ik}"
    )


def _verify_strategy_idempotency_lookup(
    email: str, exchange: str, api_key: str | None, ik: str,
) -> dict[str, Any] | None:
    key = _verify_strategy_idempotency_key(email, exchange, api_key, ik)
    entry = _verify_strategy_idempotency.get(key)
    if not entry:
        return None
    stored_at, response = entry
    # F5(b) (red-team HIGH7): use wall clock (time.time()) for TTL comparison,
    # consistent with the rate limiter (_check_*_rate). The prior monotonic
    # clock restarts at 0 on a worker recycle / cold start, which can make a
    # freshly-stored entry's `stored_at` read as far-future relative to the new
    # process clock (or far-past), inconsistent with how the rest of this module
    # measures elapsed time. Wall clock is process-portable.
    if time.time() - stored_at > _VERIFY_STRATEGY_IDEMPOTENCY_TTL_SEC:
        _verify_strategy_idempotency.pop(key, None)
        return None
    return response


def _verify_strategy_idempotency_store(
    email: str, exchange: str, api_key: str | None, ik: str, response: dict[str, Any],
) -> None:
    key = _verify_strategy_idempotency_key(email, exchange, api_key, ik)
    # Re-insert to preserve insertion-order LRU semantics.
    _verify_strategy_idempotency.pop(key, None)
    # F5(b): wall clock (time.time()) — consistent with the lookup TTL compare
    # and the rate limiter; monotonic restarts at 0 on a worker recycle.
    _verify_strategy_idempotency[key] = (time.time(), dict(response))
    while len(_verify_strategy_idempotency) > _VERIFY_STRATEGY_IDEMPOTENCY_CACHE_MAX:
        oldest = next(iter(_verify_strategy_idempotency))
        _verify_strategy_idempotency.pop(oldest, None)


def _build_monthly_returns(
    portfolio_returns_series: "pd.Series",
) -> dict[str, dict[str, float]]:
    """Build a {year: {month: period_return}} dict from a daily-returns series.

    audit-2026-05-07 L-0046 — single-pass cumulative-product accumulate
    followed by a dict-comprehension `(cum - 1.0)` finalize. Yields
    period returns per (year, month). The previous form mutated the
    same dict across two loops; a missed key in pass 2 would have left
    a cumulative product masquerading as a period return.

    audit-2026-05-07 red-team (MED conf 8) — input series may contain
    DUPLICATE dates. The shared boundary parser (`services.wealth_returns`)
    now sorts and dedupes the stored series, but a series built another way
    (a reindex against a non-unique DatetimeIndex, a repeated `date` key
    that reached the caller undeduped) would feed two
    entries for the same calendar day into the cumprod, double-counting
    that day's return in the bucket. We dedupe last-write-wins on the
    raw `(date, value)` stream BEFORE the cumprod so the bucket math
    is idempotent under unsorted / duplicated input. Callers SHOULD
    still pass a series with unique dates — this is defense-in-depth
    against the JSONB shape rather than a license to feed dirty data.

    Extracted so both the router and the regression tests drive the
    SAME code path (Rule 9 — tests verify intent, not a pasted copy
    of the implementation).
    """
    # Defensive last-write-wins dedupe on (year, month, day) — protect
    # against duplicate index entries upstream of the cumprod walk. Key
    # by tuple rather than a parallel `(date_key → (year, month))` dict:
    # the tuple IS the year+month carrier, so the cumprod walk reads
    # year/month directly off the key without a second lookup.
    # Stable tuple components (string year/month) sidestep pd.Timestamp
    # hashing quirks (e.g. same-day-different-tz) at our daily resolution.
    deduped: dict[tuple[str, str, str], float] = {}
    for d, v in portfolio_returns_series.items():
        if hasattr(d, "year"):
            year_str = str(d.year)
            month_str = str(d.month).zfill(2)
            day_str = str(d.day).zfill(2) if hasattr(d, "day") else ""
        else:
            year_str = str(d)[:4]
            month_str = str(d)[5:7]
            day_str = str(d)[8:10]
        deduped[(year_str, month_str, day_str)] = float(v)

    monthly_cumprod: dict[str, dict[str, float]] = {}
    for (year_str, month_str, _day), v in deduped.items():
        monthly_cumprod.setdefault(year_str, {}).setdefault(month_str, 1.0)
        monthly_cumprod[year_str][month_str] *= (1 + v)
    return {
        year_str: {month_str: cum - 1.0 for month_str, cum in months.items()}
        for year_str, months in monthly_cumprod.items()
    }


def _trim_returns_series(raw_series: list[Any] | None, cap: int | None = None) -> list[Any] | None:
    """Return the trailing `cap` entries of a JSONB returns_series list.

    audit-2026-05-07 H-0594 — verify_strategy's per-candidate
    `returns_series` payloads are trimmed to their trailing window
    before deserialization. Older history dilutes the recent-regime
    correlation signal verify_strategy is looking for, and trimming
    bounds the in-memory pd.DataFrame footprint when an upstream
    write ballooned a single series to 10k+ records.

    audit-2026-05-07 red-team (MED conf 8) — ALWAYS returns a fresh
    list when the input is a list. The pre-fix shape returned
    `raw_series[-cap:]` (a new list) on the trim path but the SAME
    reference on the no-trim path. Future enrichment loops that
    `trimmed.append(...)` would otherwise silently mutate the
    Supabase row's `returns_series` JSONB still held in
    `sa_result.data` — a subtle aliasing bug. The defensive copy
    eliminates the footgun. Non-list inputs (None / malformed JSONB)
    still pass through unchanged.

    Extracted so both the router and the regression test drive the
    SAME helper (Rule 9). `cap` defaults to
    `_MATCH_RETURNS_SERIES_MAX_POINTS`.
    """
    if cap is None:
        cap = _MATCH_RETURNS_SERIES_MAX_POINTS
    if not isinstance(raw_series, list):
        return raw_series
    if len(raw_series) > cap:
        return raw_series[-cap:]
    # Defensive copy on the no-trim path — see red-team finding above.
    return list(raw_series)


def _unwrap_secret(value: object) -> str | None:
    """Return the raw string behind a SecretStr (or a plain str), else None.

    Audit H-0535 — VerifyStrategyRequest.api_key/api_secret/passphrase are now
    pydantic.SecretStr. ``str(SecretStr)`` renders ``'**********'`` and a
    SecretStr is NOT an instance of ``str``, so any consumer that needs the
    raw bytes (the exchange handshake, the idempotency fingerprint, the log
    scrubber) MUST call ``.get_secret_value()``. This helper centralizes the
    unwrap so the three call sites stay in lockstep and tolerate a duck-typed
    plain-string stand-in (the redaction unit tests pass a MagicMock).
    """
    if value is None:
        return None
    getter = getattr(value, "get_secret_value", None)
    if callable(getter):
        secret = getter()
        return secret if isinstance(secret, str) else None
    if isinstance(value, str):
        return value
    return None


def _redact_credentials(message: str, req: "VerifyStrategyRequest") -> str:
    """Strip raw api_key / api_secret / passphrase substrings from a log line.

    CCXT auth-error messages embed the api_key verbatim in signature-mismatch
    strings. Without redaction those land in Sentry breadcrumbs that the PII
    scrubber doesn't touch.

    Audit H-0535 — the credential fields are pydantic.SecretStr. We unwrap via
    ``_unwrap_secret`` (``.get_secret_value()``) BEFORE the substring match.
    The previous ``isinstance(needle, str)`` guard would have silently skipped
    every SecretStr (which is not a str), turning redaction OFF and re-leaking
    the raw secret into logs/Sentry. The unwrap restores the scrub; the
    ``len(...) >= 6`` floor still suppresses noisy short-string matches.
    """
    safe = message
    for needle in (
        _unwrap_secret(getattr(req, "api_key", None)),
        _unwrap_secret(getattr(req, "api_secret", None)),
        _unwrap_secret(getattr(req, "passphrase", None)),
    ):
        if needle and isinstance(needle, str) and len(needle) >= 6:
            safe = safe.replace(needle, "[REDACTED]")
    return safe

# Cron concurrency guard: allow at most 3 simultaneous portfolio computations.
# NOTE: asyncio.Semaphore is process-local. Multi-worker/multi-pod deployments rely
# on the DB-level in-flight row check instead. The semaphore limits within-process burst.
_compute_semaphore = asyncio.Semaphore(3)


def _build_normalized_weights(portfolio_strategies: list[dict[str, Any]]) -> dict[str, float]:
    """Build a normalized weight map from portfolio_strategies rows.

    Replaces three near-identical inline copies across _compute_portfolio_analytics,
    portfolio_optimizer, and portfolio_bridge (audit M-0624).

    NEW-C19-05: use `is not None` instead of truthiness so an explicit
    current_weight=0 (paused strategy) is preserved as 0.0, not silently
    promoted to 1.0 as if unset.  A 0-weight strategy must stay 0-weight —
    it must not become the dominant allocation after renormalization.

    review-fix SF-F3: log a WARNING when all strategies are 0-weight (e.g. all
    paused).  The `or 1.0` fallback is still mathematically correct (produces an
    all-zeros normalized vector) but the flat portfolio_returns_series that
    results is indistinguishable from "no movement" in the dashboard.  The
    warning makes this state visible to ops so a migration that accidentally
    zeros all current_weight values is not invisible.
    """
    raw = {
        row["strategy_id"]: float(row["current_weight"]) if row.get("current_weight") is not None else 1.0
        for row in portfolio_strategies
    }
    total = sum(raw.values())
    if total == 0.0:
        logger.warning(
            "_build_normalized_weights: all %d strategies have current_weight=0.0 "
            "(all paused?); portfolio return series will be flat. "
            "sids=%s",
            len(raw),
            list(raw.keys()),
        )
    total = total or 1.0
    return {sid: w / total for sid, w in raw.items()}


def _asset_classes_by_id(
    portfolio_strategies: list[dict[str, Any]],
    candidate_rows: list[dict[str, Any]],
) -> dict[str, str | None]:
    """{strategy_id: strategies.asset_class} for a portfolio's rows (embedded
    ``strategies(asset_class)``) and for published-candidate rows (own column).

    WR-01: handed to the scorers so each blend's Sharpe is annualized on the
    blend's risk clock. A row with no readable class maps to None (252).
    """
    classes: dict[str, str | None] = {
        row["strategy_id"]: (row.get("strategies") or {}).get("asset_class")
        for row in portfolio_strategies
    }
    classes.update({row["id"]: row.get("asset_class") for row in candidate_rows})
    return classes


def _series_to_curve(series: pd.Series) -> list[dict[str, Any]]:
    """Serialize a cumprod Series into JSON-shaped equity-curve records.

    Replaces two duplicated comprehensions in _compute_portfolio_analytics and
    verify_strategy (audit M-0625).
    """
    return [
        {"date": d.isoformat(), "value": _safe_float(float(v))}
        for d, v in series.items()
    ]


# ---------------------------------------------------------------------------
# Internal computation helper (also callable from the cron module)
# ---------------------------------------------------------------------------

async def _compute_portfolio_analytics(portfolio_id: str) -> dict[str, Any]:
    """Compute full portfolio analytics and persist the result.

    Inserts a new portfolio_analytics row (immutable history — no upsert).
    Returns the final analytics payload on success.
    Raises HTTPException on unrecoverable errors.
    """
    supabase = get_supabase()

    # @audit-skip: compute-job state row. portfolio_analytics is the
    # immutable-history table backing the dashboard; each compute run
    # writes a new row. Not a user-intent mutation — the user's
    # "compute my portfolio analytics" intent doesn't map 1:1 to this
    # row (the row is internal bookkeeping).
    # PI-07: the partial UNIQUE index
    # `portfolio_analytics_one_computing_per_portfolio` (migration 98-01)
    # permits only one 'computing' row per portfolio. When two workers race,
    # the loser's INSERT raises a PostgREST error carrying SQLSTATE 23505 —
    # that is the fence WORKING, not a failure. Absorb it into the EXISTING
    # in-flight 409 semantics (byte-identical detail to the pre-SELECT 409 in
    # portfolio_analytics()). This is the single choke point that BOTH the
    # public POST route and the cron recompute path funnel through.
    try:
        insert_result = supabase.table("portfolio_analytics").insert(
            {"portfolio_id": portfolio_id, "computation_status": ComputationStatus.COMPUTING.value}
        ).execute()
    except Exception as exc:
        # Reuse the repo's own 23505 detection (mirrors the rebalance_drift
        # dedup guard below). supabase-py raises a PostgREST APIError exposing
        # `.code`; some driver paths surface the SQLSTATE only in the message,
        # so we also check the text. Narrow-swallow: anything that is NOT a
        # unique violation (RLS / FK / connectivity) re-raises bare (fail-loud).
        code = getattr(exc, "code", None)
        msg = str(exc)
        if code == "23505" or "23505" in msg or "duplicate key" in msg.lower():
            logger.info(
                "portfolio %s lost the computing-row race (PI-07 fence "
                "portfolio_analytics_one_computing_per_portfolio); another "
                "compute is already in-flight",
                portfolio_id,
            )
            raise HTTPException(
                status_code=409,
                detail="Analytics computation already in progress for this portfolio",
            ) from exc
        raise

    if not insert_result.data:
        # PYAPI-05 S-19: SERVICE-TRANSIENT. The INSERT did not raise — PostgREST
        # simply returned no representation. Nothing about the request is wrong
        # and nothing is permanently broken, so telling the caller "do not
        # retry" (which is what a 500 means under R-1) is false about a
        # condition that clears in seconds.
        raise service_error(
            503,
            "ANALYTICS_ROW_NOT_CREATED",
            dependency="supabase",
            retryable=True,
            retry_after=RETRY_AFTER_SECONDS["supabase"],
            detail="Could not start the analytics computation — please retry.",
        )

    analytics_id = rows(insert_result)[0]["id"]

    def _fail(error_msg: str) -> None:
        """Write a terminal FAILED state onto this portfolio's analytics row.

        ⛔ `error_msg` is USER COPY and nothing else. It lands in
        `portfolio_analytics.computation_error`, which the portfolio dashboard's
        StaleWarning renders verbatim. Every call site must pass a fixed
        sentence (or one interpolating values the user already knows, like their
        own strategy count) — never `str(exc)`, never a type name, never a
        scrubbed exception. Scrubbing removes secrets; it does not turn an
        internal into something worth showing someone. HONEST-01 / D-162-4.
        """
        # @audit-skip: compute-job failure state.
        # error_msg is bounded to ~500 chars to keep the column readable.
        supabase.table("portfolio_analytics").update(
            {
                "computation_status": ComputationStatus.FAILED.value,
                "computation_error": error_msg[:500],
            }
        ).eq("id", analytics_id).execute()

    try:
        ps_result = supabase.table("portfolio_strategies").select(
            "strategy_id, current_weight, allocated_amount, strategies(id, name, asset_class)"
        ).eq("portfolio_id", portfolio_id).execute()

        portfolio_strategies = rows(ps_result)
        if not portfolio_strategies:
            _fail("No strategies found in portfolio.")
            raise HTTPException(status_code=400, detail="No strategies found in portfolio")

        # NEW-C19-07: reject oversized portfolios BEFORE the O(N^2) cov/
        # correlation work + N×N JSONB persist below. _fail records the
        # refusal on the analytics row (mirrors the empty-check above) so the
        # status is observable, then 413 short-circuits the compute.
        if len(portfolio_strategies) > _MAX_PORTFOLIO_STRATEGIES:
            _msg = (
                f"Portfolio has {len(portfolio_strategies)} strategies; the "
                f"maximum supported for analytics is {_MAX_PORTFOLIO_STRATEGIES}."
            )
            _fail(_msg)
            raise HTTPException(status_code=413, detail=_msg)

        strategy_ids = [row["strategy_id"] for row in portfolio_strategies]

        # Build weight map (default equal weight if not set)
        weights = _build_normalized_weights(portfolio_strategies)

        strategy_names = {
            row["strategy_id"]: (row.get("strategies") or {}).get("name", row["strategy_id"])
            for row in portfolio_strategies
        }

        # D-23: `data_quality_flags` rides the SAME row as `returns_series`, so a
        # BTC-denominated strategy's `native_unit` is read beside the series it
        # describes (never from another query that could disagree).
        # D-04: only columns `strategy_analytics` really has. It carries no
        # `equity_curve` and no `total_aum` (the old select named both, so the
        # query could not run against PROD). `returns_series` is the stored
        # cumulative CURVE, so it is never weighted as returns directly: the
        # shared boundary below reads it (and `daily_returns`, which wins) as
        # daily returns first.
        sa_result = supabase.table("strategy_analytics").select(
            "strategy_id, returns_series, daily_returns, data_quality_flags"
        ).in_("strategy_id", strategy_ids).execute()

        analytics_rows = {row["strategy_id"]: row for row in rows(sa_result)}

        strategy_returns: dict[str, pd.Series] = {}
        strategy_equity: dict[str, pd.Series] = {}
        strategy_twrs: dict[str, float] = {}

        # D-07: a strategy's AUM in this portfolio is what the allocator put in it,
        # `portfolio_strategies.allocated_amount`. (`strategy_analytics` has no
        # `total_aum`, and `strategies.aum` is the strategy's own book, not this
        # allocation.) NEW-C19-06 is kept: `is not None`, never a truthiness test,
        # so a genuine 0 allocation counts as a known reporter and a null does not.
        # It is filled HERE, from the portfolio rows, BEFORE the per-strategy
        # analytics loop below: a strategy that has an allocation but no
        # `strategy_analytics` row (or no usable returns) still counts toward the
        # total, because the loop's `if not row: continue` would skip it.
        strategy_aum: dict[str, float] = {
            row["strategy_id"]: float(row["allocated_amount"])
            for row in portfolio_strategies
            if row.get("allocated_amount") is not None
        }

        # Telemetry — record sids dropped at each step so the persisted
        # analytics row can flag partial-data computations. Project memory
        # (v0.17.1 KPI-17 saga, PRs #95-#100) flagged the silent-drop pattern;
        # we now warn-log AND persist counts so the dashboard can render a
        # "computed from N of M strategies" badge instead of silently degrading.
        missing_analytics_sids: list[str] = []
        missing_returns_sids: list[str] = []
        # D-04: an equity is DERIVED from every strategy's returns below, so no
        # strategy that has returns lacks one and this producer leaves the list
        # empty. The key and the wiring that reads the local list (partial_data,
        # the analytics_payload handed to generate_narrative, data_quality) stay
        # so the persisted shape is unchanged; they simply never fire from this
        # cause any more.
        missing_equity_sids: list[str] = []

        for sid in strategy_ids:
            row = analytics_rows.get(sid)
            if not row:
                missing_analytics_sids.append(sid)
                continue

            s = daily_returns_from_row(row, name=sid, keep_absent=True)
            if s is not None:
                strategy_returns[sid] = s
            else:
                missing_returns_sids.append(sid)

        if missing_analytics_sids:
            logger.warning(
                "portfolio %s missing strategy_analytics rows for %d/%d strategies: %s",
                portfolio_id, len(missing_analytics_sids), len(strategy_ids),
                missing_analytics_sids,
            )
        if missing_returns_sids:
            logger.warning(
                "portfolio %s missing returns_series for %d strategies: %s",
                portfolio_id, len(missing_returns_sids), missing_returns_sids,
            )
        if missing_equity_sids:
            logger.warning(
                "portfolio %s missing equity_curve for %d strategies: %s",
                portfolio_id, len(missing_equity_sids), missing_equity_sids,
            )

        # D-23 (founder, 2026-10-07): no blend weights a raw BTC return beside USD
        # ones. The weighted sum below, the correlation / covariance / risk
        # decomposition, the attribution and the equity curve all weight what
        # they are given, so every native-unit series is converted to USD HERE,
        # before any of them. A BTC strategy that cannot be converted (no BTC
        # price source) is dropped through the missing-series path, never
        # weighted raw and never as a flat account.
        _usd = UsdSeriesConverter(get_btc_closes)
        _native_units = native_units_by_id(analytics_rows.values())
        strategy_returns, _unconvertible_sids = await _usd.convert(
            strategy_returns, _native_units
        )
        for sid in _unconvertible_sids:
            missing_returns_sids.append(sid)
        for sid, blend_series in strategy_returns.items():
            # D-04: every strategy's TWR (the attribution input) is the endpoint
            # ratio of an equity built from the SAME returns that enter the blend,
            # i.e. prod(1 + r) - 1 over the post-boundary, post-conversion series.
            # No stored curve is read, so a native-unit strategy's TWR is already
            # in USD and every TWR covers the same days (1..n).
            strategy_equity[sid] = equity_from_daily_returns(blend_series)

        if not strategy_returns:
            _fail("No returns data available for strategies in this portfolio.")
            raise HTTPException(status_code=400, detail="No returns data available")

        # Renormalize weights to only the strategies that have data.
        # Without this, a missing high-weight strategy silently suppresses all returns
        # (e.g., 80% weight strategy missing → surviving 20% still gets 0.2× multiplier).
        # We persist the dropped sids on the analytics row so the UI can render a
        # "computed from N of M strategies" badge — silent renormalization to 100%
        # is the canonical KPI-17 anti-pattern (project memory).
        dropped_weight_total = sum(
            w for sid, w in weights.items() if sid not in strategy_returns
        )
        available_sids = set(strategy_returns.keys())
        weights = {sid: w for sid, w in weights.items() if sid in available_sids}
        total_available_w = sum(weights.values()) or 1.0
        weights = {sid: w / total_available_w for sid, w in weights.items()}

        # Compute TWR per strategy
        for sid, eq in strategy_equity.items():
            twr = total_return_from_equity(eq)
            if twr is not None:
                strategy_twrs[sid] = twr

        # Build portfolio-level daily returns
        all_dates = sorted(
            set(d for s in strategy_returns.values() for d in s.index)
        )
        if len(all_dates) < 2:
            _fail("Insufficient return history across portfolio strategies.")
            raise HTTPException(status_code=400, detail="Insufficient return history")

        # fillna(0) treats days with no trade record as flat performance.
        # This slightly suppresses measured vol/drawdown on short or sparse strategies.
        # A future improvement: use intersection-only dates (dropna instead of fillna).
        df = pd.DataFrame(strategy_returns).reindex(all_dates).fillna(0)
        w_arr = np.array([weights.get(sid, 0) for sid in df.columns])
        portfolio_returns_series = pd.Series(
            (df.values * w_arr).sum(axis=1),
            index=df.index,
            name="portfolio",
        )

        # Portfolio TWR over the SAME window as the per-strategy TWRs above, which
        # `compute_attribution` compares it with: prod(1 + p_k) - 1 over every
        # blended day (days 1..n). The old `(1 + p).cumprod()` fed straight to
        # `total_return_from_equity` is an endpoint ratio that drops the first
        # blended day (that function's day-0 exclusion fits a STORED equity curve,
        # whose first point is a level, not a return). Deliberate behaviour
        # change: the displayed portfolio TWR now includes the first blended day.
        portfolio_twr = total_return_from_equity(
            equity_from_daily_returns(portfolio_returns_series)
        )

        # Period returns
        period_returns = compute_period_returns(portfolio_returns_series)

        # Correlation matrix + rolling + avg pairwise
        corr_matrix = compute_correlation_matrix(dict(strategy_returns))
        rolling_corr = compute_rolling_correlation(dict(strategy_returns))
        # Round-1 WR-03 / SFH MEDIUM-1: the average covers only the DEFINED
        # pairs (a leg that does not disperse is masked by C1), so the count of
        # pairs it used is recorded in data_quality beside it.
        avg_pairwise_corr, avg_corr_pairs_used, avg_corr_pairs_total = (
            compute_avg_pairwise_correlation_with_pairs(corr_matrix)
        )

        # Risk decomposition + attribution
        ordered_sids = list(df.columns)
        ordered_weights = [weights.get(sid, 0) for sid in ordered_sids]

        # Covariance matrix for risk decomposition.
        #
        # NEW-C19-04: gate on OVERLAP (dropna) rather than UNION length.
        # `df` was built with .reindex(all_dates).fillna(0), so `len(df)` is
        # the UNION of dates across all strategies — two strategies with 100
        # disjoint days each yield len(df)==200 and previously passed the >5
        # gate.  The resulting cov() off-diagonals collapse toward 0 and
        # on-diagonals dilute (numerator contains many synthetic 0-returns),
        # producing fabricated "confident" risk numbers exactly as the comment
        # above intends to prevent.
        #
        # Fix: count rows where every strategy has a real return (`dropna`),
        # and compute cov() from that overlap-only frame.  The fillna(0) `df`
        # is still used for the portfolio_returns_series weighted sum (preserving
        # existing flat-performance semantics); only the risk-decomposition
        # covariance path is tightened here.
        overlap_df = pd.DataFrame(strategy_returns).dropna()
        cov_history_sufficient = len(overlap_df) > 5
        # M-0707: compute_correlation_matrix returns an all-None matrix (shaped
        # like a real result) when there are <2 strategies OR the dropna overlap
        # is <10 rows — on the dashboard that is indistinguishable from
        # RLS-stripped data or a compute failure. Surface a data_quality flag
        # (mirrors cov_history_sufficient) so the UI can render an explicit
        # insufficient-overlap state. Mirrors compute_correlation_matrix's own
        # gates (len(ids) < 2, len(df) < 10).
        correlation_history_sufficient = (
            len(strategy_returns) >= 2 and len(overlap_df) >= 10
        )
        if cov_history_sufficient:
            # Build weights aligned to overlap_df columns.  overlap_df is built
            # from the same strategy_returns dict as df, so columns are identical;
            # we re-derive the list here to keep overlap_sids / overlap_weights
            # self-consistent rather than relying on the outer ordered_sids.
            overlap_sids = list(overlap_df.columns)
            overlap_weights = [weights.get(sid, 0) for sid in overlap_sids]
            cov_matrix = overlap_df.cov().values
            risk_decomp_raw = compute_risk_decomposition(overlap_weights, cov_matrix)
            # Re-sync ordered_sids / ordered_weights to the overlap frame so
            # the risk_decomp annotation loop below iterates the right columns.
            ordered_sids = overlap_sids
            ordered_weights = overlap_weights
        else:
            cov_matrix = None
            risk_decomp_raw = []
            logger.warning(
                "portfolio %s has %d days of full overlap (<6); skipping risk decomposition",
                portfolio_id, len(overlap_df),
            )

        # Annotate risk decomposition with strategy names and weight pcts
        risk_decomp = []
        for i, rd in enumerate(risk_decomp_raw):
            sid = ordered_sids[i]
            risk_decomp.append({
                **rd,
                "strategy_id": sid,
                "strategy_name": strategy_names.get(sid, sid),
                "weight_pct": _safe_float(ordered_weights[i] * 100),
            })

        # Attribution — drop strategies that lack a TWR. Defaulting to 0.0
        # fabricated allocation_effect numbers for missing-data strategies
        # (w * (0 - portfolio_twr)) that the narrative could then pick up as
        # "driven by X" when X actually has no measured return.
        attribution_pairs = [
            (sid, w) for sid, w in zip(ordered_sids, ordered_weights)
            if sid in strategy_twrs
        ]
        if attribution_pairs:
            attr_sids = [p[0] for p in attribution_pairs]
            attr_weights = [p[1] for p in attribution_pairs]
            attr_twrs = [strategy_twrs[sid] for sid in attr_sids]
            port_twr_for_attr = portfolio_twr or 0.0
            attribution_raw = compute_attribution(attr_weights, attr_twrs, port_twr_for_attr)
        else:
            attr_sids = []
            attribution_raw = []

        attribution = []
        for i, attr in enumerate(attribution_raw):
            sid = attr_sids[i]
            attribution.append({
                **attr,
                "strategy_id": sid,
                "strategy_name": strategy_names.get(sid, sid),
            })

        # Benchmark comparison (BTC)
        benchmark_comparison = None
        benchmark_error: str | None = None
        # Phase 166.4.1 D-04 / D-05 / R-02: one fixed sentence names why the
        # comparison is empty. Initialised before the `try` so neither local is
        # unbound when `get_benchmark_returns` itself raises.
        benchmark_stale: bool = False
        benchmark_note: str | None = None
        # WR-01 (founder rule): risk is annualized by frequency, and a blend uses
        # 365 if ANY strategy blended into it is crypto, else 252. Read from the
        # strategies actually blended (post-drop), not the whole membership.
        blend_ppy = blend_periods_per_year(
            (row.get("strategies") or {}).get("asset_class")
            for row in portfolio_strategies
            if row["strategy_id"] in strategy_returns
        )
        risk_ppy, fold = risk_clock(
            blend_ppy, blend_weekend_market(analytics_rows.values(), strategy_returns)
        )
        # The days every risk figure reads, the BTC correlation included.
        risk_series = fold_weekends(portfolio_returns_series) if fold else portfolio_returns_series

        try:
            # Phase 170.2 (SC-5): read the benchmark from the first date of the
            # series it is paired with, not a fixed trailing window.
            _bench_since = (
                portfolio_returns_series.index.min().date()
                if not portfolio_returns_series.empty
                and isinstance(portfolio_returns_series.index, pd.DatetimeIndex)
                else None
            )
            benchmark_rets, benchmark_stale = await get_benchmark_returns(
                "BTC", since=_bench_since
            )
            if benchmark_rets is None:
                benchmark_note = BENCHMARK_NOTE_NO_SOURCE
            elif benchmark_stale:
                benchmark_note = BENCHMARK_NOTE_STALE
            else:
                # Phase 166.4.1 D-02: the 166.4 D-A interval pair, the same one
                # every strategy-level benchmark metric reads. A weekday-only
                # portfolio pairs each Monday with BTC's compounded return over
                # (Friday, Monday], so the weekend moves are no longer dropped
                # by an inner join on the two date indexes. The 30-day gate
                # below counts PAIRED rows.
                aligned, b_aligned = interval_matched_benchmark_pair(portfolio_returns_series, benchmark_rets)
                if len(aligned) < 30:
                    benchmark_note = BENCHMARK_NOTE_THIN
                else:
                    # Phase 166.1 (C6, D-02): no correlation when either leg
                    # does not disperse (a constant-yield portfolio), as for
                    # an all-zero one; pandas divides by the residue std.
                    risk_pair = (
                        interval_matched_benchmark_pair(risk_series, benchmark_rets)
                        if fold
                        else (aligned, b_aligned)
                    )
                    corr = _safe_float(pairwise_correlation_or_none(*risk_pair))
                    # Same day convention as `portfolio_twr` (days 1..n, first day
                    # INCLUDED): BenchmarkComparison.tsx shows the two side by
                    # side as a delta, so the pair must cover the same convention.
                    # `b_aligned` is the 166.4 D-A interval pair (Phase 166.4.1
                    # D-02), so this TWR includes the weekend moves.
                    btc_twr = total_return_from_equity(
                        equity_from_daily_returns(b_aligned)
                    )
                    benchmark_comparison = {
                        "symbol": "BTC",
                        "correlation": corr,
                        "benchmark_twr": btc_twr,
                        "portfolio_twr": portfolio_twr,
                        "stale": benchmark_stale,
                    }
        except asyncio.CancelledError:
            # Don't swallow cancellation — propagate.
            raise
        except Exception as exc:
            # Narrowed via re-raise above. Log with exc_info so traceback
            # lands in Sentry; persist a sentinel so the UI can distinguish
            # "fetch failed" from "no benchmark overlap".
            benchmark_error = f"{type(exc).__name__}: {exc}"
            benchmark_note = BENCHMARK_NOTE_ERROR
            logger.exception(
                "Benchmark fetch failed for portfolio %s: %s",
                portfolio_id, exc,
            )
        if benchmark_note is not None:
            # A flagged-empty comparison: the figures are unavailable (None, an
            # em-dash on the page, never 0), the portfolio's OWN TWR is kept, and
            # the note names the reason. `stale` is True only on the stale exit.
            benchmark_comparison = {
                "symbol": "BTC",
                "correlation": None,
                "benchmark_twr": None,
                "portfolio_twr": portfolio_twr,
                "stale": benchmark_note == BENCHMARK_NOTE_STALE,
                "note": benchmark_note,
            }

        # Portfolio equity curve
        cumulative = (1 + portfolio_returns_series).cumprod()
        portfolio_equity_curve = _series_to_curve(cumulative)

        # Total AUM (D-07) — the sum of `allocated_amount` over every strategy in
        # the portfolio, only meaningful when every strategy reports one. A mix
        # of $0 reporters and NULLs would otherwise collapse to None and be
        # indistinguishable from "no strategies" / "all missing". Uncomputable is
        # None, never 0 and never a partial sum.
        aum_known_count = sum(1 for sid in strategy_ids if sid in strategy_aum)
        if aum_known_count == len(strategy_ids):
            total_aum = sum(strategy_aum.get(sid, 0) for sid in strategy_ids) or 0.0
        else:
            total_aum = None  # at least one strategy has NULL AUM

        # Portfolio-level sharpe and volatility. Track WHY the metric is None
        # so the dashboard can show the right empty-state instead of conflating
        # "insufficient history" with "flat vol" with "broken compute".
        vol, sharpe, sharpe_status = sharpe_vol_status_from_backbone(
            risk_series, periods_per_year=risk_ppy
        )
        vol_status = "insufficient_history" if sharpe_status == "insufficient_history" else "ok"

        max_drawdown = _max_drawdown(portfolio_returns_series)

        # Narrative — pass enriched payload for monthly breakdown + optimizer sentence
        analytics_payload: dict[str, Any] = {
            "return_mtd": period_returns.get("return_mtd"),
            "avg_pairwise_correlation": avg_pairwise_corr,
            "attribution_breakdown": attribution,
            "risk_decomposition": risk_decomp,
            "portfolio_sharpe": sharpe,
        }

        # Attempt to add monthly returns for per-month narrative breakdown.
        # Monthly returns are computed per-strategy in strategy_analytics; for the
        # portfolio-level narrative we build a weighted monthly return from the
        # daily portfolio returns series.
        #
        # audit-2026-05-07 L-0046 — algorithm + dedupe semantics live in
        # `_build_monthly_returns`. Extracted so the router and the
        # regression tests share a single source of truth (Rule 9).
        try:
            analytics_payload["monthly_returns"] = _build_monthly_returns(
                portfolio_returns_series
            )
        except (AttributeError, ValueError, TypeError, ZeroDivisionError) as exc:
            # Narrowed catch: only expected build errors. Unexpected exceptions
            # (e.g. KeyError on a renamed column) bubble up to the outer handler
            # so we don't silently mask schema drift.
            logger.warning(
                "monthly_returns build failed for %s: %s",
                portfolio_id, exc, exc_info=True,
            )

        # Attach optimizer suggestions from last completed analytics (if any)
        try:
            prev_analytics = supabase.table("portfolio_analytics").select(
                "optimizer_suggestions"
            ).eq("portfolio_id", portfolio_id).eq(
                "computation_status", ComputationStatus.COMPLETE.value
            ).order("computed_at", desc=True).limit(1).execute()
            _prev_rows = rows(prev_analytics)
            if _prev_rows and _prev_rows[0].get("optimizer_suggestions"):
                analytics_payload["optimizer_suggestions"] = _prev_rows[0]["optimizer_suggestions"]
        except Exception as exc:
            # Optimizer sentence is best-effort, but we MUST surface the failure
            # in logs so transient Supabase issues don't silently drop the
            # narrative recommendation. Project memory: monthly_returns swallow
            # was the exact pattern flagged by silent-failure-hunter.
            logger.warning(
                "optimizer_suggestions fetch failed for %s: %s",
                portfolio_id, exc, exc_info=True,
            )

        # NEW-C19-08: compute partial_data BEFORE generating the narrative so
        # generate_narrative can prepend a hedge when the figures were derived
        # from a renormalized subset.  This must stay above the data_quality
        # dict construction so partial_data is available for both uses.
        partial_data = bool(
            missing_analytics_sids or missing_returns_sids or missing_equity_sids
            or benchmark_error or not cov_history_sufficient
        )

        # Pass partial_data context so the narrative discloses that numbers
        # are subset-derived when relevant (audit NEW-C19-08).
        analytics_payload["partial_data"] = partial_data
        analytics_payload["computed_strategy_count"] = len(strategy_returns)
        analytics_payload["expected_strategy_count"] = len(strategy_ids)

        # H-001 (red-team SF-F2 fix was dead code): inject cov_history_sufficient
        # and benchmark_error into analytics_payload BEFORE generate_narrative so
        # the hedge branches at portfolio_optimizer.py:88-94 are reachable.
        # Previously these keys only appeared in data_quality (built after the
        # narrative call), so analytics.get("cov_history_sufficient", True) always
        # returned the default True and analytics.get("benchmark_error") always
        # returned None — both hedge clauses were unreachable.
        # H-002 (red-team): also inject missing_equity_sids so generate_narrative
        # can emit a hedge when equity curves are absent (that case is not
        # detectable via computed < expected because equity-missing strategies
        # ARE included in strategy_returns / computed_strategy_count).
        analytics_payload["cov_history_sufficient"] = cov_history_sufficient
        analytics_payload["benchmark_error"] = benchmark_error
        analytics_payload["missing_equity_sids"] = missing_equity_sids

        narrative = generate_narrative(analytics_payload)

        # Partial-data telemetry. Tracks WHY a dashboard might look smaller
        # than expected so operators can tell "renormalized to subset" apart
        # from "all strategies reported in full".
        # `dropped_for_renormalize` was previously computed here as
        # (missing_analytics_sids ∪ missing_returns_sids); the two lists
        # already cover every drop reason so the union is redundant.
        # (partial_data already computed above for the narrative path.)
        data_quality = {
            "partial_data": partial_data,
            "expected_strategy_count": len(strategy_ids),
            "computed_strategy_count": len(strategy_returns),
            "missing_analytics_sids": missing_analytics_sids,
            "missing_returns_sids": missing_returns_sids,
            "missing_equity_sids": missing_equity_sids,
            "dropped_weight_total": _safe_float(dropped_weight_total),
            "vol_status": vol_status,
            "sharpe_status": sharpe_status,
            "cov_history_sufficient": cov_history_sufficient,
            "correlation_history_sufficient": correlation_history_sufficient,
            "avg_pairwise_correlation_pairs_used": avg_corr_pairs_used,
            "avg_pairwise_correlation_pairs_total": avg_corr_pairs_total,
            "benchmark_error": benchmark_error,
            "benchmark_unavailable": benchmark_note is not None,
            "benchmark_note": benchmark_note,
            "matching_status": None,  # populated only on verify_strategy
        }

        # Persist results
        update_payload = sanitize_metrics({
            "computation_status": ComputationStatus.COMPLETE.value,
            "computation_error": None,
            "total_aum": total_aum,
            "total_return_twr": portfolio_twr,
            "portfolio_sharpe": sharpe,
            "portfolio_volatility": _safe_float(vol),
            "portfolio_max_drawdown": max_drawdown,
            "avg_pairwise_correlation": avg_pairwise_corr,
            "return_24h": period_returns.get("return_24h"),
            "return_mtd": period_returns.get("return_mtd"),
            "return_ytd": period_returns.get("return_ytd"),
            "narrative_summary": narrative,
            "correlation_matrix": corr_matrix,
            "attribution_breakdown": attribution,
            "risk_decomposition": risk_decomp,
            "benchmark_comparison": benchmark_comparison,
            "portfolio_equity_curve": portfolio_equity_curve,
            "rolling_correlation": rolling_corr,
            "data_quality": data_quality,
        })

        # review-fix SF-F7: check the update result.  execute() does not raise
        # when the target row is gone (e.g. concurrently deleted by a cron
        # reaper); it returns data=[] instead.  If the write silently fails the
        # row stays in COMPUTING forever and the new partial_data/computed_*
        # fields the caller reads from the inline response will never make it
        # to the DB — the "computed from N of M" badge will appear correct in
        # the API response but be absent from all subsequent DB reads.  Phase
        # 166.4.1 D-06: that is why a result with no row now RAISES (below)
        # instead of logging and reporting success.
        _analytics_update_result = supabase.table("portfolio_analytics").update(
            update_payload
        ).eq("id", analytics_id).execute()
        if not _analytics_update_result.data:
            logger.error(
                "portfolio %s: analytics update returned no data — analytics_id=%s "
                "may have been concurrently deleted; row may remain in COMPUTING state",
                portfolio_id, analytics_id,
            )
            # Phase 166.4.1 D-06: the row is gone, so `_fail` (which updates the
            # same id) would write to nothing; the outer `except HTTPException:
            # raise` passes this through. It sits BEFORE `_generate_alerts`, so no
            # alert fires for analytics that did not persist. Not retryable: an id
            # that matches no row was deleted, and a retry would insert a new row
            # rather than complete this one.
            raise service_error(
                500,
                "PORTFOLIO_ANALYTICS_FAILED",
                retryable=False,
                detail="Portfolio analytics computation failed",
            )

        # Generate alerts. Wrapped in its own try so an alert-side failure
        # (review SFH-3) cannot demote a successfully-COMPLETE analytics
        # row back to FAILED: by the time we get here the row is persisted
        # as COMPLETE above, and the user-visible analytics are correct.
        # Alerts are best-effort secondary signals.
        # NOTE (red-team RT-4): silencing the alert failure at the wire
        # level means monitoring must watch service logs for
        # "Alert generation failed" rather than relying on the response
        # 5xx rate. The logger.exception() below ensures the failure is
        # visible to log aggregators.
        try:
            _generate_alerts(
                supabase,
                portfolio_id,
                max_drawdown,
                avg_pairwise_corr,
                rolling_corr=rolling_corr,
                attribution=attribution,
                risk_decomp=risk_decomp,
            )
        except Exception as alert_exc:
            logger.exception(
                "Alert generation failed for portfolio %s (analytics row "
                "remains COMPLETE): %s",
                portfolio_id, alert_exc,
            )

        return {"analytics_id": analytics_id, **update_payload}

    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Portfolio analytics computation failed for %s: %s",
            portfolio_id,
            str(exc),
            exc_info=True,
        )
        # ⚠️ HONEST-01 / D-162-4 (Phase 162). This used to persist
        # `f"{type(exc).__name__}: {str(exc)[:400]}"`, and the comment that
        # stood here justified it as an operator convenience — "so operators can
        # identify the root cause from the row alone, without cross-referencing
        # Sentry by timestamp" (the KPI-17 saga, PRs #95-#100). The convenience
        # was real; the surface was wrong. This column is rendered verbatim to
        # the ACCOUNT HOLDER by the portfolio dashboard's StaleWarning, so the
        # row was doing double duty as a debug channel and as user copy, and
        # only one of those two readers can be served by the same string.
        #
        # The operator half is intact and is served ABOVE, by the
        # `logger.exception(..., exc_info=True)` call — class, message and
        # traceback, in the log line and in Sentry. That is a better debug
        # channel than a 400-char DB column, and it is the one an engineer
        # already reaches for.
        #
        # _fail() itself can raise if Supabase is down — catch and log
        # (review CR-7) so the original computation exception isn't
        # masked by a subsequent infra error.
        try:
            _fail(PORTFOLIO_COMPUTE_FAILED_COPY)
        except Exception as fail_exc:
            logger.exception(
                "Failed to mark portfolio %s analytics row FAILED (row may "
                "be stuck in 'computing'; cron reaper will recover): %s",
                portfolio_id, fail_exc,
            )
        # PYAPI-05 S-20: SERVICE-PERMANENT. The row is already marked FAILED
        # above; an identical retry re-runs the identical pipeline over the
        # identical rows, so this must never feed the breaker (R-1).
        raise service_error(
            500,
            "PORTFOLIO_ANALYTICS_FAILED",
            retryable=False,
            detail="Portfolio analytics computation failed",
        )


def _generate_alerts(
    supabase: Client,
    portfolio_id: str,
    max_drawdown: float | None,
    avg_pairwise_corr: float | None,
    rolling_corr: dict[str, Any] | None = None,
    attribution: list[Any] | None = None,
    risk_decomp: list[Any] | None = None,
    strategy_returns: dict[str, Any] | None = None,
) -> None:
    """Insert portfolio alerts for threshold breaches.

    Original rules: drawdown > 10%, correlation spike > 0.7.
    Sprint 4 additions: regime_shift, underperformance, concentration_creep.
    Sprint 5 addition: rebalance_drift (Task 5.4) with its own select-then-
    insert path because dedup is per (portfolio, strategy, UTC-week) rather
    than per (portfolio, alert_type).

    Uses select-then-insert per alert type. The partial unique index
    `portfolio_alerts_dedup_unacked` (migration 042, carved in 050 to
    exclude rebalance_drift) and the concurrent weekly index
    `portfolio_alerts_rebalance_drift_weekly` (migration 051) act as
    DB-level safety nets for any races.

    NOTE: `sync_failure` alerts are NOT generated here. They are inserted
    by `run_reconcile_strategy_job` in services/job_worker.py, which has
    the reconciliation diff in hand and knows which portfolios hold the
    affected strategy. See Sprint 5 Task 5.1b and migration 046.
    """
    alerts = []

    if max_drawdown is not None and max_drawdown < _DRAWDOWN_ALERT_THRESHOLD:
        severity = (
            AlertSeverity.HIGH.value
            if max_drawdown < _DRAWDOWN_HIGH_SEVERITY_THRESHOLD
            else AlertSeverity.MEDIUM.value
        )
        alerts.append({
            "portfolio_id": portfolio_id,
            "alert_type": AlertType.DRAWDOWN.value,
            "severity": severity,
            "message": f"Portfolio drawdown has reached {max_drawdown * 100:.1f}%.",
        })

    if avg_pairwise_corr is not None and avg_pairwise_corr > _CORRELATION_SPIKE_THRESHOLD:
        alerts.append({
            "portfolio_id": portfolio_id,
            "alert_type": AlertType.CORRELATION_SPIKE.value,
            "severity": AlertSeverity.MEDIUM.value,
            "message": (
                f"Average pairwise correlation is {avg_pairwise_corr:.2f}. "
                "Portfolio diversification may be insufficient."
            ),
        })

    # ── Sprint 4: regime_shift ──────────────────────────────────────
    # Fires when the rolling correlation delta between the most recent and
    # prior window exceeds _REGIME_SHIFT_DELTA_THRESHOLD for any strategy pair.
    if rolling_corr:
        window = 5
        best_delta = 0.0
        best_recent = 0.0
        best_prior = 0.0
        for series in rolling_corr.values():
            if not isinstance(series, list) or len(series) < window * 2:
                continue
            recent_raw = [p["value"] if isinstance(p, dict) else p for p in series[-window:]]
            prior_raw = [p["value"] if isinstance(p, dict) else p for p in series[-window * 2:-window]]
            # _safe_float returns None for NaN at the rolling-window leading
            # edge; sum([None, ...]) crashes. Filter before averaging so a
            # transient leading-NaN doesn't propagate up through _generate_alerts
            # and starve sibling alert types in the same call.
            recent_vals = [x for x in recent_raw if x is not None]
            prior_vals = [x for x in prior_raw if x is not None]
            if not recent_vals or not prior_vals:
                continue
            recent_avg = sum(recent_vals) / len(recent_vals)
            prior_avg = sum(prior_vals) / len(prior_vals)
            delta = abs(recent_avg - prior_avg)
            if delta > best_delta:
                best_delta = delta
                best_recent = recent_avg
                best_prior = prior_avg
        if best_delta > _REGIME_SHIFT_DELTA_THRESHOLD:
            direction = "tightened" if best_recent > best_prior else "loosened"
            alerts.append({
                "portfolio_id": portfolio_id,
                "alert_type": AlertType.REGIME_SHIFT.value,
                "severity": AlertSeverity.MEDIUM.value,
                "message": (
                    f"Correlation regime shift detected: pairwise correlation "
                    f"{direction} from {best_prior:.2f} to {best_recent:.2f} (delta {best_delta:.2f})."
                ),
            })

    # ── Sprint 4: underperformance ──────────────────────────────────
    # Fires when the worst strategy trails the portfolio average contribution
    # by more than 1 standalone-vol band.
    if attribution and risk_decomp and len(attribution) >= 2:
        vol_by_sid = {r["strategy_id"]: r.get("standalone_vol", 0) for r in risk_decomp}
        avg_contribution = sum(a.get("contribution", 0) for a in attribution) / len(attribution)
        sorted_attr = sorted(attribution, key=lambda a: a.get("contribution", 0))
        worst = sorted_attr[0]
        band = vol_by_sid.get(worst.get("strategy_id", ""), 0.01)
        threshold = band if band > 0 else 0.01
        trail_distance = avg_contribution - worst.get("contribution", 0)
        if trail_distance > threshold:
            second = sorted_attr[1] if len(sorted_attr) > 1 else None
            if not second or (
                second.get("contribution", 0) - worst.get("contribution", 0)
            ) >= _UNDERPERFORMANCE_GAP_THRESHOLD:
                alerts.append({
                    "portfolio_id": portfolio_id,
                    "alert_type": AlertType.UNDERPERFORMANCE.value,
                    "severity": AlertSeverity.MEDIUM.value,
                    "message": (
                        f"{worst.get('strategy_name', 'Unknown')} is trailing the portfolio "
                        f"baseline by {abs(trail_distance) * 100:.2f}% over the trailing window."
                    ),
                })

    # ── Sprint 4: concentration_creep ───────────────────────────────
    # Fires when any strategy weight exceeds _CONCENTRATION_MULTIPLIER × the
    # equal-weight baseline (only meaningful with 3+ strategies).
    if risk_decomp and len(risk_decomp) >= 3:
        equal_weight = 100.0 / len(risk_decomp)
        top = max(risk_decomp, key=lambda r: r.get("weight_pct", 0))
        if top.get("weight_pct", 0) >= equal_weight * _CONCENTRATION_MULTIPLIER:
            alerts.append({
                "portfolio_id": portfolio_id,
                "alert_type": AlertType.CONCENTRATION_CREEP.value,
                "severity": AlertSeverity.LOW.value,
                "message": (
                    f"{top.get('strategy_name', 'Unknown')} is {top['weight_pct']:.0f}% "
                    f"of the portfolio (equal-weight baseline is {equal_weight:.0f}%)."
                ),
            })

    if alerts:
        # Audit H-1073: batch the dedup SELECT into one query so we do
        # at most 1 SELECT + N INSERTs per portfolio compute instead of
        # N SELECT + N INSERT. PostgREST upsert can't reference the
        # PARTIAL unique index (WHERE acknowledged_at IS NULL), so true
        # ON CONFLICT DO NOTHING isn't reachable from supabase-py; the
        # partial unique index from migration 042 still acts as the
        # DB-level race guard.
        alert_types_to_check = list({a["alert_type"] for a in alerts})
        try:
            existing_resp = supabase.table("portfolio_alerts").select(
                "alert_type"
            ).eq(
                "portfolio_id", portfolio_id
            ).in_(
                "alert_type", alert_types_to_check
            ).is_(
                "acknowledged_at", "null"
            ).execute()
            existing_types = {row["alert_type"] for row in rows(existing_resp)}
        except Exception as exc:
            # If the dedup probe fails we must not silently skip alerts —
            # fall back to per-alert select-then-insert to preserve the
            # delivery contract.
            logger.warning(
                "portfolio_alerts batch dedup probe failed for %s: %s; "
                "falling back to per-alert select",
                portfolio_id, exc,
            )
            existing_types = None

        for alert in alerts:
            try:
                if existing_types is None:
                    existing = supabase.table("portfolio_alerts").select("id").eq(
                        "portfolio_id", alert["portfolio_id"]
                    ).eq(
                        "alert_type", alert["alert_type"]
                    ).is_(
                        "acknowledged_at", "null"
                    ).limit(1).execute()
                    if existing.data:
                        continue
                elif alert["alert_type"] in existing_types:
                    continue  # already have an unacked alert of this type
                supabase.table("portfolio_alerts").insert(alert).execute()
            except Exception as exc:
                logger.warning(
                    "Failed to insert %s alert for %s: %s",
                    alert.get("alert_type"), portfolio_id, exc,
                )

    # ── Sprint 5 Task 5.4: rebalance_drift ─────────────────────────────
    # Handled on its own because dedup is weekly per (portfolio, strategy),
    # not per (portfolio, alert_type). Kept AFTER the generic loop so a
    # Supabase failure in this block can't starve the other alerts.
    _generate_rebalance_drift_alert(supabase, portfolio_id)


def _generate_rebalance_drift_alert(supabase: Client, portfolio_id: str) -> None:
    """Fire a rebalance_drift alert for the strategy with the largest drift > 5%.

    Two-layer safety against alert storms:
      1. Honeymoon: skip when portfolio age < 7 days.
      2. Null-target guard: skip strategies whose latest weight_snapshots
         target_weight is NULL. NULL is explicit ("not yet set"), not 0.

    Weekly dedup: at most one unacked alert per (portfolio, strategy, UTC
    week). Enforced in the query below and defended at the DB layer by
    the partial unique index from migration 051.

    Severity: drift > 10% → high; 5-10% → medium.

    Swallows all exceptions — alert generation is best-effort; a failure
    here must NOT break the analytics write that already succeeded above.
    """
    try:
        # Portfolio age → honeymoon guard
        portfolio_row = one(supabase.table("portfolios").select(
            "created_at"
        ).eq("id", portfolio_id).single().execute())
        if not portfolio_row:
            return
        created_at_str = portfolio_row.get("created_at")
        if not created_at_str:
            return
        created_at = datetime.fromisoformat(created_at_str.replace("Z", "+00:00"))
        age_days = (datetime.now(timezone.utc) - created_at).days
        if age_days < 7:
            return

        # Latest weight_snapshots row per strategy for this portfolio.
        #
        # 277 (DEBT-04): paged. One row per strategy per day accumulates, so a
        # portfolio outgrows PostgREST's 1000-row response. The keep-first loop
        # below needs every strategy's NEWEST row, and the newest-first order is
        # what makes a cut safe only if nothing is cut: a capped read would judge
        # a strategy on a stale row, or never see it. `id` (the uuid primary key)
        # makes the newest-first order total, so no page skips or repeats a row.
        ws_rows = paginated_select(
            supabase.table("weight_snapshots")
            .select("strategy_id, target_weight, actual_weight, snapshot_date")
            .eq("portfolio_id", portfolio_id),
            order_by=(("snapshot_date", True), ("id", True)),
            truncation_hint=f"rebalance-drift weight_snapshots portfolio_id={portfolio_id}",
        )
        if not ws_rows:
            return

        # Keep most recent per strategy. Rows come back ordered DESC.
        seen: set[str] = set()
        latest: list[dict[str, Any]] = []
        for row in ws_rows:
            sid = row["strategy_id"]
            if sid in seen:
                continue
            seen.add(sid)
            latest.append(row)

        # Strategy names for the sentence. B19: route the strategies IN-list
        # through chunked_in_query — strategy_ids derives from weight_snapshots,
        # NOT portfolio_strategies, so it is NOT bounded by the
        # MAX_PORTFOLIO_STRATEGIES cap and an unbounded IN-list could 414. A
        # coverage gap means some names didn't resolve (the sentence then falls
        # back to the raw strategy id via name_by_id.get default below), so
        # surface it rather than silently degrade the alert text.
        strategy_ids = [row["strategy_id"] for row in latest]
        _names = chunked_in_query(
            lambda _chunk: (
                supabase.table("strategies").select("id, name").in_("id", _chunk)
            ),
            strategy_ids,
            id_field="id",
        )
        if _names.truncated:
            logger.warning(
                "rebalance-drift alert: strategy-name lookup coverage %d/%d for "
                "portfolio %s — %d names unresolved (sentence falls back to id)",
                _names.returned_count, _names.requested_count, portfolio_id,
                _names.gap,
            )
        name_by_id = {
            r["id"]: r.get("name") or r["id"] for r in _names.rows
        }

        # Find worst-drift strategy with both values present
        worst: dict[str, Any] | None = None
        for row in latest:
            target = row.get("target_weight")
            actual = row.get("actual_weight")
            if target is None or actual is None:
                continue
            drift = abs(float(actual) - float(target))
            if worst is None or drift > worst["drift"]:
                worst = {
                    "strategy_id": row["strategy_id"],
                    "target": float(target),
                    "actual": float(actual),
                    "drift": drift,
                }

        if worst is None or worst["drift"] <= _REBALANCE_DRIFT_THRESHOLD:
            return

        # Weekly dedup check: any unacked rebalance_drift for this
        # (portfolio, strategy) inside the current UTC ISO week?
        # Postgres `date_trunc('week', ...)` starts Monday 00:00 UTC.
        now = datetime.now(timezone.utc)
        # ISO week: Monday is weekday()==0
        week_start = (now - timedelta(days=now.weekday())).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        existing = supabase.table("portfolio_alerts").select("id").eq(
            "portfolio_id", portfolio_id
        ).eq(
            "strategy_id", worst["strategy_id"]
        ).eq(
            "alert_type", AlertType.REBALANCE_DRIFT.value
        ).is_(
            "acknowledged_at", "null"
        ).gte(
            "triggered_at", _to_utc_iso(week_start)
        ).limit(1).execute()
        if existing.data:
            return

        severity = (
            AlertSeverity.HIGH.value
            if worst["drift"] > _REBALANCE_DRIFT_HIGH_THRESHOLD
            else AlertSeverity.MEDIUM.value
        )
        strategy_name = name_by_id.get(worst["strategy_id"], worst["strategy_id"])
        message = (
            f"{strategy_name}'s weight is {worst['actual'] * 100:.0f}% "
            f"(target {worst['target'] * 100:.0f}%) — consider rebalancing."
        )

        try:
            supabase.table("portfolio_alerts").insert({
                "portfolio_id": portfolio_id,
                "strategy_id": worst["strategy_id"],
                "alert_type": AlertType.REBALANCE_DRIFT.value,
                "severity": severity,
                "message": message,
                "metadata": {
                    "target_weight": worst["target"],
                    "actual_weight": worst["actual"],
                    "drift": worst["drift"],
                },
            }).execute()
        except Exception as exc:
            # The DB-side weekly unique index (migration 051) is the
            # authoritative race guard. Narrow the swallow to the
            # unique_violation case only — anything else (RLS / FK / etc.)
            # is a real failure that must surface to the outer catch and
            # the caller's logs.
            code = getattr(exc, "code", None)
            msg = str(exc)
            if code == "23505" or "23505" in msg or "duplicate key" in msg.lower():
                logger.warning(
                    "rebalance_drift dedup race for %s: %s",
                    portfolio_id, exc,
                )
            else:
                raise
    except Exception as exc:
        logger.warning(
            "rebalance_drift alert generation failed for %s: %s",
            portfolio_id, exc,
        )


# ---------------------------------------------------------------------------
# Endpoint 1: POST /api/portfolio-analytics
# ---------------------------------------------------------------------------

@router.post("/portfolio-analytics", response_model=PortfolioAnalyticsResponse)
@limiter.limit(
    "10/hour", key_func=partial(tenant_or_platform_key, scope="portfolio_analytics")
)
async def portfolio_analytics(request: Request, req: PortfolioAnalyticsRequest) -> dict[str, Any]:
    """Compute full portfolio analytics for a given portfolio."""
    supabase = get_supabase()

    # NEW-C19-01 + C-PR5-01 (audit-2026-05-07): verify portfolio exists AND
    # belongs to the requesting user. The service-role client bypasses RLS;
    # without this ownership filter any X-Service-Key holder could compute
    # analytics on another tenant's portfolio. Same pattern as the bridge
    # endpoint's L-0047 ownership SELECT.
    #
    # PR-5 follow-up: the prior C-001 (red-team) relaxation made user_id
    # Optional and skipped the .eq("user_id") filter when absent. That was
    # the C-PR5-01 attack surface — closed at the Pydantic layer (schema
    # now requires str) and re-asserted here for defence-in-depth.
    portfolio_result = supabase.table("portfolios").select("id").eq(
        "id", req.portfolio_id
    ).eq("user_id", req.user_id).single().execute()

    if not portfolio_result.data:
        raise HTTPException(status_code=404, detail="Portfolio not found")

    # Concurrency guard: acquire semaphore first, then check for in-flight row.
    # Ordering matters: check inside the semaphore prevents a TOCTOU window where
    # two concurrent requests both pass the check before either INSERT runs.
    async with _compute_semaphore:
        in_flight = supabase.table("portfolio_analytics").select("id").eq(
            "portfolio_id", req.portfolio_id
        ).eq("computation_status", ComputationStatus.COMPUTING.value).limit(1).execute()

        if in_flight.data:
            raise HTTPException(
                status_code=409,
                detail="Analytics computation already in progress for this portfolio",
            )

        result = await _compute_portfolio_analytics(req.portfolio_id)

    # Audit C-0216: previously this handler discarded the full update_payload
    # spread, returning only {status, portfolio_id, analytics_id}. Callers that
    # expected inline metrics (mirroring verify-strategy's response shape) got
    # nothing back and had no signal to poll separately. We now surface the
    # full sanitized payload inline so callers can render without an extra
    # round-trip; analytics_id is preserved for cache-key purposes.
    return {
        "ok": True,
        "status": "complete",
        "portfolio_id": req.portfolio_id,
        **result,
    }


# ---------------------------------------------------------------------------
# Endpoint 2: POST /api/portfolio-optimizer
# ---------------------------------------------------------------------------

_OPTIMIZER_PUBLISHED_LIMIT = 200  # max published strategies pulled per optimizer run


@router.post("/portfolio-optimizer", response_model=PortfolioOptimizerResponse)
@limiter.limit(
    "10/hour", key_func=partial(tenant_or_platform_key, scope="portfolio_optimizer")
)
async def portfolio_optimizer(request: Request, req: PortfolioOptimizerRequest) -> dict[str, Any]:
    """Find diversification candidates for a portfolio.

    Audit 2026-05-07 hardening:
      - req.weights is now Dict[str, float] with NaN/Inf/negative rejected
        at the Pydantic layer (PortfolioOptimizerRequest._validate_weights).
      - Phantom keys (not in the portfolio's strategy_ids) are dropped
        with a warning so the optimizer math doesn't operate on injected
        ghost strategies.
      - Published-strategy pool is capped at _OPTIMIZER_PUBLISHED_LIMIT
        to bound memory + PostgREST payload size.
      - optimizer_suggestions is stored against the LATEST analytics row
        only when one exists; the absence of a row is now logged so the
        response-only fallback doesn't hide silently (M-0617).
      - When portfolio.user_id is NULL the audit emission still happens
        under a sentinel ('unknown-owner') so the run is never silently
        unaudited (M-0623).
    """
    supabase = get_supabase()

    # NEW-C19-01 + C-PR5-01 (audit-2026-05-07): verify portfolio exists AND
    # belongs to the requesting user. Without the .eq("user_id", req.user_id)
    # filter this endpoint used to do a pure existence check — any
    # X-Service-Key holder could pass an arbitrary portfolio_id and also
    # issue an in-place UPDATE of another tenant's optimizer_suggestions
    # (attribution forgery + cross-tenant write). The fix mirrors the
    # bridge endpoint's L-0047 pattern.
    #
    # PR-5 follow-up: prior C-001 (red-team) Optional relaxation was the
    # C-PR5-01 attack surface — closed at the schema layer (now str) and
    # re-asserted here for defence-in-depth. portfolio_owner_id is still
    # captured from the row so the audit below can attribute under the
    # portfolio's real owner.
    portfolio_result = one(supabase.table("portfolios").select("id, user_id").eq(
        "id", req.portfolio_id
    ).eq("user_id", req.user_id).single().execute())

    if not portfolio_result:
        raise HTTPException(status_code=404, detail="Portfolio not found")

    portfolio_owner_id = portfolio_result.get("user_id")

    ps_result = supabase.table("portfolio_strategies").select(
        "strategy_id, current_weight, strategies(asset_class)"
    ).eq("portfolio_id", req.portfolio_id).execute()

    portfolio_strategies = rows(ps_result)
    if not portfolio_strategies:
        raise HTTPException(status_code=400, detail="No strategies found in portfolio")

    # NEW-C19-07: cap OWN membership before the optimizer builds an O(N) returns
    # map + cov work (the published candidate pool is bounded, OWN N was not).
    _assert_portfolio_within_cap(portfolio_strategies)

    strategy_ids = [row["strategy_id"] for row in portfolio_strategies]

    weights = _build_normalized_weights(portfolio_strategies)

    # Override weights from request if provided. Phantom keys (not in the
    # portfolio's strategy_ids) are dropped — the pre-audit code silently
    # added them to the weight vector, which let any service-key holder
    # corrupt the score matrix.
    if req.weights:
        portfolio_sids = set(strategy_ids)
        phantom = [k for k in req.weights if k not in portfolio_sids]
        if phantom:
            logger.warning(
                "portfolio_optimizer: dropping %d phantom weight keys for %s: %s",
                len(phantom), req.portfolio_id, phantom,
            )
        scoped = {k: v for k, v in req.weights.items() if k in portfolio_sids}
        weights.update(scoped)
        # Renormalize so injected weights can't unbalance the vector.
        total = sum(weights.values()) or 1.0
        weights = {sid: w / total for sid, w in weights.items()}

    # D-23: `data_quality_flags` rides the same row as `returns_series`, so the
    # native unit is read beside the series it describes.
    sa_in_result = supabase.table("strategy_analytics").select(
        "strategy_id, returns_series, daily_returns, data_quality_flags"
    ).in_("strategy_id", strategy_ids).execute()

    portfolio_returns: dict[str, pd.Series] = {}
    optimizer_missing_returns_sids: list[str] = []
    optimizer_fetched_sids: set[str] = set()
    for row in rows(sa_in_result):
        optimizer_fetched_sids.add(row["strategy_id"])
        s = daily_returns_from_row(row, name=row["strategy_id"], keep_absent=True)
        if s is not None:
            portfolio_returns[row["strategy_id"]] = s
        else:
            optimizer_missing_returns_sids.append(row["strategy_id"])

    # D-23: `find_improvement_candidates` weights whatever series it is handed
    # (the portfolio's weighted sum, then each candidate beside it), so every
    # native-unit series is converted to USD BEFORE the call. A strategy that
    # cannot be converted is a missing series, never a raw-BTC or flat one.
    _usd = UsdSeriesConverter(get_btc_closes)
    portfolio_returns, _unconvertible = await _usd.convert(
        portfolio_returns, native_units_by_id(rows(sa_in_result))
    )
    optimizer_missing_returns_sids.extend(_unconvertible)

    # NEW-C19-09: log dropped strategies at WARNING parity with the analytics path.
    # find_improvement_candidates builds port_df from portfolio_returns (dropna),
    # so any strategy without a returns_series silently vanishes from the weight
    # vector and scores are computed against a renormalized subset.
    optimizer_missing_analytics_sids = [
        sid for sid in strategy_ids if sid not in optimizer_fetched_sids
    ]
    if optimizer_missing_returns_sids:
        logger.warning(
            "portfolio_optimizer: %d/%d portfolio strategies missing returns_series "
            "for portfolio %s; scores computed against subset: %s",
            len(optimizer_missing_returns_sids), len(strategy_ids),
            req.portfolio_id, optimizer_missing_returns_sids,
        )
    if optimizer_missing_analytics_sids:
        logger.warning(
            "portfolio_optimizer: %d/%d portfolio strategies missing analytics rows "
            "for portfolio %s: %s",
            len(optimizer_missing_analytics_sids), len(strategy_ids),
            req.portfolio_id, optimizer_missing_analytics_sids,
        )
    optimizer_computed_strategy_count = len(portfolio_returns)
    optimizer_expected_strategy_count = len(strategy_ids)

    if not portfolio_returns:
        raise HTTPException(status_code=400, detail="No returns data available for portfolio strategies")

    # NEW-C19-10 (design decision confirmation): pulling published strategies
    # for the optimizer/bridge candidate pool exposes co-movement information
    # (correlation/sharpe scores) derived from other authors' return series.
    # CONFIRMED INTENT: `status='published'` is the marketplace-visible state —
    # by publishing, a strategy manager explicitly makes their strategy
    # discoverable and scoreable by allocators (the match engine, bridge, and
    # optimizer all use this same pool).  Only id/name are selected here; the
    # raw returns_series are fetched separately from strategy_analytics and
    # NEVER returned to the caller — only derived numeric scores (sharpe_lift,
    # corr_with_portfolio, score) are emitted.  These scores do not allow
    # reconstruction of the underlying return series.  This is the intended
    # behavior; no additional scoping is required.
    # If a future "unlisted but published" visibility tier is introduced, scope
    # this SELECT by that predicate (e.g. `.eq("is_listed", True)`).
    all_published = supabase.table("strategies").select("id, name, asset_class").eq(
        "status", "published"
    ).not_.in_("id", strategy_ids).order(
        "created_at", desc=True
    ).limit(_OPTIMIZER_PUBLISHED_LIMIT).execute()

    candidate_rows = rows(all_published)
    candidate_ids = [row["id"] for row in candidate_rows]
    candidate_names = {row["id"]: row.get("name", row["id"]) for row in candidate_rows}
    # WR-01 + D-08: the scorers annualize risk on the EXISTING BOOK's clock (365 if
    # a book leg is crypto, else 252; a candidate's own class never moves it). They
    # are still handed every strategy's asset class, portfolio members and
    # candidates alike, and read only the book legs'.
    asset_classes = _asset_classes_by_id(portfolio_strategies, candidate_rows)

    candidate_returns: dict[str, pd.Series] = {}
    # review-fix SF-F5: track published candidates that lack a returns_series so
    # ops can detect pool reductions (e.g. after a migration that truncates
    # strategy_analytics).  A suggestion_count=0 audit event without this signal
    # is indistinguishable from "no eligible candidates in the marketplace."
    candidate_missing_returns_count = 0
    if candidate_ids:
        sa_cand_result = supabase.table("strategy_analytics").select(
            "strategy_id, returns_series, daily_returns, data_quality_flags"
        ).in_("strategy_id", candidate_ids).execute()

        for row in rows(sa_cand_result):
            s = daily_returns_from_row(row, name=row["strategy_id"], keep_absent=True)
            if s is not None:
                candidate_returns[row["strategy_id"]] = s
            else:
                candidate_missing_returns_count += 1

        # D-23: a BTC candidate is scored beside the portfolio in USD.
        candidate_returns, _unconvertible_candidates = await _usd.convert(
            candidate_returns, native_units_by_id(rows(sa_cand_result))
        )
        candidate_missing_returns_count += len(_unconvertible_candidates)

    if candidate_missing_returns_count:
        logger.warning(
            "portfolio_optimizer: %d/%d published candidates missing returns_series "
            "for portfolio %s; scorer pool reduced",
            candidate_missing_returns_count, len(candidate_ids), req.portfolio_id,
        )

    suggestions = find_improvement_candidates(
        portfolio_returns, candidate_returns, weights, asset_classes=asset_classes,
        weekend_market=blend_weekend_market(rows(sa_in_result), portfolio_returns),
    )
    # Hydrate suggestions with strategy names so the UI can render them without an extra round-trip.
    for s in suggestions:
        s["strategy_name"] = candidate_names.get(s["strategy_id"], s["strategy_id"])

    latest = supabase.table("portfolio_analytics").select("id").eq(
        "portfolio_id", req.portfolio_id
    ).eq("computation_status", ComputationStatus.COMPLETE.value).order("computed_at", desc=True).limit(1).execute()

    _latest_rows = rows(latest)
    persisted = False
    if _latest_rows:
        # @audit-skip: internal cache write (optimizer_suggestions is
        # denormalized onto the most recent portfolio_analytics row for
        # the UI to read in one fetch). User-intent audit emitted below
        # after the compute completes.
        #
        # NOTE: This is an in-place UPDATE of an append-only snapshot. The
        # ideal fix (H-0573) is to INSERT a new portfolio_analytics row
        # carrying optimizer_suggestions, but that requires a schema-level
        # decision (recompute the full payload? mark as derivative?) that
        # is out of scope for the audit-2026-05-07 router pass. We keep
        # the UPDATE here for now but explicitly log the override so the
        # audit trail isn't silent about the mutation.
        logger.info(
            "portfolio_optimizer: in-place suggestions override on analytics_id=%s "
            "(portfolio=%s, suggestion_count=%d). H-0573 follow-up tracks the "
            "append-only redesign.",
            _latest_rows[0]["id"], req.portfolio_id, len(suggestions),
        )
        supabase.table("portfolio_analytics").update(
            {"optimizer_suggestions": suggestions}
        ).eq("id", _latest_rows[0]["id"]).execute()
        persisted = True
    else:
        # Surface the no-completed-analytics no-op explicitly. The previous
        # code silently returned suggestions that vanished on page reload.
        logger.warning(
            "portfolio_optimizer: no completed analytics row for %s; "
            "suggestions returned response-only (will not persist)",
            req.portfolio_id,
        )

    # Sprint 6 Task 7.1b — audit the optimizer run. entity is the
    # portfolio the optimizer ran against. user_id is the portfolio
    # owner (resolved via the portfolios row above). When user_id is
    # NULL we still emit under a sentinel so the run isn't silently
    # unaudited (audit-2026-05-07 M-0623).
    audit_user_id = portfolio_owner_id or "00000000-0000-0000-0000-000000000000"
    if not portfolio_owner_id:
        logger.warning(
            "portfolio_optimizer: portfolio %s has NULL user_id; "
            "auditing under sentinel actor",
            req.portfolio_id,
        )
    optimizer_partial_data = optimizer_computed_strategy_count < optimizer_expected_strategy_count
    log_audit_event(
        user_id=audit_user_id,
        action="optimizer.run",
        entity_type="optimizer_run",
        entity_id=req.portfolio_id,
        metadata={
            "suggestion_count": len(suggestions),
            "owner_resolved": bool(portfolio_owner_id),
            "persisted": persisted,
            # NEW-C19-09: surface coverage signal in the audit trail so ops
            # can see when suggestions were computed against a subset.
            "computed_strategy_count": optimizer_computed_strategy_count,
            "expected_strategy_count": optimizer_expected_strategy_count,
            "partial_data": optimizer_partial_data,
        },
    )

    return {
        "ok": True,
        "status": "complete",
        "portfolio_id": req.portfolio_id,
        "suggestions": suggestions,
        "persisted": persisted,
        # NEW-C19-09: surface partial_data so the UI/caller can show a badge
        # when suggestions were scored against fewer strategies than expected.
        "computed_strategy_count": optimizer_computed_strategy_count,
        "expected_strategy_count": optimizer_expected_strategy_count,
        "partial_data": optimizer_partial_data,
    }


# ---------------------------------------------------------------------------
# Endpoint 3: POST /api/portfolio-bridge
# ---------------------------------------------------------------------------

@router.post("/portfolio-bridge", response_model=PortfolioBridgeResponse)
@limiter.limit(
    "10/hour", key_func=partial(tenant_or_platform_key, scope="portfolio_bridge")
)
async def portfolio_bridge(request: Request, req: BridgeRequest) -> dict[str, Any]:
    """Find replacement candidates for an underperforming strategy (Bridge V1).

    Uses REPLACE scoring: removes the incumbent, redistributes its weight,
    and scores each published candidate in that slot. Returns allocator-safe
    payload (no admin internals, no profile data).

    Trust boundary (audit-2026-05-07 L-0047):
      * req.user_id is supplied by the Next.js caller in the request
        body, NOT verified by this service. The X-Service-Key middleware
        authenticates the CALLER (Next.js), not the END USER.
      * The .eq("user_id", req.user_id) filter on the portfolios SELECT
        below is the ONLY defense — a mismatched user_id 404s the request
        immediately because `.single()` on an empty result raises.
      * If the service key ever leaks (committed in .env, captured from
        CI logs) or if a future caller besides /api/bridge starts
        calling this endpoint, the attacker can pass any user_id and
        portfolio_id pair that line up in the DB. The trust assumption
        is "the X-Service-Key holder is honest about user_id". An
        eventual fix requires forwarding the user's Supabase JWT and
        validating it in the FastAPI middleware before populating
        req.user_id from the verified `sub` claim.
      * test_routers_audit_2026_05_17.py
        ::test_portfolio_bridge_rejects_mismatched_user_id pins the
        404 promise so a refactor cannot silently drop the .eq filter.
    """
    from services.bridge_scoring import find_replacement_candidates

    supabase = get_supabase()

    # Verify portfolio exists AND belongs to the requesting user.
    # Defense-in-depth: Next.js layer already checks ownership, but the Python
    # service uses a service-role client that bypasses RLS. This closes the gap
    # if the service is ever reachable from another path.
    #
    # audit-2026-05-07 red-team (MED conf 8) — ownership SELECT MUST run
    # BEFORE `_check_bridge_user_rate`. Pre-fix the rate-limit check ran
    # first, so an attacker-supplied (forged or unauthenticated) user_id
    # appended a fresh entry to `_bridge_user_attempts` PER REQUEST. With
    # CACHE_MAX=10k, an attacker rotating uuids could fully turn over the
    # dict and silently evict every legitimate user's bucket — combined
    # with the LRU-eviction-bypass red-team finding above, this gave a
    # vector to disable the per-user limiter entirely. Running the
    # ownership SELECT first 404s any user_id that doesn't actually own a
    # portfolio in this DB, so only DB-validated user_ids can ever reach
    # the limiter and consume a cache slot.
    portfolio_result = supabase.table("portfolios").select("id").eq(
        "id", req.portfolio_id
    ).eq("user_id", req.user_id).single().execute()
    if not portfolio_result.data:
        raise HTTPException(status_code=404, detail="Portfolio not found")

    # audit-2026-05-07 L-0045 — per-user defense-in-depth rate limit.
    # The slowapi IP-based limit collapses to a single bucket behind
    # Next.js Vercel-functions (shared egress IPs). Without this
    # per-user cap a single noisy or hostile user can exhaust the
    # 10/hour quota for ALL users on the same IP pool. Composed with
    # the slowapi IP budget, not a replacement. Runs AFTER the
    # ownership SELECT (above) so an attacker cannot poison the
    # bucket cache with forged user_ids.
    if not _check_bridge_user_rate((req.user_id or "").strip()):
        # TS-23 (146-02, D-146-3): TS-23's owner decided — the nested
        # service_error envelope (internal.py's worked example) is the ONE
        # winning 429 raise-site shape; migrated per TS-23. The wait stays the
        # window this cap actually enforces, read from the SAME constant
        # `_check_bridge_user_rate` uses (PYAPIFIX2-04 preserved).
        raise service_error(
            429,
            "RATE_LIMITED",
            retryable=True,
            retry_after=_BRIDGE_USER_RATE_WINDOW_SEC,
            detail="Too many bridge requests for this user. Try again later.",
        )

    # Verify the underperformer is actually in this portfolio
    ps_result = supabase.table("portfolio_strategies").select(
        "strategy_id, current_weight, strategies(asset_class)"
    ).eq("portfolio_id", req.portfolio_id).execute()

    portfolio_strategies = rows(ps_result)
    # NEW-C19-07: cap OWN membership before the bridge builds its returns map.
    _assert_portfolio_within_cap(portfolio_strategies)
    strategy_ids = [row["strategy_id"] for row in portfolio_strategies]

    if req.underperformer_strategy_id not in strategy_ids:
        raise HTTPException(
            status_code=400,
            detail="Strategy not found in this portfolio",
        )

    # Build weights
    weights = _build_normalized_weights(portfolio_strategies)

    # Fetch portfolio strategy returns. D-23: `data_quality_flags` rides the same
    # row as `returns_series`, so the native unit is read beside its series.
    sa_in_result = supabase.table("strategy_analytics").select(
        "strategy_id, returns_series, daily_returns, data_quality_flags"
    ).in_("strategy_id", strategy_ids).execute()

    portfolio_returns: dict[str, pd.Series] = {}
    bridge_missing_returns_sids: list[str] = []
    for row in rows(sa_in_result):
        s = daily_returns_from_row(row, name=row["strategy_id"], keep_absent=True)
        if s is not None:
            portfolio_returns[row["strategy_id"]] = s
        else:
            bridge_missing_returns_sids.append(row["strategy_id"])

    # D-23: `find_replacement_candidates` weights whatever series it is handed,
    # so every native-unit series (the incumbent included) is converted to USD
    # BEFORE the call. An unconvertible one is a missing series, never raw BTC.
    _usd = UsdSeriesConverter(get_btc_closes)
    portfolio_returns, _unconvertible = await _usd.convert(
        portfolio_returns, native_units_by_id(rows(sa_in_result))
    )
    bridge_missing_returns_sids.extend(_unconvertible)

    # NEW-C19-02: track strategies that had analytics rows but no returns_series.
    # The scorer (find_replacement_candidates) builds port_df from portfolio_returns,
    # so any dropped strategy's weight silently vanishes and the candidate scores
    # are computed against a renormalized subset.  Log so the problem is visible.
    if bridge_missing_returns_sids:
        logger.warning(
            "portfolio_bridge: %d/%d portfolio strategies missing returns_series "
            "for portfolio %s; scores computed against subset: %s",
            len(bridge_missing_returns_sids), len(strategy_ids),
            req.portfolio_id, bridge_missing_returns_sids,
        )

    # Also detect strategies that had no analytics row at all.
    fetched_sids = {row["strategy_id"] for row in rows(sa_in_result)}
    bridge_missing_analytics_sids = [sid for sid in strategy_ids if sid not in fetched_sids]
    if bridge_missing_analytics_sids:
        logger.warning(
            "portfolio_bridge: %d/%d portfolio strategies missing analytics rows "
            "for portfolio %s: %s",
            len(bridge_missing_analytics_sids), len(strategy_ids),
            req.portfolio_id, bridge_missing_analytics_sids,
        )

    # partial_data is True when any strategy was excluded from scoring.
    bridge_partial_data = bool(bridge_missing_returns_sids or bridge_missing_analytics_sids)

    if not portfolio_returns:
        raise HTTPException(status_code=400, detail="No returns data available")

    # NEW-C19-03: detect when the incumbent itself has no returns data.
    # Without this check, find_replacement_candidates immediately returns []
    # (incumbent not in port_df.columns) and the caller cannot distinguish
    # "genuine no-candidates" from "couldn't score — incumbent has no history".
    #
    # review-fix SF-F1: emit a bridge.score_candidates audit event on this path
    # so ops can detect surges of incumbent_no_data outcomes (e.g. an analytics
    # recompute failure that wipes returns_series for deployed strategies).
    # H-0815 invariant: every successful bridge exit MUST emit an audit row.
    if req.underperformer_strategy_id not in portfolio_returns:
        try:
            log_audit_event(
                user_id=req.user_id,
                action="bridge.score_candidates",
                entity_type="bridge_run",
                entity_id=req.portfolio_id,
                metadata={
                    "underperformer_strategy_id": req.underperformer_strategy_id,
                    "candidate_count": 0,
                    "partial_data": True,
                    "status": "incumbent_no_data",
                },
            )
        except Exception as audit_exc:  # noqa: BLE001
            logger.error(
                "bridge audit emit failed (run still succeeded): %s",
                audit_exc, exc_info=True,
            )
        return {
            "ok": True,
            "status": "incumbent_no_data",
            "portfolio_id": req.portfolio_id,
            "underperformer_strategy_id": req.underperformer_strategy_id,
            "candidates": [],
            "partial_data": True,
            "computed_from_n_of_m": f"{len(portfolio_returns)} of {len(strategy_ids)}",
        }

    # Fetch all published candidate strategies (excluding portfolio members).
    # Cap at _OPTIMIZER_PUBLISHED_LIMIT to bound the JSONB payload size as the
    # catalog grows (audit-2026-05-07 H-1072).
    # NEW-C19-10 (design decision confirmation): see the optimizer's matching
    # comment — published=marketplace-visible is the confirmed intent; only
    # derived numeric scores (composite_score, sharpe_delta, etc.) are returned,
    # never the raw return series.  No additional scoping is required until a
    # "unlisted-but-published" visibility tier is added.
    all_published = supabase.table("strategies").select("id, name, asset_class").eq(
        "status", "published"
    ).not_.in_("id", strategy_ids).order(
        "created_at", desc=True
    ).limit(_OPTIMIZER_PUBLISHED_LIMIT).execute()

    candidate_rows = rows(all_published)
    candidate_ids = [row["id"] for row in candidate_rows]
    candidate_names = {row["id"]: row.get("name", row["id"]) for row in candidate_rows}
    # WR-01 + D-08: the scorers annualize risk on the EXISTING BOOK's clock (365 if
    # a book leg is crypto, else 252; a candidate's own class never moves it). They
    # are still handed every strategy's asset class, portfolio members and
    # candidates alike, and read only the book legs'.
    asset_classes = _asset_classes_by_id(portfolio_strategies, candidate_rows)

    candidate_returns: dict[str, pd.Series] = {}
    if candidate_ids:
        sa_cand_result = supabase.table("strategy_analytics").select(
            "strategy_id, returns_series, daily_returns, data_quality_flags"
        ).in_("strategy_id", candidate_ids).execute()

        for row in rows(sa_cand_result):
            s = daily_returns_from_row(row, name=row["strategy_id"], keep_absent=True)
            if s is not None:
                candidate_returns[row["strategy_id"]] = s

        # D-23: a BTC candidate replaces the incumbent in USD.
        candidate_returns, _ = await _usd.convert(
            candidate_returns, native_units_by_id(rows(sa_cand_result))
        )

    # /review follow-up (T4-I1): emit the audit event BEFORE the empty-
    # candidates fast-path. "User ran the bridge, got zero candidates"
    # is still a user-intent event worth auditing (especially for abuse
    # detection — a caller who triggers many empty-candidate runs is
    # interesting signal). We compute candidates separately below for
    # the non-empty branch; the empty branch reports candidate_count=0
    # and returns a 200 with an empty list.
    if not candidate_returns:
        # H-0815 (final): wrap the happy-path emit. log_audit_event already
        # Sentry-captures + writes a structured error log for the serious
        # classes (permission_denied / unknown) BEFORE it re-raises
        # (services/audit.py P907/P908 Branch 1 & 3), so swallowing the
        # re-raise here does NOT hide the regression from ops — it only
        # prevents one audit-path failure (e.g. an RLS regression) from
        # 500-ing EVERY successful bridge run (a total-outage risk for no added
        # visibility). Matches services/job_worker.py::_emit_audit, the
        # established "an audit drop must never fail the compute path" pattern.
        # (Transient blips are already swallowed inside the emitter; this catch
        # covers the re-raised serious classes for availability.)
        try:
            log_audit_event(
                user_id=req.user_id,
                action="bridge.score_candidates",
                entity_type="bridge_run",
                entity_id=req.portfolio_id,
                metadata={
                    "underperformer_strategy_id": req.underperformer_strategy_id,
                    "candidate_count": 0,
                    "partial_data": bridge_partial_data,
                },
            )
        except Exception as audit_exc:  # noqa: BLE001
            logger.error(
                "bridge audit emit failed (run still succeeded): %s",
                audit_exc, exc_info=True,
            )
        return {
            "ok": True,
            "status": "complete",
            "portfolio_id": req.portfolio_id,
            "underperformer_strategy_id": req.underperformer_strategy_id,
            "candidates": [],
            # NEW-C19-02: surface partial_data so the caller knows scores were
            # computed against a subset (or that there truly are no candidates).
            "partial_data": bridge_partial_data,
            "computed_from_n_of_m": f"{len(portfolio_returns)} of {len(strategy_ids)}" if bridge_partial_data else None,
        }

    candidates = find_replacement_candidates(
        portfolio_returns,
        candidate_returns,
        weights,
        req.underperformer_strategy_id,
        asset_classes=asset_classes,
        weekend_market=blend_weekend_market(rows(sa_in_result), portfolio_returns),
    )

    # Hydrate with strategy names (allocator-safe, no emails/profiles)
    for c in candidates:
        c["strategy_name"] = candidate_names.get(c["strategy_id"], c["strategy_id"])

    # Sprint 6 Task 7.1b — audit the bridge scoring. entity is the
    # portfolio the bridge was run against; user_id is carried in the
    # request shape (BridgeRequest.user_id).
    # H-0815 (final): wrap the happy-path emit — see the empty-candidates
    # branch above for the full rationale (emitter already Sentry-captures +
    # logs serious errors before re-raising; matches job_worker._emit_audit;
    # avoids a single audit-path regression 500-ing every successful run).
    try:
        log_audit_event(
            user_id=req.user_id,
            action="bridge.score_candidates",
            entity_type="bridge_run",
            entity_id=req.portfolio_id,
            metadata={
                "underperformer_strategy_id": req.underperformer_strategy_id,
                "candidate_count": len(candidates),
                "partial_data": bridge_partial_data,
            },
        )
    except Exception as audit_exc:  # noqa: BLE001
        logger.error(
            "bridge audit emit failed (run still succeeded): %s",
            audit_exc, exc_info=True,
        )

    return {
        "ok": True,
        "status": "complete",
        "portfolio_id": req.portfolio_id,
        "underperformer_strategy_id": req.underperformer_strategy_id,
        "candidates": candidates,
        # NEW-C19-02: surface partial_data when scores were computed against
        # a renormalized subset (some strategies had no returns_series).
        "partial_data": bridge_partial_data,
        "computed_from_n_of_m": f"{len(portfolio_returns)} of {len(strategy_ids)}" if bridge_partial_data else None,
    }


# ---------------------------------------------------------------------------
# Endpoint 4: POST /api/verify-strategy
# ---------------------------------------------------------------------------

@router.post("/verify-strategy", response_model=VerifyStrategyResponse)
@limiter.limit(
    "5/hour", key_func=partial(tenant_or_platform_key, scope="verify_strategy")
)
async def verify_strategy(request: Request, req: VerifyStrategyRequest) -> dict[str, Any]:
    """Verify a strategy from exchange API keys (landing page flow).

    Phase 19 / PR-X2 (pre-BACKBONE-04 step (d)) — this endpoint no longer
    writes to ``verification_requests``. Migration 107 (the VIEW shim, PR-D)
    renames that table to ``verification_requests_legacy`` and replaces it
    with a read-only VIEW backed by ``strategy_verifications``; any INSERT
    or UPDATE here would hit the INSTEAD OF triggers and raise 42501,
    breaking the kill-switch auto-rollback path (BACKBONE-05 D-4) that
    falls back to this endpoint when the unified-backbone flag flips off
    on a Sentry error-rate breach.

    The TS caller at ``src/app/api/verify-strategy/route.ts``
    (Phase 19 BACKBONE-04 step (a)) upserts the ``strategy_verifications``
    row directly with the verification_id this endpoint returns. We just
    own the compute path: validate the keys, fetch trades, score the
    portfolio, and return the metrics. The verification_id is generated
    locally via uuid.uuid4().
    """
    # SFOX-05 (F7): sfox is a NAV-backed venue whose returns come from the
    # balance-history usd_value series (the sfox broker-dailies branch), NOT from
    # fills — so the fill-based verify flow cannot serve it, and routing it into
    # the ccxt-construction path below would raise a generic ValueError (or, worse,
    # a network-timeout-shaped envelope) that misleads the caller. Reject EARLY with
    # HONEST copy: no KEY_NETWORK_TIMEOUT misdirection, no fake connection error.
    # The verify UI does not offer sfox until Phase 122; sfox accounts connect via
    # the add-key flow (process_key → derive_broker_dailies), not this endpoint.
    if req.exchange == "sfox":
        raise HTTPException(
            status_code=400,
            detail=(
                "sFOX strategy verification is not yet available through this "
                "flow. sFOX accounts connect via the add-key flow — fill-based "
                "verification does not apply to a NAV-backed venue."
            ),
        )

    # Audit H-0535 — the credential fields are pydantic.SecretStr (so they
    # never leak into repr/validation errors/tracebacks). Unwrap the raw
    # values ONCE here for the handshake + idempotency-fingerprint consumers
    # below. The SecretStr objects themselves remain on `req` for
    # `_redact_credentials`, which unwraps them itself.
    api_key = req.api_key.get_secret_value()
    api_secret = req.api_secret.get_secret_value()
    passphrase = req.passphrase.get_secret_value() if req.passphrase is not None else None

    # Defense-in-depth per-email rate limit (IP-only limit above is decorative
    # against rotated-IP attackers). Composed with the slowapi IP budget.
    if not _check_verify_strategy_email_rate((req.email or "").strip().lower()):
        # TS-23 (146-02, D-146-3): migrated per TS-23 onto the nested
        # service_error envelope — the ONE winning 429 raise-site shape. Wait
        # from the same constant `_check_verify_strategy_email_rate` uses
        # (PYAPIFIX2-04). ⚠️ This route has NO TS caller today (0 hits for
        # "verify-strategy" in src/lib/analytics-client.ts), so the rationale
        # is CLASS INTEGRITY, not user impact: a class closed at three of its
        # four sites re-opens the moment the fourth is revived.
        raise service_error(
            429,
            "RATE_LIMITED",
            retryable=True,
            retry_after=_VERIFY_STRATEGY_EMAIL_RATE_WINDOW_SEC,
            detail="Too many verification attempts for this email. Try again later.",
        )

    # Audit H-0592 — Idempotency-Key support. A flaky-client retry on the
    # same key returns the cached response (with idempotent_replay=True)
    # instead of firing two live exchange handshakes per call. Scope: in
    # process memory; cross-worker dedup would need a Redis surface but
    # the same-process case is the common one and gives us most of the
    # protection.
    # Starlette Request.headers is always a Headers mapping (never raises on
    # .get()); no defensive try/except needed. Empty / missing header → skip.
    idempotency_key = (request.headers.get("Idempotency-Key") or "").strip()
    if idempotency_key:
        cached = _verify_strategy_idempotency_lookup(
            req.email, req.exchange, api_key, idempotency_key,
        )
        if cached is not None:
            return {**cached, "idempotent_replay": True}

    try:
        exchange = create_exchange(req.exchange, api_key, api_secret, passphrase)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        # Capture exception class + redacted message for diagnostics. Project
        # policy forbids empty catch blocks; opaque failures hide CCXT signature
        # changes, ImportError on missing extras, and transient network errors.
        logger.exception(
            "verify_strategy: create_exchange failed (%s): %s",
            type(exc).__name__, _redact_credentials(str(exc), req),
        )
        # B3 / PYAPIFIX-03 (H-2). create_exchange performs ZERO network I/O, so a
        # non-ValueError escape here is ours (a ccxt signature change, an
        # ImportError on a missing extra, an OOM) and never the venue's. The 400
        # this used to raise blamed the caller for our bug and, being a 4xx,
        # counted against nothing.
        #
        # Read this arm beside the SECOND create_exchange ~50 lines below, whose
        # handler already answers 500 "Strategy verification failed". One
        # function, one callee, two verdicts — that divergence is what proved the
        # class was real, and 500 is the half that was already right.
        #
        # SERVICE-PERMANENT (R-1): 500, retryable:false, no dependency (140.2 keys
        # its breaker on it — SEAMCORE-01), no Retry-After. Same code, same copy
        # as B1 (routers/internal.py) and B2 (routers/exchange.py). The redacted
        # diagnostics stay in the logger.exception above, never in the body.
        raise service_error(
            500,
            "ADAPTER_INIT_FAILED",
            retryable=False,
            detail="Something went wrong on our side while opening this connection. Nothing is wrong with your key.",
        )

    try:
        validation = await validate_key_permissions(exchange)
    except Exception as exc:
        # Redact api_key/api_secret/passphrase before logging — CCXT auth-error
        # messages embed the api_key in signature-mismatch text, leaking it to
        # Sentry breadcrumbs that the PII scrubber doesn't touch.
        logger.error(
            "verify_strategy: key validation error (%s): %s",
            type(exc).__name__, _redact_credentials(str(exc), req),
        )
        raise HTTPException(status_code=500, detail="Key validation failed. Please check your credentials.")
    finally:
        try:
            await aclose_exchange(exchange)
        except Exception as exc:
            # Don't break the response, but DO log — connection leaks and SSL
            # shutdown errors are operator-relevant.
            logger.warning(
                "verify_strategy: exchange.close() failed (%s): %s",
                type(exc).__name__, exc,
            )

    if validation.get("error"):
        # PYAPIFIX2-01 (C7) — the seventh and last member of the venue-transient
        # class: byte-equivalent to the C6 collapse in routers/exchange.py, same
        # producer (`validate_key_permissions`), same discarded discriminator.
        #
        # ⚠️ This route is DEAD — `/api/verify-strategy` appears among none of the
        # nine seam paths in src/lib/analytics-client.ts, and the Next.js route of
        # the same name calls /process-key, not this handler. It is closed on
        # CLASS INTEGRITY grounds only, never on a "carries real traffic"
        # argument, which is false here: a class closed at six of its seven
        # structurally identical sites re-opens the moment the seventh is revived.
        #
        # Shape rationale, the verbatim-code rule and the recoverable derivation
        # are all documented at the C6 site in routers/exchange.py; this site
        # applies the SAME rule rather than re-deriving a local one, because a
        # site-local re-derivation is how two sites drift apart.
        raise VenueTransientHTTPException(
            status_code=424,
            code=validation["error_code"],
            detail=validation["error"],
            recoverable=validation["error_code"] not in PERMANENT_VALIDATION_ERROR_CODES,
        )

    verification_id = str(uuid.uuid4())
    supabase = get_supabase()

    def _fail_vr(msg: str) -> None:
        # Phase 19 / PR-X2 — no-op. The legacy state-machine UPDATE on
        # ``verification_requests`` is gone (migration 107 makes it a
        # read-only VIEW). The TS caller's ``strategy_verifications``
        # upsert owns the row's state-machine; we log here so failures
        # still surface in service logs / Sentry breadcrumbs.
        logger.warning("verify_strategy %s failed: %s", verification_id, msg)

    try:
        exchange = create_exchange(req.exchange, api_key, api_secret, passphrase)
        try:
            trades = await fetch_all_trades(exchange)
            # 274 review SF-M1: drain the realized read's DQ flags on the next statement (the
            # balance call must not reset them), as the cron sync does.
            _read_verdict = daily_pnl_read_verdict(get_and_clear_last_dq_flags())
            account_balance = await fetch_usdt_balance(exchange)
        finally:
            await aclose_exchange(exchange)

        # A refused or incomplete realized read (a non-USD Binance account's `[]`, a ceiling prefix,
        # the spot fallback, a failed read) is not a short history: name it instead of reporting
        # "Insufficient trade history" or scoring spot fills. Closed tokens, no exchange text.
        if _read_verdict.reasons:
            _fail_vr("Realized read refused or incomplete: " + ", ".join(_read_verdict.reasons))
            raise VenueTransientHTTPException(
                status_code=424,
                code=_read_verdict.reasons[0],
                detail="Failed to fetch trades from exchange: " + ", ".join(_read_verdict.reasons),
                recoverable=set(_read_verdict.reasons) == {"daily_pnl_fetch_error"},
            )

        if not trades or len(trades) < 2:
            _fail_vr("Insufficient trade history. At least 2 trades required for verification.")
            raise HTTPException(status_code=400, detail="Insufficient trade history")

        returns = trades_to_daily_returns(trades, account_balance=account_balance)
        if len(returns) < 2:
            _fail_vr("Insufficient trading days after aggregation.")
            raise HTTPException(status_code=400, detail="Insufficient trading days")

        # Period returns
        period_returns = compute_period_returns(returns)

        # Equity curve
        cumulative = (1 + returns).cumprod()
        equity_curve = _series_to_curve(cumulative)

        # TWR — the forward TWR scalar now derives from the equity endpoint ratio
        # via total_return_from_equity (Phase 114 / BACKBONE-01).
        twr = total_return_from_equity(cumulative)

        # Annualized sharpe + vol now derive from the unified backbone
        # compute_all_metrics via sharpe_vol_status_from_backbone (Phase 114 /
        # BACKBONE-01), so the router call sites read the one backbone instead of
        # a private helper that could drift apart.
        _vol, sharpe, _sharpe_status = sharpe_vol_status_from_backbone(returns)

        matched_strategy_id: str | None = None
        # Distinguish FOUR outcomes the previous code collapsed:
        #   matched / no_match / matching_partial / matching_unavailable
        # so the user / dashboard can tell "no peer found" from "matching
        # unavailable" AND from "we only looked at the most-recent
        # _MATCH_CANDIDATE_LIMIT and didn't find one in that window".
        #
        # audit-2026-05-07 red-team (CRITICAL conf 7): when the catalog
        # is larger than `_MATCH_CANDIDATE_LIMIT`, the bounded SELECT
        # silently truncates — the user's actual peer strategy may be
        # the (N+1)th-most-recent and would NEVER be compared. Pre-fix
        # the endpoint returned `matching_status='no_match'` in that
        # case, a FALSE NEGATIVE on a user-facing correctness promise.
        # `matching_partial` surfaces the truncation so callers can
        # render "we only looked at the most-recent 30 strategies" UI
        # instead of "nobody else trades like you". The followup is the
        # tracked fingerprint-based shortlist (audit H-0594 followup);
        # this is the minimum-touch correctness fix.
        matching_status = "no_match"
        try:
            # Order by recency so the slice is deterministic when the catalog
            # exceeds the limit; otherwise Postgres returns a random 100-row
            # window and the user's actual strategy may silently drop out.
            published_result = supabase.table("strategies").select("id").eq(
                "status", "published"
            ).order("created_at", desc=True).limit(_MATCH_CANDIDATE_LIMIT).execute()
            published_ids = [row["id"] for row in rows(published_result)]

            # Detect the partial-coverage case before the matching loop
            # so we can flip `matching_status` if no match is found in the
            # bounded window. `>=` (not `==`) because Supabase's `.limit`
            # is an upper bound — a degenerate post-LIMIT plan could in
            # theory return fewer than the requested count, but never more.
            hit_candidate_cap = len(published_ids) >= _MATCH_CANDIDATE_LIMIT

            if published_ids:
                # Phase 164.6.6.2.2 (D-06): `daily_returns` and
                # `data_quality_flags` ride the same row so the shared boundary
                # can read each published strategy as DAILY RETURNS (the stored
                # `returns_series` is a cumulative curve, not returns).
                sa_result = supabase.table("strategy_analytics").select(
                    "strategy_id, returns_series, daily_returns, data_quality_flags"
                ).in_("strategy_id", published_ids).execute()

                # Vectorized matching: build a DataFrame of all existing series and
                # compute correlations in one call instead of per-strategy loop.
                #
                # audit-2026-05-07 H-0594 — trim each `returns_series`
                # JSONB to its trailing _MATCH_RETURNS_SERIES_MAX_POINTS
                # entries BEFORE deserializing into a pd.Series. Without
                # this cap, a runaway upstream write that ballooned a
                # single series to 10k+ records would still pin tens of
                # MB per verify_strategy call even with the candidate
                # count capped by _MATCH_CANDIDATE_LIMIT. The trailing
                # slice is the relevant window for correlation matching
                # anyway — older history dilutes the recent-regime
                # signal verify_strategy is actually looking for.
                #
                # Phase 164.6.6.2.2 (D-06): the trim PRECEDES the conversion and
                # covers BOTH list columns the boundary can read. A curve cut to
                # its trailing N levels then loses only its own first point at
                # the boundary (N - 1 returns); converting first would build the
                # full series in memory, which is what the cap exists to stop.
                # A dict-shaped `daily_returns` is passed through as stored.
                existing: dict[str, pd.Series] = {}
                for row in rows(sa_result):
                    raw_curve = row.get("returns_series")
                    trimmed_curve = _trim_returns_series(raw_curve)
                    # G3-1 (a): a stored curve is read against its implicit 1.0 base
                    # (day 0 = w0 - 1). A curve the trim CUT has lost its head, so its
                    # first level is a multi-year cumulative return, not one day:
                    # read it with the old pairing. Only a list can be cut; a null or
                    # malformed curve passes through the trim unchanged (never
                    # ``len(None)``), is not cut, and reaches the boundary as before.
                    cut = (
                        isinstance(raw_curve, list)
                        and trimmed_curve is not None
                        and len(trimmed_curve) < len(raw_curve)
                    )
                    trimmed_row = {
                        **row,
                        "returns_series": trimmed_curve,
                        "daily_returns": _trim_returns_series(row.get("daily_returns")),
                    }
                    # ``keep_absent=True``: an undefined day stays a NaN so the USD
                    # conversion below prices a one-day move over that one day, as
                    # ``portfolio_bridge`` does; the ``dropna`` on ``aligned``
                    # discards it from the correlation either way.
                    s = daily_returns_from_row(
                        trimmed_row,
                        name=row["strategy_id"],
                        keep_absent=True,
                        from_base=not cut,
                    )
                    if s is not None:
                        existing[row["strategy_id"]] = s

                # Phase 164.6.6.2.1 (D-04, D-10): the uploaded `returns` are the
                # trade-derived USD series, so every BTC-unit candidate is put in
                # USD here, AFTER the trim above (the memory cap bounds what is
                # deserialised, so converting first would build the full series).
                # An unconvertible native candidate is a MISSING series (D-02):
                # dropped from `existing`, never correlated raw. Absence of a BTC
                # price therefore leaves native candidates out of the scan and does
                # not by itself make matching "unavailable".
                _usd = UsdSeriesConverter(get_btc_closes)
                existing, _unconvertible = await _usd.convert(
                    existing, native_units_by_id(rows(sa_result))
                )

                if existing:
                    df = pd.DataFrame(existing)
                    aligned = pd.concat([returns.rename("_target"), df], axis=1).dropna()
                    if len(aligned) >= 30:
                        # Phase 166.1 (C7, D-02): only legs that really disperse can
                        # match; a raw corrwith gave two same-yield constant
                        # strategies a 1.0 correlation, a false "matched".
                        corrs = dispersing_corrwith(
                            aligned.drop(columns=["_target"]), aligned["_target"]
                        )
                        # Filter NaN before idxmax — idxmax over an all-NaN Series
                        # raises, and corrs[NaN] raises KeyError.
                        corrs_clean = corrs.dropna()
                        if not corrs_clean.empty:
                            best = corrs_clean.idxmax()
                            if corrs_clean[best] > _MATCH_CORRELATION_THRESHOLD:
                                matched_strategy_id = best
                                matching_status = "matched"

            # If no match was found AND the SELECT hit the candidate
            # cap, surface that we only compared the most-recent slice.
            # The truthful answer is "we did not find a peer in the
            # bounded window we examined" — NOT "no peer exists".
            if matching_status == "no_match" and hit_candidate_cap:
                matching_status = "matching_partial"
        except Exception as exc:
            # Surface the real cause; flag the outcome so callers can tell
            # "we tried and didn't find" from "matching is down".
            matching_status = "matching_unavailable"
            logger.exception(
                "verify_strategy: strategy matching failed (%s): %s",
                type(exc).__name__, exc,
            )

        results_payload = sanitize_metrics({
            "twr": twr,
            "sharpe": sharpe,
            "return_24h": period_returns.get("return_24h"),
            "return_mtd": period_returns.get("return_mtd"),
            "return_ytd": period_returns.get("return_ytd"),
            "equity_curve": equity_curve,
            "trade_count": len(trades),
        })

        # Phase 19 / PR-X2 — the legacy ``verification_requests`` UPDATE
        # has been removed (migration 107 makes the table a read-only
        # VIEW; any UPDATE here would raise 42501). The TS caller owns
        # the strategy_verifications row's state-machine transitions
        # and persists public_token / expires_at on its side. We return
        # the computed metrics in the response so the caller can stamp
        # them onto strategy_verifications.metrics_snapshot if desired.
        response = {
            "ok": True,
            "status": "complete",
            "verification_id": verification_id,
            "matched_strategy_id": matched_strategy_id,
            "matching_status": matching_status,
            "results": results_payload,
            "twr": twr,
            "sharpe": sharpe,
            **{k: period_returns.get(k) for k in ("return_24h", "return_mtd", "return_ytd")},
        }
        # Cache on Idempotency-Key for replay-protection on flaky-client
        # retries (audit H-0592).
        if idempotency_key:
            _verify_strategy_idempotency_store(
                req.email, req.exchange, api_key, idempotency_key, response,
            )
        return response

    except HTTPException:
        raise
    except Exception as exc:
        # SECURITY F5(a) (red-team HIGH8 + HIGH7): this OUTER handler wraps the
        # second compute block (fetch trades → score → match). CCXT fetch-time
        # exceptions embed the api_key verbatim in their message, and
        # `exc_info=True` ships the api_key/api_secret stack-locals to Sentry.
        # The inner handlers (create_exchange, validate_key_permissions) already
        # redact via `_redact_credentials(str(exc), req)` and do NOT set
        # exc_info on the credential-bearing path — mirror them here: redact the
        # message and drop exc_info so no raw secret or stack-local reaches the
        # log record / Sentry breadcrumb.
        logger.error(
            "verify_strategy: computation failed for %s: %s",
            verification_id,
            _redact_credentials(str(exc), req),
        )
        _fail_vr("Verification failed. Use the contact form if this persists.")
        raise HTTPException(status_code=500, detail="Strategy verification failed")
