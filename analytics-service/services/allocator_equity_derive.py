"""Canonical allocator equity derivation — pure blend + coverage segmentation.

Phase 115 (E2), STITCH-01 (this module's blend half) + STITCH-06 seam contract
(the segmentation half). Pure, I/O-free functions: callers inject every series
and weight; nothing here touches supabase, the network, or the filesystem, so the
downstream plan-03 $-ledger core and the Phase 115.1 worker-side display
derivation both build on a hermetically testable foundation.

WHY THIS MODULE EXISTS
----------------------
Python must OWN the canonical allocator blend so the match engine, the factsheet,
and the live-baseline UI converge on one derivation. The Phase-36 TypeScript blend
in ``src/lib/queries.ts::liveBaselineMetricsFromPerKeyDailies`` (L2135-2256) is the
display-era SEMANTIC PRECEDENT — not the owner. This module ports its three
decisions canonically:

  * D1 — one "strategy" per ``api_key_id`` from its ``csv_daily_returns`` series;
         WEIGHT = that key's STATIC share of CURRENT equity (from holdings), NOT a
         time-varying / performance-tracking weight (queries.ts L2155-2210).
  * D2 — AUM stays from holdings; only the curve SHAPE + KPIs come from the blend.
         AUM is NOT this module's concern (the $-ledger is plan-03 / STITCH-03/04).
  * D3 — the blend is ALL-OR-NOTHING: if any eligible key has an EMPTY per-key
         series the WHOLE allocator degrades to the honest-empty baseline, never a
         mixed-annualization-basis half-blend (queries.ts L2105-2112, L2266-2275).

PARTIALLY-MISSING DAYS (constant-divisor 0-fill; the TS PRESENT-window path)
---------------------------------------------------------------------------
On a union day where a subset of keys lacks a row, we 0-FILL that key's return in the
NUMERATOR only and keep the divisor at the CONSTANT full weight mass:
``blended_r_t = Σ_i w_i · r_i,t(0-filled) / Σ_i w_i``.

D2 (attribution): this matches the TS engine's PRESENT-window path only
(``strategyReturns[s.id] = map.get(d) ?? 0`` + a constant divisor, scenario.ts
L411-415). The TS engine ALSO has an ABSENT-window path that RENORMALIZES the divisor
to exclude not-yet-started keys (scenario.ts L407-409 excludes absent members from
``activeWeightSum``). This module does NOT replicate that absent-window renorm — it
always uses the constant divisor — which is exactly the source of the HIGH-1
divergence below. So this is a deliberate NON-replication, not "the TS exactly."

D1 (scope of the guarantee): the constant-divisor 0-fill is safe for INTERIOR
partial-missing days. It is NOT structurally prevented here from a key's EXCLUSIVE
lead/tail day: ``blend_concurrent_returns`` receives the RAW union and is NOT wired to
``segment_coverage`` (only ``allocator_equity_curve`` is). An exclusive lead/tail day
IS 0-filled at full weight in THIS module and is SURFACED (never prevented here) via
the ``exclusive_fill_days`` flag / ``DegradeReason.EXCLUSIVE_FILL``. The structural
prevention — feeding the blend one ``Segment`` at a time so only genuine concurrent
blocks reach it — is the Phase-115.1 wiring (see the HIGH-1 comment in
``blend_concurrent_returns``); do NOT delete the ``exclusive_fill_days`` guard as
"redundant" until that wiring lands.

BINDING INVARIANTS
------------------
  * ADDITIVE ONLY. This module NEVER reads, writes, or upserts
    ``allocator_equity_snapshots`` and never imports the writer arm of
    ``equity_reconstruction`` (Pitfall 5 — two writers racing the same table). The
    legacy store keeps sole ownership of its table; STITCH-02 (its physical
    retirement) is DEFERRED because the reader census did not clear. See
    ``.planning/phases/115-e2-allocator-equity-reconstruction-scope-gated-verify-first/115-STITCH-02-DEFERRAL.md``.
    Residual readers pinning the store alive: R1 (match.py per-SYMBOL breakdown),
    R2 (compare per-symbol adapter), R3-partial (getMyAllocationDashboard
    breakdown / provenance fields), R5 (GDPR export manifest), R6 (SQL enqueue +
    pg_cron + compute_job_kinds constraints).
  * Landmine L1. Concurrent sibling keys compose via the CAPITAL-WEIGHTED BLEND,
    NEVER via ``stitch_composite.assert_windows_disjoint`` /
    ``stitch_clipped_series`` (those RAISE ``CompositeOverlapError`` on overlap BY
    DESIGN). Only the window VOCABULARY (``windows_overlap``, half-open
    ``[start, end)``) is reused, and only for SEQUENTIAL rotation boundaries.
  * No raw USD in logs/exceptions (T-115-03 / T-73-02). Weights are ratios (fine);
    equity magnitudes never enter a log or raise string. Flags carry bools/counts.

Purity: pandas + stdlib + typing ONLY.
"""
from __future__ import annotations

import math
import re
from collections import defaultdict
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from enum import Enum
from typing import TYPE_CHECKING, Any, Final, TypeVar

import pandas as pd

from services.external_flows import ExternalFlow
from services.nav_twr import DUST_NAV_FLOOR, NavReconstructionError

if TYPE_CHECKING:  # annotation only: this module stays free of the exchange adapter at runtime
    from services.deribit_ingest import DeribitNativeAccountState
# STITCH-05: the KEPT cashflow/IRR surface the unified backbone cannot reproduce
# gets its first production caller via ``mwr_and_dietz_from_ledger`` (thread-only).
from services.portfolio_metrics import compute_modified_dietz, compute_mwr
from services.stitch_composite import MemberWindow, windows_overlap

class DegradeReason(str, Enum):
    """C3: the CLOSED set of degradation signals every producer emits (a ``str``
    enum so it JSON-serializes as its token and compares equal to the legacy string).
    CLASSIFIED benign vs blocking so a consumer can honor the fail-loud signal via
    ``is_trustworthy`` instead of re-implementing the stringly-typed ``flags`` policy
    (the MEDIUM-6 / LOW-7 class). Do NOT grow a display-policy engine here — 115.1
    refines nuance; this is the minimal correct/suspect split.

    BENIGN — informational; the curve/blend/replay number is still CORRECT:
    """

    # ── BENIGN (curve is correct) ──
    WINDOW_TRUNCATED = "window_truncated"
    STALE_MARK_CARRY = "stale_mark_carry"
    CLASSIFIED_ROTATION = "classified_rotation"
    # honest-empty tokens (no data — a HONEST signal, never a fabricated number)
    NO_KEYS = "no_eligible_keys"
    MISSING_SERIES = "d3_missing_series"
    ZERO_WEIGHT_MASS = "zero_weight_mass"
    NO_ANCHOR = "no_anchor"
    NO_ANCHORED_KEYS = "no_anchored_keys"
    # ── BLOCKING (number is SUSPECT — a consumer must refuse) ──
    UNCLASSIFIED_ROTATION = "unclassified_rotation"
    EXCLUSIVE_FILL = "exclusive_fill"
    OUT_OF_WINDOW_FLOW = "out_of_window_flow"
    # 167.1.2.2 D-13: a full-history venue's opening deposit run (consecutive flow
    # days ending the day before the first return day) after which the replay
    # implies capital that was NOT near zero before the first flow. The curve starts
    # from money the ledger never funded, so the early levels are suspect. This is
    # the honest name for the fact; ``out_of_window_flow`` says only where a flow
    # sits, not whether the account reconciles to a zero start.
    INCEPTION_UNRECONCILED = "inception_unreconciled"
    DROPPED_KEY = "dropped_key"
    # 167.1.2 C2 silent-failure SFH-10: a book-return day whose level, return or
    # sum was non-finite. It was reported under the benign
    # skipped_nonpositive_denominator flag; a non-finite input is not benign.
    NONFINITE_RETURN = "nonfinite_return"
    # 167.1.2 C2 round 2 (SFH-R2-03): a shared account whose counted member's
    # series starts later than an older member's, where the older history could
    # not be joined honestly (``stitch_shared_account`` refused). The curve then
    # starts at the counted member's first day, so the book's window is shorter
    # than its history. Round 1 marked this with a benign flag; it is not.
    SHARED_ACCOUNT_HISTORY_TRUNCATED = "shared_account_history_truncated"
    # 167.1.2 C2 round 2 (SFH-R2-04): a shared account none of whose keys works.
    # It is counted once, but its series stopped the day its keys began failing
    # and is carried flat at r = 0 while the rest of the book moves, diluting the
    # book's return with frozen capital. Round 1 raised a benign flag of the
    # same name that nothing reads, so the book read "ready".
    SHARED_ACCOUNT_NO_WORKING_KEY = "shared_account_no_working_key"
    # 167.1.2.2 round-1 review (SFH M2): a key's ``key_inputs`` row and its stored
    # return series describe different derive runs. The dropped-day P&L the row carries
    # sits on a day that now HAS a return, so it could not be used and was ignored. The
    # two writes are not atomic, so a compose between them reads a stale/fresh mix, and
    # the levels it rebuilds from it are not the writer's. Counted in
    # ``dropped_day_pnl_ignored_days``; blocking because the curve is suspect, not
    # because any one number is wrong.
    KEY_INPUTS_MISMATCH = "key_inputs_mismatch"
    # RETIRED by Phase 186 (D-03, D-07): never raised, and not in ``_BLOCKING_REASONS``. It
    # stays a member because PROD ``equity_curve`` rows written before Phase 186 carry the token
    # until the daily recompute replaces them, and the readers (TS reader, SQL census) keep
    # mapping a stored one. It was 167.1.2.1.1 SC-2 (D-03, 2026-10-16): a single eligible key
    # that is FAILING (not ``working_holder_predicate``) whose last return day is before the
    # book's last return day, carried flat at r = 0 while the rest of the book moved. A dead
    # key now affects only itself: the job exits it on its last good day through the departed
    # path and names it (``failing_key_exits`` in the payload), so the curve stays trustworthy.
    FAILING_KEY_SERIES_ENDED = "failing_key_series_ended"
    # 167.1.2.1.1 SC-3 (D-03, 2026-10-16): the members of a stitched shared account list
    # DIFFERENT flow totals for a day the older member owns (see
    # ``stitch_flow_disagreement_days``). The stitch keeps the owner's flows and discards
    # the newer key's, so the curve is built on flows the account's own keys do not agree
    # on, and it read "ready". Blocking; the stitch itself is unchanged (D-03 asks for a
    # blocking reason, not a different join). The reader maps it onto the existing
    # truncated-history line (D-04: no new copy).
    SHARED_ACCOUNT_FLOWS_DISAGREE = "shared_account_flows_disagree"
    # 167.1.2.1.1 SC-6 (D-03, 2026-10-16): two or more eligible WORKING keys on one
    # venue that stamps an account id, all still identity-unknown (see
    # ``identity_pending_venues``). Until the stamper reads their account ids the derive
    # cannot tell whether they read one account (counted twice) or two, so the book may be
    # double-counted. The reader already holds such a book from the key list; this makes
    # the STORED curve say so too. Blocking; it reads grouping and changes none of it. The
    # reader maps it onto the existing ``account_identity_pending`` line (D-04).
    ACCOUNT_IDENTITY_PENDING = "account_identity_pending"


# The BLOCKING subset: any of these present -> ``is_trustworthy`` is False.
_BLOCKING_REASONS: frozenset[DegradeReason] = frozenset(
    {
        DegradeReason.UNCLASSIFIED_ROTATION,
        DegradeReason.EXCLUSIVE_FILL,
        DegradeReason.OUT_OF_WINDOW_FLOW,
        DegradeReason.INCEPTION_UNRECONCILED,
        DegradeReason.DROPPED_KEY,
        DegradeReason.NONFINITE_RETURN,
        DegradeReason.SHARED_ACCOUNT_HISTORY_TRUNCATED,
        DegradeReason.SHARED_ACCOUNT_NO_WORKING_KEY,
        DegradeReason.KEY_INPUTS_MISMATCH,
        DegradeReason.SHARED_ACCOUNT_FLOWS_DISAGREE,
        DegradeReason.ACCOUNT_IDENTITY_PENDING,
    }
)


def _is_trustworthy(reasons: frozenset[DegradeReason]) -> bool:
    """True iff NO blocking degradation reason is present (a benign window-truncation
    / stale-mark / honest-empty does NOT block; a suspect number does)."""
    return not (reasons & _BLOCKING_REASONS)


def blocking_degrade_tokens(tokens: Sequence[str]) -> list[str]:
    """The members of ``tokens`` that are BLOCKING ``DegradeReason`` values, sorted.
    The derive job uses it to carry a compose's own blocking causes onto a refusal row
    (``compose_empty_blocked``); a benign or unknown token is not carried."""
    blocking = {reason.value for reason in _BLOCKING_REASONS}
    return sorted({str(t) for t in tokens if str(t) in blocking})


class DeriveRefusal(str, Enum):
    """167.1.2.1.1 SC-1 (D-04): the CLOSED set of reasons the allocator equity derive
    REFUSES to publish a curve at all. A sibling of ``DegradeReason``, deliberately not
    folded into it: a ``DegradeReason`` describes a curve that WAS composed (and how far
    to trust it), while these describe "no curve". The value of each member is its
    lower-case name, and it is the token ``refusal_payload`` stores and the reader
    (``untrustworthyRebuildReason`` in src/lib/queries.ts) maps onto a line it already
    has.
    """

    # The allocator's daily returns exceed the read's hard cap; nothing was composed.
    RETURNS_READ_CAP = "returns_read_cap"
    # Phase 183 D-01 retired the marked-duplicate refusal: the account-group resolution
    # counts a marked duplicate once. A stored row carrying the old token reads through
    # ``legacy_refusals`` in tests/fixtures/derive_refusal_rows.json.
    # Two live keys read one exchange account with no marker between them.
    ACCOUNT_IDENTITY_COLLISION = "account_identity_collision"
    # A persisted value is corrupt (a NULL return, a non-numeric or non-finite flow).
    INPUT_CORRUPT = "input_corrupt"
    # F1b: an eligible key has neither returns nor a key_inputs row yet (backfill window).
    COMPOSE_INCOMPLETE = "compose_incomplete"
    # B2: the compose came back with no curve and nothing blocking it (nothing to draw yet).
    COMPOSE_EMPTY = "compose_empty"
    # B2: the compose came back with no curve AND a blocking cause. Its own token so the
    # wait mapping of ``compose_empty`` cannot swallow a cause the owner is not waiting out.
    COMPOSE_EMPTY_BLOCKED = "compose_empty_blocked"
    # The compose refused a structural input (the core's loud asserts).
    COMPOSE_REFUSED = "compose_refused"
    # 225 CONN-03 (CONTEXT Q6): a key with no broker server reads a login whose keys carry two
    # or more servers, so its account cannot be placed. Unreachable for a new key under the
    # founder ruling of 2026-11-25 (connect refuses an MT5 key without a server, and existing
    # ones are deleted); kept only as a fail-loud tripwire, behaviour unchanged.
    ACCOUNT_SERVER_AMBIGUOUS = "account_server_ambiguous"


# 234 NOCAP-03: the CLOSED set of routes by which a no-capital key takes ``dropped_key``, the
# keys of ``payload["inputs"]["no_capital_exit_refused"]``. It is neither a ``DegradeReason`` nor a
# ``DeriveRefusal``: those describe a book's trust and a refused book, and
# ``tests/fixtures/derive_refusal_rows.json`` pins both for three runtimes. A route here is a
# per-run count that never changes ``is_trustworthy`` (``dropped_key`` already blocks).
NO_CAPITAL_REFUSAL_REASONS: Final[frozenset[str]] = frozenset(
    {
        # selection (A2): the live read says empty over a stored terminal above the dust floor
        "funded_terminal",
        # selection: the key has returns and a no-capital token but no stored terminal
        "no_stored_terminal",
        # apply loop (D-10): the exit would consume or drop more than dust
        "consumes_more_than_dust",
        # compose: the replay of the candidate raised (``NavReconstructionError``)
        "replay_refused",
        # compose: the replay of the candidate returned a blocking reason
        "blocking_reason",
        # compose: an interior hole of the candidate lacks its stored segment terminals
        "segment_terminals_missing",
        # job: a whole-compose refusal reverted every candidate to its stored inputs
        "compose_reverted",
        # selection: the stored terminal is below -DUST_NAV_FLOOR (negative equity is not an exit)
        "negative_terminal",
        # apply loop: a ``LEDGER_PROOF_VENUES`` key whose own row carries no writer basis, so no
        # independent proof that the account is empty
        "ledger_basis_absent",
        # apply loop: a ``LEDGER_PROOF_VENUES`` key whose own deal ledger sums above the dust floor
        "ledger_level_funded",
        # apply loop: a ``LEDGER_PROOF_VENUES`` key whose own deal ledger sums below
        # ``-DUST_NAV_FLOOR`` (stored deals missing funding), which is no proof of an empty account
        "ledger_level_negative",
        # job (NOCAP-02): an exception that is not a ``NavReconstructionError`` was raised while a
        # candidate was in play, from the apply loop or the compose call; every candidate was
        # reverted once to its inputs exactly as stored
        "candidate_exception",
    }
)


def no_capital_refusal_field(counts: Mapping[str, int]) -> dict[str, int]:
    """234 NOCAP-03: the one place a no-capital refusal token or count is checked.

    Returns a NEW dict with sorted keys and positive integer counts, dropping zeros. Raises
    ``ValueError`` for a token outside ``NO_CAPITAL_REFUSAL_REASONS``, for a count that is a
    ``bool`` or not an ``int``, and for a negative count. A message never echoes the offending
    token (it may have been read from storage): it names the class of the fault only."""
    out: dict[str, int] = {}
    for token in sorted(counts):
        n = counts[token]
        if token not in NO_CAPITAL_REFUSAL_REASONS:
            raise ValueError("unknown no-capital refusal token")
        if isinstance(n, bool) or not isinstance(n, int):
            raise ValueError("no-capital refusal count is not an integer")
        if n < 0:
            raise ValueError("no-capital refusal count is negative")
        if n:
            out[token] = n
    return out


def refusal_payload(
    token: str,
    *,
    composed_at: str,
    extra_reasons: Sequence[str] = (),
    no_capital_exit_refused: Mapping[str, int] | None = None,
    lifecycle_watermark: str | None = None,
    key_omissions: Sequence[Mapping[str, Any]] = (),
) -> dict[str, Any]:
    """167.1.2.1.1 SC-1 (D-04): the ``equity_curve`` row payload for a derive REFUSAL.

    The refusal is persisted in the SAME ``(allocator_id, 'equity_curve')`` row the
    reader already reads, in one atomic upsert, so a stale trustworthy curve is
    replaced rather than deleted and the reason survives on disk. Nothing in it can
    render as a curve, by three guards the reader relies on, each of which holds on its
    own: ``version`` is 2 (so the reader treats it as a current-contract row, not a
    pre-v2 one it would wait out), ``is_trustworthy`` is False, and ``curve`` and
    ``returns`` are empty.

    ``degrade_reasons`` is the sorted set of the token plus ``extra_reasons`` (the
    compose's own blocking tokens on ``compose_empty_blocked``), so the reader's
    token precedence reads one list. ``refusal`` repeats the token as a string, which is
    also how a test tells a refusal row from a curve row. Counts and closed-enum tokens
    only: no venue id or USD figure (T-167.1.2-22, D-09), and no key id but the owner's own in
    ``key_omissions``, the list a curve row carries too (293): it says which account cannot be
    valued when no other is left. Absent when empty.

    ``lifecycle_watermark`` (294 [C3]) is the newest disconnect / delete / reconnect
    stamp over the keys the pass loaded: one timestamp, never a key id or a figure.
    Absent when no key carries one.
    """
    # An Enum member's ``str()`` is "Class.MEMBER"; the stored token is its value.
    def _value(raw: Any) -> str:
        return raw.value if isinstance(raw, Enum) else str(raw)

    payload: dict[str, Any] = {
        "curve": [],
        "returns": [],
        "version": 2,
        "flags": [],
        "degrade_reasons": sorted({_value(token), *(_value(r) for r in extra_reasons)}),
        "is_trustworthy": False,
        "refusal": _value(token),
        "scalars": {"mwr": None, "dietz": None, "computable": False},
        "inputs": {"n_keys": 0, "anchor_asof": None, "composed_at": composed_at},
    }
    if no_capital_exit_refused:
        # 234 NOCAP-03: a refusal written after a no-capital fallback names the routes, counts
        # only. Absent when there were none, so the default call is byte-identical to before.
        field = no_capital_refusal_field(no_capital_exit_refused)
        if field:
            payload["inputs"]["no_capital_exit_refused"] = field
    if lifecycle_watermark is not None:
        payload["lifecycle_watermark"] = lifecycle_watermark
    if key_omissions:
        payload["key_omissions"] = [dict(o) for o in key_omissions]
    return payload


# Backwards-compatible aliases (the enum members ARE these strings).
REASON_NO_KEYS = DegradeReason.NO_KEYS
REASON_MISSING_SERIES = DegradeReason.MISSING_SERIES
REASON_ZERO_WEIGHT_MASS = DegradeReason.ZERO_WEIGHT_MASS
REASON_NO_ANCHOR = DegradeReason.NO_ANCHOR
REASON_NO_ANCHORED_KEYS = DegradeReason.NO_ANCHORED_KEYS


@dataclass(frozen=True)
class BlendResult:
    """The canonical concurrent-blend output.

    ``blended`` is the capital-weighted daily-return Series, or ``None`` on the D3
    honest-empty degrade (never a half-blend). ``flags`` carries JSON-serializable
    bools/counts only — no USD magnitudes. ``degrade_reasons`` is the CLOSED
    ``DegradeReason`` set (C3); ``is_trustworthy`` is False iff any is BLOCKING."""

    blended: pd.Series | None
    flags: dict[str, Any] = field(default_factory=dict)
    degrade_reasons: frozenset[DegradeReason] = field(default_factory=frozenset)

    @property
    def is_trustworthy(self) -> bool:
        return _is_trustworthy(self.degrade_reasons)


def _nonfinite_count(series: pd.Series) -> int:
    """Count non-finite (NaN / ±inf) values in a return series (MEDIUM-2). Pure
    stdlib ``math.isfinite`` per the module's pandas+stdlib purity note."""
    return sum(1 for v in series.to_numpy() if not math.isfinite(float(v)))


_ISO_DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _assert_iso_day_index(index: Any, context: str) -> None:
    """Fail loud (C-idx) if any index label is not a bare ``YYYY-MM-DD`` string. The
    whole module keys days via ``str(d)`` (the ``csv_daily_returns``
    day-key shape). A ``DatetimeIndex`` stringifies to
    ``'YYYY-MM-DD 00:00:00'`` and would SILENTLY MISALIGN flow days vs return days in
    the ``set(r) | set(fbd)`` union — enforce the ISO-day contract at the boundary."""
    for d in index:
        if not (isinstance(d, str) and _ISO_DAY_RE.match(d)):
            raise NavReconstructionError(
                f"{context}: index label {d!r} is not a 'YYYY-MM-DD' day string — "
                "refusing a non-ISO-day index that would misalign flow/return days"
            )


def eligible_key_predicate(key_row: Mapping[str, Any]) -> bool:
    """The role-agnostic eligibility predicate, byte-identical to the phase35
    backfill dispatch filter (``scripts/phase35_backfill_enqueue.py``):

        is_active = true AND sync_status IS DISTINCT FROM 'revoked'
        AND disconnected_at IS NULL

    Mirrored here so the Phase 115.1 display derivation reuses ONE eligibility
    definition. A credential-revoked / soft-disconnected allocator key keeps
    ``is_active = true`` (rows persist for audit continuity) but is NOT eligible —
    the backfill never derives a series for it, so counting it would pin the D3
    gate to the honest-empty baseline forever (queries.ts L2277-2299)."""
    is_active = bool(key_row.get("is_active"))
    sync_status = key_row.get("sync_status")
    disconnected_at = key_row.get("disconnected_at")
    # IS DISTINCT FROM 'revoked' — NULL/anything-but-'revoked' passes.
    return is_active and sync_status != "revoked" and disconnected_at is None


# D-18 (founder, 2026-09-27). The last-sync statuses that make a key NOT
# working. Twin of NOT_WORKING_SYNC_STATUSES in src/lib/account-share-note.ts and
# of the tuple in set_departed_key_history_inclusion (migration 20260927180000);
# a parity test pins all three.
NOT_WORKING_SYNC_STATUSES: frozenset[str] = frozenset({"revoked", "sign_in_failed", "error"})

# The two account_share_kind values that mean "this key reads the same exchange
# account as the key named in account_shared_with_api_key_id" (D-01, D-04).
SHARED_ACCOUNT_KINDS: frozenset[str] = frozenset({"duplicate", "composite_member"})


def working_holder_predicate(key_row: Mapping[str, Any] | None) -> bool:
    """D-18: the READER RULE in COMMENT ON COLUMN api_keys.account_share_kind
    (migration 20260927180000). A key is WORKING when it is active, not
    disconnected, and its last sync is NULL or not revoked / sign_in_failed /
    error. A marked key counts through its holder only while that holder is
    working; otherwise the account is counted by a working sibling instead of
    by nobody. The NULL leg keeps a never-synced key working, as
    ``eligible_key_predicate`` does. A missing row is not working.

    Twin of ``isWorkingHolder`` in src/lib/account-share-note.ts. Every working
    key is eligible; an ``error`` or ``sign_in_failed`` key is eligible but not
    working, which is why a writer that swaps this rule in must also drop such a
    holder from its sum (see ``account_groups``)."""
    if key_row is None:
        return False
    sync_status = key_row.get("sync_status")
    return (
        key_row.get("is_active") is True
        and key_row.get("disconnected_at") is None
        and (sync_status is None or sync_status not in NOT_WORKING_SYNC_STATUSES)
    )


def account_groups(
    key_rows: Sequence[Mapping[str, Any]],
) -> list[list[Mapping[str, Any]]]:
    """The allocator's keys grouped by the exchange account they read.

    A group is a holder plus every key whose ``account_shared_with_api_key_id``
    points at it with a SHARED_ACCOUNT_KINDS marker, followed transitively (a key
    stamped against a holder that was itself once marked). A key that is
    unmarked, carries another kind, points at itself, or points at a key that is
    not among ``key_rows`` is a group of one: an unresolvable marker never merges
    or removes an account.

    Both allocator writers count each group ONCE (Phase 167.1.2 D-01, D-04,
    D-18), so which key of a group is counted is a property of the group, never
    of the order in which the stamper met the keys (C1 review WR-03: the marker's
    direction follows stamp order, not seniority). Deterministic: members sorted
    by id, groups by their first member's id."""
    ids = [str(r.get("id")) for r in key_rows if r.get("id") is not None]
    by_id = {str(r.get("id")): r for r in key_rows if r.get("id") is not None}
    parent = {key_id: key_id for key_id in ids}

    def _find(key_id: str) -> str:
        while parent[key_id] != key_id:
            parent[key_id] = parent[parent[key_id]]
            key_id = parent[key_id]
        return key_id

    for key_id in ids:
        row = by_id[key_id]
        if row.get("account_share_kind") not in SHARED_ACCOUNT_KINDS:
            continue
        holder_id = row.get("account_shared_with_api_key_id")
        if holder_id is None or str(holder_id) == key_id or str(holder_id) not in by_id:
            continue
        left, right = _find(key_id), _find(str(holder_id))
        if left != right:
            parent[max(left, right)] = min(left, right)

    grouped: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    for key_id in sorted(ids):
        grouped[_find(key_id)].append(by_id[key_id])
    return [grouped[root] for root in sorted(grouped, key=lambda r: str(grouped[r][0].get("id")))]


def _login_identities(
    keys: Sequence[Mapping[str, Any]],
) -> tuple[dict[str, tuple[str, str, str] | None], frozenset[str]]:
    """Each key's login identity ``(exchange_key, login, canonical server)``, or ``None``,
    and the ids of the AMBIGUOUS keys.

    225 CONN-03, CONTEXT Q6 (founder ruling 2026-11-25 and the marked agent decision). One
    canonical identity per key, never a pairwise wildcard: union-find is transitive, so a key
    with no server unioned pairwise with servers a and b would merge a and b again (CR-01).

    * login: ``venue_account_id`` stripped; a blank or non-string login has no login identity.
    * server: ``venue_server`` when it is a non-empty ``str``, else none. The stored bytes are
      read as they are; nothing is trimmed or case-folded here, because every writer already
      stores the normalised form and ``api_keys_venue_server_valid`` refuses a blank.
    * for each ``(exchange_key, login)``, S is the set of distinct servers among ``keys``.
    * canonical server: the key's own server if set; else ``""`` when S is empty; else the
      single member when S has one member; else NONE, and the key is AMBIGUOUS (identity
      ``None``, listed in the second return value).

    Twins: ``accountIdentityTokens`` (src/lib/departed-history.ts) and the SQL
    ``commit_scenario_batch``; ``tests/fixtures/venue_server_identity.json`` pins all three."""
    servers: dict[tuple[str, str], set[str]] = defaultdict(set)
    parsed: dict[str, tuple[str, str, str | None] | None] = {}
    for row in keys:
        key_id = str(row["id"])
        venue_id = row.get("venue_account_id")
        if not isinstance(venue_id, str) or not venue_id.strip():
            parsed[key_id] = None
            continue
        exchange = row.get("exchange")
        exchange_key = exchange.strip().lower() if isinstance(exchange, str) else ""
        server = row.get("venue_server")
        own = server if isinstance(server, str) and server != "" else None
        parsed[key_id] = (exchange_key, venue_id.strip(), own)
        if own is not None:
            servers[(exchange_key, venue_id.strip())].add(own)

    identities: dict[str, tuple[str, str, str] | None] = {}
    ambiguous: set[str] = set()
    for key_id, item in parsed.items():
        if item is None:
            identities[key_id] = None
            continue
        exchange_key, login, own = item
        if own is not None:
            identities[key_id] = (exchange_key, login, own)
            continue
        seen = servers.get((exchange_key, login), set())
        if not seen:
            identities[key_id] = (exchange_key, login, "")
        elif len(seen) == 1:
            identities[key_id] = (exchange_key, login, next(iter(seen)))
        else:
            identities[key_id] = None
            ambiguous.add(key_id)
    return identities, frozenset(ambiguous)


def ambiguous_server_key_ids(
    keys: Sequence[Mapping[str, Any]],
) -> frozenset[str]:
    """The ids of keys whose account cannot be placed: a non-blank login, no server, and two
    or more distinct set servers on their ``(exchange, login)`` among ``keys``.

    225 CONN-03, CONTEXT Q6 agent decision. Such a key may read any of the servers, so it
    joins none of them (``account_identity_tokens`` gives it no token unless a marker links
    it) and the allocator derive REFUSES the book with
    ``DeriveRefusal.ACCOUNT_SERVER_AMBIGUOUS``, live or disconnected. Pure. The TS
    ``keyAccountOf`` and the SQL ``key_account`` give such a key its own account."""
    return _login_identities(keys)[1]


def account_identity_tokens(
    keys: Sequence[Mapping[str, Any]],
) -> dict[str, str | None]:
    """Which keys read the same exchange account, as one token per account.

    Two keys read one account when they carry the same login identity
    ``(exchange, venue_account_id, canonical server)`` (``_login_identities``; CONTEXT Q6:
    one login on two different set servers is TWO accounts, a key with no server joins its
    login only while that login carries at most one distinct set server), or when one is
    MARKED against the other (``account_share_kind`` duplicate / composite_member naming it
    in ``account_shared_with_api_key_id``). The marker is the stamper's own evidence
    (D-01, D-04): the marked key hit the holder's unique account index, which is exactly why
    its own ``venue_account_id`` stays NULL. Reading the NULL alone would call it an unknown
    account and let an owner's 'include' count one account twice. A key with neither a login
    identity nor a marker link is unknown (``None``); that includes an AMBIGUOUS key
    (``ambiguous_server_key_ids``), which takes part in no login union. The marker kinds
    are ``SHARED_ACCOUNT_KINDS``, the set ``account_groups`` reads (IN-03), never a copy.
    The token is ``account:<smallest id>`` of the group, so it does not depend on row order.
    Pure.

    Moved here from ``services/job_worker.py`` (170.4 review CR-01) so the match
    scorer groups keys by the SAME identity as the departed-history rule, the
    dashboard (``accountIdentityTokens``, src/lib/departed-history.ts) and the
    commit RPC's ``contributing`` CTE (``commit_scenario_batch``).
    ``job_worker.account_identity_tokens`` delegates here; there is one implementation."""
    ids = [str(row["id"]) for row in keys]
    parent = {key_id: key_id for key_id in ids}

    def _find(key_id: str) -> str:
        while parent[key_id] != key_id:
            parent[key_id] = parent[parent[key_id]]
            key_id = parent[key_id]
        return key_id

    def _union(left: str, right: str) -> None:
        root_left, root_right = _find(left), _find(right)
        if root_left != root_right:
            parent[max(root_left, root_right)] = min(root_left, root_right)

    known: set[str] = set()
    by_identity: dict[tuple[str, str, str], str] = {}
    identities, _ambiguous = _login_identities(keys)
    for row in keys:
        key_id = str(row["id"])
        identity = identities[key_id]
        if identity is not None:
            known.add(key_id)
            if identity in by_identity:
                _union(by_identity[identity], key_id)
            else:
                by_identity[identity] = key_id
    for row in keys:
        key_id = str(row["id"])
        holder = row.get("account_shared_with_api_key_id")
        if (
            row.get("account_share_kind") in SHARED_ACCOUNT_KINDS
            and holder is not None
            and str(holder) != key_id
            and str(holder) in parent
        ):
            known.update((key_id, str(holder)))
            _union(key_id, str(holder))
    return {
        key_id: (f"account:{_find(key_id)}" if key_id in known else None)
        for key_id in ids
    }


def identity_pending_venues(
    key_rows: Sequence[Mapping[str, Any]],
    stamping_venues: frozenset[str],
) -> int:
    """How many stamping venues hold two or more unknown working keys.

    167.1.2.1.1 SC-6 (D-03). A candidate is an ELIGIBLE (``eligible_key_predicate``),
    WORKING (``working_holder_predicate``) key on a venue in ``stamping_venues`` whose
    account is still unknown (``account_identity_tokens(key_rows)[id] is None``: no
    venue account id and no marker link either way). Two such keys on one venue may read
    ONE exchange account, which the book would then count twice, so the number of venues
    with two or more candidates is the count the blocking
    ``DegradeReason.ACCOUNT_IDENTITY_PENDING`` is raised on. A failing key is no
    candidate (the stamper only runs after a successful poll, and the reader names it
    ``key_not_syncing``), an MT5 key is no candidate (MT5 is not in the set), and a
    marked key or its holder is known.

    ``stamping_venues`` is an argument, not an import of
    ``services.account_identity.VENUES_WITH_ACCOUNT_ID``, so this pure module stays free
    of the exchange adapters (ccxt, httpx); callers pass that set. Called by BOTH
    allocator writers (the derive here, and the daily refresh's hold, plan 03), so they
    cannot disagree. It reads the grouping helpers and changes none of them. Returns a
    count only, never a key id or a venue."""
    tokens = account_identity_tokens(key_rows)
    candidates: dict[str, int] = defaultdict(int)
    for row in key_rows:
        exchange = row.get("exchange")
        venue = exchange.strip().lower() if isinstance(exchange, str) else ""
        if (
            venue in stamping_venues
            and eligible_key_predicate(row)
            and working_holder_predicate(row)
            and tokens.get(str(row["id"])) is None
        ):
            candidates[venue] += 1
    return sum(1 for count in candidates.values() if count >= 2)


class HoldingsUpdatedAtError(ValueError):
    """A holdings row's ``updated_at`` is missing, null or not an ISO instant.

    ``allocator_holdings.updated_at`` is NOT NULL DEFAULT now() with a BEFORE
    UPDATE trigger (supabase/schema/baseline.sql), so its absence is a contract
    violation, never a tie. Twin of ``HoldingsUpdatedAtError`` in
    src/lib/holdings-account-day.ts (same name, same cases)."""


# date, ``T``, time, optional fraction (any number of digits), ``Z`` or +-HH:MM.
# ASCII digits only and ``fullmatch``: ``\d`` alone would accept other scripts'
# digits and ``$`` would accept a trailing newline, neither of which the TS twin does.
_ISO_INSTANT = re.compile(
    r"([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})"
    r"(?:\.([0-9]+))?(Z|[+-][0-9]{2}:[0-9]{2})"
)
_EPOCH_ORDINAL = date(1970, 1, 1).toordinal()


def written_at_micros(ts: Any) -> int:
    """An ISO-8601 instant as integer microseconds since the epoch.

    Fraction digits are padded or cut to six; ``Z`` and any ``+-HH:MM`` offset
    are applied. Anything else (a non-string, a missing offset, a space instead
    of ``T``, an impossible calendar date or clock time) raises
    ``HoldingsUpdatedAtError``. Integer arithmetic only: no float, no
    ``datetime.fromisoformat`` (which is more lenient than the TS twin).

    Twin of ``writtenAtMicros`` in src/lib/holdings-account-day.ts; both are
    replayed against tests/fixtures/one_key_per_account_day_cases.json."""
    if not isinstance(ts, str):
        raise HoldingsUpdatedAtError(
            "holdings updated_at must be an ISO timestamp string, got "
            f"{'null' if ts is None else type(ts).__name__}"
        )
    match = _ISO_INSTANT.fullmatch(ts)
    if match is None:
        raise HoldingsUpdatedAtError(f"holdings updated_at is not an ISO instant: {ts!r}")
    year, month, day, hour, minute, second = (int(g) for g in match.groups()[:6])
    fraction = int((match.group(7) or "").ljust(6, "0")[:6])
    if match.group(8) == "Z":
        offset_minutes = 0
    else:
        off_hour, off_minute = int(match.group(8)[1:3]), int(match.group(8)[4:6])
        if off_hour > 23 or off_minute > 59:
            raise HoldingsUpdatedAtError(f"holdings updated_at has an impossible offset: {ts!r}")
        offset_minutes = (-1 if match.group(8)[0] == "-" else 1) * (off_hour * 60 + off_minute)
    if hour > 23 or minute > 59 or second > 59:
        raise HoldingsUpdatedAtError(f"holdings updated_at is not a real clock time: {ts!r}")
    try:
        ordinal = date(year, month, day).toordinal()
    except ValueError as exc:
        raise HoldingsUpdatedAtError(
            f"holdings updated_at is not a real calendar instant: {ts!r}"
        ) from exc
    seconds = (ordinal - _EPOCH_ORDINAL) * 86400 + hour * 3600 + minute * 60 + second
    return (seconds - offset_minutes * 60) * 1_000_000 + fraction


_Row = TypeVar("_Row", bound=Mapping[str, Any])


def one_key_per_account_day(rows: Sequence[_Row]) -> list[_Row]:
    """Phase 170.4 plan 11 (D-10, D-08): one account, counted once per type, on its day.

    ``rows`` are ONE account's holdings rows on its newest ``asof`` (an
    ``account_groups`` group's rows at its latest day). Once ``allocator_holdings``
    keeps a row per key (plan 09), several keys of that account can each hold
    rows on the day, and summing them all counts the account several times. The
    winner is picked per ``holding_type`` (review WR-01): among the keys holding
    rows of a type, it is the key whose rows OF THAT TYPE carry the latest
    ``updated_at`` INSTANT (the maximum over those rows; ``written_at_micros``),
    ties broken by the smallest LOWERCASE ``api_key_id``. The winner's rows of
    the type are returned in input order; every other key's rows of that type do
    not count. Picking per type, not per account, keeps a later spot-only poll
    from erasing the derivative rows another key of the account wrote that day,
    and each type still comes from exactly one key, so nothing is counted twice.

    Under today's index this changes what counts in one case: an earlier
    same-day poll's leftover row for a symbol the later poll no longer read, of
    the SAME type, stops counting. A later PARTIAL poll (spot only) by one key
    does not hide another key's derivative rows. The rule stays timestamp-only
    on purpose (no owner-writable audit evidence in the choice).

    A row without a parseable ``updated_at`` raises ``HoldingsUpdatedAtError``.
    DOLLAR TOTALS ONLY: the Scenario fingerprint keeps every contributing key's
    rows. Twin of ``oneKeyPerAccountDay`` in src/lib/holdings-account-day.ts."""
    instants: dict[tuple[str, str], int] = {}
    for row in rows:
        slot = (str(row.get("holding_type")), str(row["api_key_id"]))
        at = written_at_micros(row.get("updated_at"))
        if slot not in instants or at > instants[slot]:
            instants[slot] = at
    winner: dict[str, str] = {}
    for holding_type in {slot[0] for slot in instants}:
        winner[holding_type] = min(
            (key_id for type_, key_id in instants if type_ == holding_type),
            key=lambda k: (-instants[(holding_type, k)], k.lower()),
        )
    return [
        row
        for row in rows
        if winner[str(row.get("holding_type"))] == str(row["api_key_id"])
    ]


def _stitch_owned_window(firsts: Sequence[str], index: int) -> tuple[str | None, str | None]:
    """THE ownership rule of a stitched shared account, in one place.

    ``firsts`` is each member's first return day, in stitch order (oldest first, the
    counted member last). Member ``index`` owns the half-open day window
    ``[lower, upper)``: ``lower`` is its own first return day, except that the FIRST
    member also owns every earlier day (``None``, a key's pre-window flow), and
    ``upper`` is the next member's first return day (``None`` for the last member,
    which owns every day from its own first on). ``stitch_shared_account`` takes a
    day's series values and flows only from the member that owns it, and
    ``stitch_flow_disagreement_days`` compares the owner against the later members
    over the same window, so the stitch and the check cannot drift (167.1.2.1.1 SC-3)."""
    lower = None if index == 0 else firsts[index]
    upper = None if index == len(firsts) - 1 else firsts[index + 1]
    return lower, upper


def _owns_day(window: tuple[str | None, str | None], day: str) -> bool:
    lower, upper = window
    return (lower is None or day >= lower) and (upper is None or day < upper)


def stitch_flow_disagreement_days(
    links: Sequence[tuple[pd.Series, Sequence[Any]]],
) -> int:
    """How many owned days of a stitched shared account its members disagree on.

    167.1.2.1.1 SC-3 (D-03). ``links`` has the shape ``stitch_shared_account`` takes
    (oldest first, the counted member last). For every day an earlier member OWNS
    (``_stitch_owned_window``), the owner's per-day flow total is compared with that of
    every LATER member that LISTS the day; a total that differs beyond
    ``math.isclose(rel_tol=1e-9, abs_tol=0.01)`` counts the day once. A later member
    that lists nothing on the day is silence, not disagreement (a newer crawl that does
    not reach back lists none of the older key's flows, which is the normal case), and a
    day the LAST member owns has nobody to disagree with. Tolerance is RESEARCH
    assumption A1: one cent absolute, so a venue's own rounding passes and a second
    transfer does not. Returns a count only, never a day or an amount. Pure."""
    if len(links) < 2:
        return 0
    firsts: list[str] = []
    for series, _flows in links:
        if len(series) == 0:
            return 0
        firsts.append(min(str(d) for d in series.index))
    totals: list[dict[str, float]] = []
    for _series, flows in links:
        by_day: dict[str, float] = defaultdict(float)
        for flow in flows or ():
            by_day[str(flow[0])] += float(flow[1])
        totals.append(by_day)
    disagreeing: set[str] = set()
    for index in range(len(links) - 1):
        window = _stitch_owned_window(firsts, index)
        for later in totals[index + 1 :]:
            for day, listed in later.items():
                if not _owns_day(window, day):
                    continue
                if not math.isclose(
                    totals[index].get(day, 0.0), listed, rel_tol=1e-9, abs_tol=0.01
                ):
                    disagreeing.add(day)
    return len(disagreeing)


def stitch_shared_account(
    links: Sequence[tuple[pd.Series, Sequence[Any]]],
) -> tuple[pd.Series, list[Any]] | None:
    """One exchange account read by several keys, as ONE return series.

    Phase 167.1.2 C2 round 2 (SFH-R2-03). ``links`` is the account's members,
    each as ``(returns, flows)``, ordered by first return day with the COUNTED
    member last. D-09 case (2) ordering: each earlier member owns the days from
    its own first return day up to, not including, the next member's first
    return day; the last member owns every day from its own first day on. A
    member's flows are taken for the days it owns (the first member keeps its
    flows dated before its first day, as any key's pre-window flow). One
    account is one series, so nothing is counted twice, and the flows of a day
    come from one key only: a newer key's crawl that reaches back over an older
    key's days lists the same transfers, and taking both would double them.

    Returns ``None`` when the join is not honest, and the caller then keeps the
    counted member alone under a BLOCKING reason:
      * a member has no returns;
      * an earlier member's series ends before the day before its successor's
        first day, so the days between hold nobody's returns (per-key dailies
        are dense calendar-daily, so a series that reaches that day covers the
        whole window it owns).
    Pure; the ISO-day index contract is asserted on every link."""
    if len(links) < 2:
        return None
    firsts: list[str] = []
    for index, (series, _flows) in enumerate(links):
        _assert_iso_day_index(series.index, f"stitch_shared_account[{index}]")
        if len(series) == 0:
            return None
        firsts.append(min(str(d) for d in series.index))
    days: list[str] = []
    values: list[float] = []
    flows_out: list[Any] = []
    for index, (series, flows) in enumerate(links):
        window = _stitch_owned_window(firsts, index)
        next_first = window[1]
        if next_first is not None:
            day_before = (date.fromisoformat(next_first) - timedelta(days=1)).isoformat()
            if max(str(d) for d in series.index) < day_before:
                return None
        for day, value in sorted(
            ((str(d), float(v)) for d, v in series.items()), key=lambda item: item[0]
        ):
            # A series has no day before its own first one, so the first member's
            # unbounded lower edge changes nothing here.
            if not _owns_day(window, day):
                continue
            days.append(day)
            values.append(value)
        for flow in flows or ():
            if not _owns_day(window, str(flow[0])):
                continue
            flows_out.append(flow)
    return pd.Series(values, index=days, dtype="float64"), flows_out


def blend_concurrent_returns(
    series_by_key: Mapping[str, pd.Series],
    weights_by_key: Mapping[str, float],
) -> BlendResult:
    """Capital-weighted blend of CONCURRENT per-key daily-return series (D1/D2/D3).

    Contract (mirrors ``liveBaselineMetricsFromPerKeyDailies``):
      * D3 gate FIRST — no keys, or any key with an EMPTY series → honest-empty
        (``blended=None`` + ``honest_empty`` flag + machine ``reason``).
      * Sole eligible non-empty key → passes through as its own series, weight 1.0.
      * Otherwise blend over the UNION of days, 0-filling a key's missing interior
        day in the numerator only, dividing by the CONSTANT total weight mass.
      * Weights are STATIC current-equity shares; negative equity clamps to 0
        (queries.ts L2209). All-zero (or all-clamped-negative) mass is HONEST-EMPTY
        (``blended=None`` + ``REASON_ZERO_WEIGHT_MASS``) — no capital basis to blend
        on, never a fabricated equal-weight curve (LOW-8).
      * A non-coextensive key's EXCLUSIVE lead/tail day is 0-filled at full weight
        (see the module docstring D1) and surfaced via the ``exclusive_fill_days``
        flag / ``DegradeReason.EXCLUSIVE_FILL`` (a BLOCKING signal — ``is_trustworthy``
        is False) — never silently absorbed.

    Raises:
      NavReconstructionError — a PRESENT-but-non-finite return VALUE (NaN/inf, a csv
      gap) in ANY key series (MEDIUM-2). This runs BEFORE the sole-key passthrough, so
      a sole-key NaN series is refused too, never copied through.

    NEVER calls ``assert_windows_disjoint`` (Landmine L1) — overlapping siblings
    blend, they do not stitch."""
    keys = list(series_by_key.keys())
    if not keys:
        return BlendResult(
            None,
            {"honest_empty": True, "reason": REASON_NO_KEYS},
            frozenset({DegradeReason.NO_KEYS}),
        )

    # D3 all-or-nothing: any eligible key with an empty series collapses the whole
    # blend to the honest-empty baseline (never a single-key / half-basis curve).
    if any(len(series_by_key[k]) == 0 for k in keys):
        return BlendResult(
            None,
            {"honest_empty": True, "reason": REASON_MISSING_SERIES},
            frozenset({DegradeReason.MISSING_SERIES}),
        )

    # MEDIUM-2: a PRESENT-but-non-finite return value (csv gap → NaN) would
    # propagate into an all-NaN blended (or sole-key) curve with no signal. Refuse
    # non-finite return VALUES at ingestion — before the sole-key passthrough too.
    nonfinite_keys = sum(1 for k in keys if _nonfinite_count(series_by_key[k]))
    if nonfinite_keys:
        raise NavReconstructionError(
            f"blend: non-finite return value(s) in {nonfinite_keys} key series — "
            "refusing to propagate NaN/inf into the blended curve"
        )

    # F3 (Fable): refuse a non-finite WEIGHT (a NaN/inf ``value_usd`` from holdings).
    # ``max(0.0, nan) == 0.0`` would SILENTLY drop the key (blended == pure other,
    # is_trustworthy=True); ``inf/inf == nan`` would poison ``norm`` and emit an all-NaN
    # curve with is_trustworthy=True — the module would emit the poison it refuses on
    # return input. Runs BEFORE the sole-key passthrough so a sole key is covered too.
    bad_weights = sum(
        1 for k in keys if not math.isfinite(float(weights_by_key.get(k, 0.0)))
    )
    if bad_weights:
        raise NavReconstructionError(
            f"blend: non-finite weight(s) for {bad_weights} key(s) — refusing a "
            "NaN/inf value_usd (would silently drop a key or poison the blended curve)"
        )

    # Sole eligible key: pass its series through untouched at weight 1.0.
    if len(keys) == 1:
        sole = keys[0]
        # F6 (Fable): a sole key with zero/non-positive weight is HONEST-EMPTY, matching
        # the multi-key LOW-8 zero-mass path — otherwise ONE zero-capital key yields a
        # full trustworthy curve while TWO yield honest-empty (an inconsistency).
        if max(0.0, float(weights_by_key.get(sole, 0.0))) <= 0.0:
            return BlendResult(
                None,
                {"honest_empty": True, "reason": REASON_ZERO_WEIGHT_MASS},
                frozenset({DegradeReason.ZERO_WEIGHT_MASS}),
            )
        return BlendResult(
            series_by_key[sole].copy(),
            {"sole_key": True, "weight": 1.0},
        )

    # D1: static current-equity-share weights; clamp negative equity to 0 so a
    # deeply-losing key cannot inject a negative weight (queries.ts L2209).
    raw = {k: max(0.0, float(weights_by_key.get(k, 0.0))) for k in keys}
    total = sum(raw.values())
    if total <= 0.0:
        # LOW-8: all-zero (or all-clamped-negative) weight mass has NO capital basis
        # — the old equal-weight fallback FABRICATED a fully-populated curve with no
        # economic weight behind it. Honest-empty instead (like the D3 path), never
        # a soft flag on an invented curve.
        return BlendResult(
            None,
            {"honest_empty": True, "reason": REASON_ZERO_WEIGHT_MASS},
            frozenset({DegradeReason.ZERO_WEIGHT_MASS}),
        )
    norm = {k: raw[k] / total for k in keys}

    # Union axis (0-fill missing interior days in the numerator; constant divisor).
    # HIGH-1 (interim, Fable): ``.get(day, 0.0)`` 0-fills a key's row on a union day
    # OUTSIDE that key's own coverage (an exclusive lead/tail of a non-coextensive
    # key), blended at FULL weight — a fabricated flat 0% day that silently
    # dilutes/halves the blend. The docstring only defends this for INTERIOR
    # partial-missing days. The STRUCTURAL fix (feed the blend one Segment at a time,
    # via ``segment_coverage``, so interior-gap vs exclusive-tail is distinguishable)
    # is Phase-115.1 wiring work — NOT built here. INTERIM: emit an
    # ``exclusive_fill_days`` count so the fabrication is no longer invisible; 115.1
    # refuses when nonzero.
    union_days = sorted({d for k in keys for d in series_by_key[k].index})
    values: list[float] = []
    for day in union_days:
        r = 0.0
        for k in keys:
            r += norm[k] * float(series_by_key[k].get(day, 0.0))
        values.append(r)
    # F4 (Fable, 115.1 CARRY-IN — DO NOT "fix" here): this counts ANY union day where
    # a key lacks a row, so it OVER-COUNTS pure INTERIOR partial-missing days (which
    # the constant-divisor 0-fill is documented safe for) as well as the exclusive
    # lead/tail days it means to flag. Distinguishing interior-gap from exclusive-tail
    # REQUIRES the segment-wise blend wiring deferred to 115.1 (HIGH-1) — it cannot be
    # done here without segment_coverage. CONSEQUENCE: EXCLUSIVE_FILL is BLOCKING, so a
    # realistic non-coextensive multi-key allocator would read is_trustworthy=False on a
    # merely-interior gap — the never-green-gate (LOW-7) class rebuilt on the blend
    # surface. This is DORMANT today (the blend's is_trustworthy is not display-wired).
    # 115.1 MUST make this exclusive-ONLY (compute exclusive lead/tail via
    # segment_coverage) BEFORE gating any display/refusal on it, else it over-refuses
    # CORRECT curves.
    exclusive_fill_days = sum(
        1 for day in union_days if any(day not in series_by_key[k].index for k in keys)
    )
    blended = pd.Series(values, index=union_days, name="allocator_blend")
    reasons = (
        frozenset({DegradeReason.EXCLUSIVE_FILL}) if exclusive_fill_days else frozenset()
    )
    return BlendResult(
        blended,
        {
            "sole_key": False,
            "zero_weight_keys": sorted(k for k in keys if raw[k] == 0.0),
            "exclusive_fill_days": exclusive_fill_days,
            "n_keys": len(keys),
        },
        reasons,
    )


# ── STITCH-06: coverage segmentation (concurrent blocks vs sequential seams) ──


@dataclass(frozen=True)
class Segment:
    """A maximal run of calendar-consecutive days covered by the SAME set of keys.

    ``concurrent`` is True when more than one key covers the run (the blend
    applies); a single-key run is a genuine sequential leg. ``keys`` is the sorted
    covering-key tuple; ``days`` is the ordered ISO day list actually covered."""

    start_day: str
    end_day: str
    keys: tuple[str, ...]
    concurrent: bool
    days: tuple[str, ...]

    @property
    def n_days(self) -> int:
        return len(self.days)


@dataclass(frozen=True)
class Seam:
    """The STITCH-06 handoff contract consumed by wave 3: a genuine sequential
    rotation where one covering-key set fully hands off to a DISJOINT next set with
    ZERO shared coverage day. ``gap_days`` is the count of absent calendar days
    strictly between the two boundaries (0 for an adjacent half-open handoff; > 0
    for a real gap, whose days are NEVER zero-filled — no-invented-data).

    C2: the covering-key TUPLES ``prev_keys`` / ``next_keys`` are the REQUIRED source
    of truth (no ``()`` default — an empty covering set would be a silent zero-
    rotation hole that reintroduces the double-count). The lossy ``+``-joined scalar
    labels ``prev_key`` / ``next_key`` are DERIVED via ``_key_label`` (``@property``),
    never stored — so the string can never desync from the tuple (the WR-04 class)."""

    prev_last_day: str
    next_first_day: str
    gap_days: int
    prev_keys: tuple[str, ...]
    next_keys: tuple[str, ...]

    @property
    def prev_key(self) -> str:
        """The lossy ``+``-joined label for the previous covering set (derived)."""
        return _key_label(self.prev_keys)

    @property
    def next_key(self) -> str:
        """The lossy ``+``-joined label for the next covering set (derived)."""
        return _key_label(self.next_keys)


@dataclass(frozen=True)
class CoverageSegmentation:
    segments: list[Segment]
    seams: list[Seam]


def _key_window(seq: int, series: pd.Series) -> MemberWindow:
    """A per-key half-open ``MemberWindow`` derived from the series' actual first /
    last covered day (``window_end`` exclusive = last day + 1), so the shared
    ``windows_overlap`` predicate can be reused verbatim on live per-key coverage."""
    days = sorted(str(d) for d in series.index)
    start = days[0]
    end = (pd.Timestamp(days[-1]) + pd.Timedelta(days=1)).date().isoformat()
    return MemberWindow(seq, start, end)


def _key_label(keys: tuple[str, ...]) -> str:
    """The seam's ``prev_key`` / ``next_key`` scalar: the sole key for a single-key
    rotation, else the '+'-joined covering set for a (rare) block-to-block handoff."""
    return keys[0] if len(keys) == 1 else "+".join(keys)


def segment_coverage(
    series_by_key: Mapping[str, pd.Series],
) -> CoverageSegmentation:
    """Segment per-key coverage into concurrent blocks vs single-key legs, and emit
    the ordered Seam list for genuine sequential rotations.

    A day belongs to whichever keys have a row for it. Consecutive calendar days
    with an IDENTICAL covering-key set form one segment; a change in the covering
    set OR a calendar gap starts a new segment. A seam is emitted between two
    temporally-adjacent segments IFF their covering-key sets are DISJOINT (a real
    rotation — no shared coverage day); overlap transitions (single→concurrent→
    single) share a key and therefore carry NO seam. Reuses
    ``stitch_composite.windows_overlap`` for the rotation non-overlap check rather
    than hand-rolling interval math. No equity math here — this is the pure
    WHERE-do-synthetic-flows-apply contract for wave 3."""
    # C-idx: enforce the ISO-day-string index contract at the boundary (a
    # DatetimeIndex would misalign the ``str(d)`` day keys below).
    for k, s in series_by_key.items():
        _assert_iso_day_index(s.index, f"segment_coverage[{k}]")
    covered: dict[str, set[str]] = {
        k: {str(d) for d in s.index} for k, s in series_by_key.items()
    }
    union_days = sorted({d for days in covered.values() for d in days})

    windows: dict[str, MemberWindow] = {
        k: _key_window(i, series_by_key[k])
        for i, k in enumerate(series_by_key)
        if len(series_by_key[k]) > 0
    }

    segments: list[Segment] = []
    cur_keys: frozenset[str] | None = None
    cur_days: list[str] = []
    prev_day: str | None = None
    for day in union_days:
        keys_today = frozenset(k for k in covered if day in covered[k])
        is_gap = (
            prev_day is not None
            and (pd.Timestamp(day) - pd.Timestamp(prev_day)).days > 1
        )
        if cur_keys is None:
            cur_keys, cur_days = keys_today, [day]
        elif keys_today != cur_keys or is_gap:
            segments.append(_finish_segment(cur_keys, cur_days))
            cur_keys, cur_days = keys_today, [day]
        else:
            cur_days.append(day)
        prev_day = day
    if cur_keys is not None:
        segments.append(_finish_segment(cur_keys, cur_days))

    seams: list[Seam] = []
    for a, b in zip(segments, segments[1:]):
        a_keys, b_keys = set(a.keys), set(b.keys)
        if not a_keys.isdisjoint(b_keys):
            continue  # shared coverage → blended transition, not a rotation seam
        # Belt-and-suspenders: a genuine rotation's key windows must NOT overlap
        # (reuse the ONE shared half-open predicate, never inline interval math).
        if any(
            windows_overlap(windows[p], windows[n]) for p in a.keys for n in b.keys
        ):
            continue
        gap_days = (pd.Timestamp(b.start_day) - pd.Timestamp(a.end_day)).days - 1
        seams.append(
            Seam(
                prev_last_day=a.end_day,
                next_first_day=b.start_day,
                gap_days=gap_days,
                prev_keys=a.keys,
                next_keys=b.keys,
            )
        )

    return CoverageSegmentation(segments=segments, seams=seams)


def _finish_segment(keys: frozenset[str], days: list[str]) -> Segment:
    sorted_keys = tuple(sorted(keys))
    return Segment(
        start_day=days[0],
        end_day=days[-1],
        keys=sorted_keys,
        concurrent=len(sorted_keys) > 1,
        days=tuple(days),
    )


# ── STITCH-03/04: the $-equity backward-replay layer ─────────────────────────
#
# The perf-curve (cumprod of returns, cashflow-NEUTRAL) and the $-equity curve
# ($, which STEPS on external cashflows) are DIFFERENT outputs. The dailies path
# persists NO NAV column (csv_daily_returns is returns-only), so the $-curve is
# reconstructed BACKWARD from the terminal venue anchor through the return path —
# the SAME dated-flow convention as ``nav_twr.reconstruct_nav`` but replayed on
# RETURNS (not the un-persisted daily P&L):
#
#     backward:  equity_{t-1} = (equity_t - F_t) / (1 + r_t)
#     forward :  equity_t     = equity_{t-1} * (1 + r_t) + F_t
#
# ``F_t`` is the signed external flow on day ``t`` (deposit +, withdrawal −),
# dated on its UTC day; a flow on a no-return day unions in as a valid zero-return
# equity day (the ``nav_twr`` HIGH-1 precedent), never an orphan. No anchor ->
# NO $-series (honest degradation, flagged) — never a fabricated base.

# Self-check + guard tolerances. The backward roll is the exact inverse of the
# forward replay, so agreement is machine-eps; the band is a relative floor.
_SELF_CHECK_ABS = 1e-6
_SELF_CHECK_REL = 1e-9

# 167.1.2.2 D-13 / D-14 (founder 2026-10-08): the zero-start band. On a venue whose
# history reaches the account's start, an opening run of pre-window flows is the
# normal funding shape iff the capital the replay implies existed BEFORE the first
# flow is within this fraction of the level on the window's first return day. The
# founder chose 0.01% (tighter than the 1% recommended); do not loosen it to make a
# key pass, the verdict on a key that lands outside is the point of the check.
_INCEPTION_ZERO_START_BAND = 1e-4

# 167.1.2.2.1 SC-3 / D-01 (founder 2026-10-09): a day whose reconstructed level is
# below this fraction of the PRIOR peak is "emptied" — zero capital, no return weight,
# neither refused nor degraded. The fraction is relative so it behaves the same for any
# account size. It is the founder's number: do not loosen it to make a key pass without
# a founder decision (changing it changes which days carry returns, so every affected
# book would have to be recomputed).
EMPTIED_FRACTION = 0.01

# 167.1.2.2.1 CR-02 / SFH-01 (review round 1): the emptied band is two-sided. A level is
# "emptied" only when it is within this fraction of the PRIOR peak BELOW zero, up to
# ``EMPTIED_FRACTION`` above it. A level further below zero is not a drained account, it
# is the backward roll saying that a flow it was given never happened (a duplicated or
# mis-dated deposit pushes every earlier level down by its amount), so it keeps the
# refusal it always had (``non-positive reconstructed equity``) instead of being zeroed
# and read as a trustworthy book. 1e-4 is the zero-start band's number
# (``_INCEPTION_ZERO_START_BAND``): it is kept as its own constant so that tightening the
# inception check never silently moves the emptied rule. Measured on PROD's stored inputs
# (2026-10-10): the 755 emptied levels sit 3.8e-6..8.1e-6 of the peak, ALL positive, so
# this band is about 12x wider than the largest magnitude seen and changes nothing there.
EMPTIED_NEGATIVE_FRACTION = 1e-4

# 167.1.2.2.1 D-08 / D-09 (founder 2026-10-10, amends D-07, after PR-2 review WR-03 and round 2
# R2-WR-02): an absolute floor on the emptied rule. The prior peak never decays, so with the
# percent band alone a real small balance after a large old peak (3k after a 1M peak) would
# compose as zero capital indefinitely. D-09: a level is emptied only when it is below the
# SMALLER of ``EMPTIED_FRACTION`` of the prior peak and this amount, on replayed levels and on
# the last-day live anchor alike, so a balance of this amount or more is live capital whether
# or not a deposit follows (D-08 tested the post-deposit level, so a cents credit flipped the
# class of the same balance). The floor is far above PROD's measured emptied levels (all under
# 100 USD; D-07 reading: 755 emptied days in 2 stretches), so that reading holds.
EMPTIED_RESTART_FLOOR_USD = 100.0

# Venues whose history reaches the account's start, by the code's own statements:
#   * deribit: ``NativeLedger(full_history=True)`` (deribit_ingest) — the txn-log
#     reaches inception, and native_nav's §5 inception gate enforces it.
#   * mt5: ``combine_mt5_deal_ledger`` — ``history_deals_get`` is a FULL-HISTORY
#     fetch (epoch 0 -> now, mt5_read.read_mt5_deal_ledger), stamped
#     ``ledger_complete``. It has NO §5 inception gate of its own, so the zero-start
#     check below is the only inception evidence an MT5 key gets.
# Every other venue keeps the positional OUT_OF_WINDOW_FLOW rule: sfox is a
# sampled NAV, and the ccxt venues carry retention caps (OKX ~90d, Bybit ~365d).
# 254 founder ruling 2026-11-26 ("Exempt it, book for v1.23"): since Phase 254 a deposit dated
# exactly the day before a key's first return day is its opening deposit on every venue
# (``replay_key_equity``, count flag ``opening_deposit_exempted``). This set is NOT widened for
# that, because it also decides which keys get the D-13 zero-start check.
FULL_HISTORY_VENUES: frozenset[str] = frozenset({"deribit", "mt5"})

# 234 NOCAP-01: the venues whose stored realized terminal IS the live balance read, so the no-capital
# exit's A2 check (terminal at or below the dust floor) is circular there: a funded account whose
# balance reads zero for one tick stores a terminal of 0.0 and passes on its own echo. On these
# venues the exit also needs the key's OWN stored deal ledger to agree the account is empty.
# Deribit is out because its terminal is reconciled to inception at write time (native_nav's
# inception gate); the ccxt venues cannot form a candidate and sfox stores no terminal.
LEDGER_PROOF_VENUES: frozenset[str] = frozenset({"mt5"})


@dataclass(frozen=True)
class KeyEquity:
    """One key's reconstructed $-equity series, or an honest degradation.

    ``equity`` is the per-day $-level Series (ISO-day index), or ``None`` when the
    key has no terminal anchor. ``reason`` is a machine token on the ``None`` path
    (no USD magnitude — T-115-05). ``flags`` carries JSON-serializable bools/counts
    (e.g. ``out_of_window_flows``) — no USD magnitudes. ``degrade_reasons`` is the
    CLOSED ``DegradeReason`` set (C3); ``is_trustworthy`` is False iff any is
    BLOCKING (e.g. an out-of-window flow)."""

    equity: pd.Series | None
    reason: str | None = None
    flags: dict[str, Any] = field(default_factory=dict)
    degrade_reasons: frozenset[DegradeReason] = field(default_factory=frozenset)

    @property
    def is_trustworthy(self) -> bool:
        return _is_trustworthy(self.degrade_reasons)


@dataclass(frozen=True)
class AllocatorEquity:
    """The allocator-level $-equity curve summed across anchored keys.

    ``equity`` is the summed $-level Series over the common anchored window, or
    ``None`` when no key is anchored. ``flags`` carries JSON-serializable
    bools/counts only — no USD magnitudes (T-115-05). ``degrade_reasons`` is the
    CLOSED ``DegradeReason`` set (C3); ``is_trustworthy`` is False iff any is BLOCKING
    (a dropped key or an unclassified rotation — the number is suspect). A BENIGN
    window-truncation / stale-mark carry does NOT block, so the live gate stays
    meaningful for a normal multi-key allocator (the LOW-7 fix).

    ``last_day_levels`` is the per-unit level on the union's last day, for the units that
    contribute on that day only (a rotated-out unit whose own last day precedes it has no entry),
    so a consumer can split the last point by unit without re-deriving the rotation rule."""

    equity: pd.Series | None
    flags: dict[str, Any] = field(default_factory=dict)
    degrade_reasons: frozenset[DegradeReason] = field(default_factory=frozenset)
    last_day_levels: dict[str, float] = field(default_factory=dict)

    @property
    def is_trustworthy(self) -> bool:
        return _is_trustworthy(self.degrade_reasons)


def perf_curve(returns: pd.Series | None) -> pd.Series | None:
    """The cashflow-NEUTRAL cumulative-return path, normalized to 1.0 on day 0.

    ``perf_t = Π_{s=1..t}(1 + r_s)`` (day-0 return is absorbed into the level, so
    ``perf_0 == 1.0``). This is deliberately the SAME normalization the $-curve's
    ``equity_t / equity_0`` telescopes to under ZERO flows (STITCH-03 equivalence
    pin) — the two curves are then byte-identical, and any deposit/withdrawal is
    the ONLY thing that can separate them. Returns ``None`` on an empty series.

    DAY-0 CONVENTION (WR-02 — the Phase-114 BACKBONE-01 precedent, decisive here):
    normalizing to ``perf_0 == 1.0`` divides OUT the day-0 factor ``(1 + r_0)``, so
    this curve's total growth is ``Π_{s≥1}(1 + r_s)`` — the SAME day-0-exclusion the
    deleted forward-TWR scalar (now ``metrics.total_return_from_equity``, an
    endpoint ratio over ``(1+r).cumprod()``) preserves byte-for-byte. The canonical
    backbone ``metrics.compute_all_metrics(...).cumulative_return`` is
    ``Π_{ALL days}(1 + r) − 1`` (INCLUDING day 0, metrics.py:1254), so
    ``(1 + backbone_cumret) == (1 + r_0) × perf_curve_terminal`` EXACTLY. This
    divergence is INTENTIONAL and pinned (parity oracle
    ``test_oracle_2b_curve_excludes_day0_pins_backbone_relationship``): a headline
    cumulative RETURN must ALWAYS be sourced from the backbone scalar, NEVER read
    off this perf-curve or the normalized $-curve (both drop day-0 identically). No
    115.1 consumer may derive a headline return from the curve."""
    if returns is None or len(returns) == 0:
        return None
    # MEDIUM-2: a PRESENT-but-non-finite return (csv gap → NaN) would
    # ``cumprod`` into a silent NaN curve with no flag. Refuse it here.
    bad_days = _nonfinite_count(returns)
    if bad_days:
        raise NavReconstructionError(
            f"perf_curve: {bad_days} non-finite return value(s) — refusing to "
            "propagate NaN/inf into a displayed curve"
        )
    factors = (1.0 + returns).cumprod()
    first = float(factors.iloc[0])
    if first == 0.0:
        # MEDIUM-3: ``(1 + r_0) == 0`` is a day-0 TOTAL LOSS, NOT a no-data series —
        # the old code returned ``None`` for BOTH, conflating them. An INTERIOR
        # −100% day still normalizes (its cumprod steps to 0, divided by a nonzero
        # ``first``); only a day-0 wipeout breaks the divisor. Fail loud, distinct
        # from the empty-series ``None``.
        raise NavReconstructionError(
            "perf_curve: day-0 total loss (1 + r_0 == 0) — cannot normalize to "
            "perf_0 == 1.0; distinct from the empty-series no-data case"
        )
    return factors / first


def _flows_by_day(flows: Sequence[Any] | None) -> dict[str, float]:
    """Sum signed external-flow USD per UTC day (deposit +, withdrawal −). Indexed
    access (``flow[0]``/``flow[1]``) so a 4-field ``ExternalFlow`` and a bare
    ``(day, usd)`` tuple both read; two flows on one day collapse to one sum —
    mirrors ``nav_twr._flows_to_daily_usd`` without importing its pandas plumbing."""
    sums: dict[str, float] = defaultdict(float)
    for flow in flows or []:
        amount = float(flow[1])
        # G2 (Fable, same finiteness class as C1/F3/F5): a non-finite flow amount
        # poisons the backward roll — a −inf flow builds an infinite equity that passes
        # the positivity + forward self-check (``abs(inf−inf)=nan > tol`` is False,
        # is_trustworthy=True), and a nan first-day flow (IN-02) is silently absorbed.
        # Refuse it with a data-quality message (no USD leak).
        if not math.isfinite(amount):
            raise NavReconstructionError(
                "allocator equity replay: non-finite external flow amount — refusing "
                "a data-quality NaN/inf flow"
            )
        sums[str(flow[0])] += amount
    return dict(sums)


def _emptied_ceiling(peak: float) -> float:
    """The level below which a day is emptied (D-01, D-09): the smaller of
    ``EMPTIED_FRACTION`` of the prior peak and the absolute ``EMPTIED_RESTART_FLOOR_USD``."""
    return min(EMPTIED_FRACTION * peak, EMPTIED_RESTART_FLOOR_USD)


# 167.1.2.2.1 D-09 c: how closely the previous level times (1 + r) must reach this level for a
# stored loss to count as the explanation of an emptied stretch's first day, as a fraction of
# the previous level. A stored return is the writer's TWR for the day, so it reproduces the fall
# to float precision when it is the fall; 1e-6 absorbs the writer's amount rounding and nothing
# like a flow (the case it must refuse is a residual of the order of the fall itself).
_EMPTIED_LOSS_REL_TOL = 1e-6


def _loss_accounts_for_drop(prev_level: float, level: float, stored_return: float) -> bool:
    """True when a stored return ``r < 0`` is the loss that takes ``prev_level`` to a positive
    ``level``: ``prev_level * (1 + r)`` within ``_EMPTIED_LOSS_REL_TOL`` of ``level``. Any
    flow, P&L or mis-dated row that moved the level beyond that makes the stored return an
    unrelated number, so it does not explain the fall."""
    return (
        stored_return < 0.0
        and level > 0.0
        and abs(prev_level * (1.0 + stored_return) - level)
        <= _SELF_CHECK_ABS + _EMPTIED_LOSS_REL_TOL * abs(prev_level)
    )


def replay_key_equity(
    returns: pd.Series,
    flows: Sequence[Any] | None,
    anchor: float | None,
    *,
    history_reaches_inception: bool = False,
    dropped_day_pnl: Mapping[str, float] | None = None,
    realized_terminal: tuple[str, float] | None = None,
    writer_day_pnl: Mapping[str, float] | None = None,
    writer_flows: Sequence[Any] | None = None,
    tiny_base_days: Collection[str] | None = None,
) -> KeyEquity:
    """Reconstruct one key's $-equity series BACKWARD from ``anchor`` (STITCH-04).

    ``anchor`` is the terminal (last-day) $-equity from the venue. Rolling
    backward with ``equity_{t-1} = (equity_t - F_t)/(1 + r_t)`` and unioning every
    flow day into the return index FIRST (HIGH-1 mirror — a flow on a no-return
    day is a valid ``r_t == 0`` equity day, never dropped), the series is exact by
    construction. ``anchor=None`` -> NO series + ``REASON_NO_ANCHOR`` (never a
    fabricated base).

    IN-02 caveat: the HIGH-1 union guarantee holds for INTERIOR flow days. A flow
    dated on the EARLIEST union day ``days[0]`` is folded into the reconstructed
    base ``equity[0]`` — the backward loop subtracts ``F_t`` only for ``t ≥ 1`` —
    so a first-day flow does NOT separately move the base. It is self-consistent
    (the forward self-check absorbs it identically) and correct for level
    reconstruction, but has no distinguishable effect on ``equity[0]``.

    167.1.2.2 D-13 / D-14 — OPENING FLOWS. A return series starts the day AFTER the
    account's first ledger event (the funding day's return is undefined, the prior
    capital being zero), so on a venue whose history reaches the account's start
    (``history_reaches_inception``, see ``FULL_HISTORY_VENUES``) the first flows
    legitimately sit before the first return day. Position alone cannot tell that
    from a suspect flow, so such a run is judged by the invariant it implies: the
    capital before its first flow, ``equity - pnl - F`` on that day (the day has no
    return; ``pnl`` is its stored P&L, see D-15 below), must be within
    ``_INCEPTION_ZERO_START_BAND`` of the level on the first return day. Within the
    band the run is the normal opening shape and
    does not block; outside it the key blocks as ``INCEPTION_UNRECONCILED``. The run
    is the consecutive calendar days of flows that END the day before the first
    return day. Every other flow outside the return window — an earlier,
    non-adjacent one, or one after the last return day — stays
    ``OUT_OF_WINDOW_FLOW``, and so does every out-of-window flow on a venue without
    full history (the default), except the opening deposit (254, below).

    167.1.2.2 D-15 — DROPPED DAYS. The TWR writer leaves a day out of the stored
    returns when its prior capital cannot be a denominator (the funding day under
    ``negative_nav_guard``, a day whose flow dominates the prior NAV). Such a day has
    no return but it still has P&L, and that P&L is already inside the venue's NAV.
    ``dropped_day_pnl`` ({ISO day: P&L in USD}, stored by the derive) carries it. The
    replay then uses it on those days instead of reading them as flat (``r = 0``),
    which moved the day's P&L into every earlier level and, on the funding day, into
    the zero-start check below as "missing start capital". A day that also has a
    return row keeps the return and its stored P&L is ignored (counted in the
    ``dropped_day_pnl_ignored_days`` flag, and the key degrades as ``KEY_INPUTS_MISMATCH``,
    blocking): the two cannot both describe it, so the row and the returns come from
    different derive runs. Absent or empty (every row written before D-15) behaves
    exactly as before.

    167.1.2.2 round-1 review CR-01 — THE WRITER'S OWN BASIS. The venue writers do not
    roll their NAV from the live equity ``anchor``: MT5 rolls from ``anchor - upnl`` (the
    balance), Deribit from ``terminal_native - upnl_native`` per currency at the mark of
    the last ledger day. Everything stored (the returns, the dropped-day P&L) lives on
    that REALIZED basis. Rolling it back from the live anchor shifts every level by
    ``U / G(t -> T)`` (``U`` = the open uPnL plus, on Deribit, any coin mark move since
    the last ledger day), and makes the zero-start check measure ``U`` instead of the
    inception: a clean account reads trustworthy one day and untrustworthy the next,
    depending on whether a position is open when the derive runs.
    ``realized_terminal`` = ``(ISO day, USD)`` is that terminal level, stored by the
    derive. When it is given and its day is the last day of the series, the roll starts
    from it, so every historical level (and the inception residual) is the writer's own,
    independent of the anchor and of any open position. The anchor then enters ONLY on
    the last day: the curve's last point is the live equity, and ``U`` is a step on that
    one day, never spread back across history (the writer's own endpoint convention). A
    row without it (written before this) rolls from the anchor exactly as before. A
    terminal day that is not the series' last day means the row and the returns come
    from different derive runs: the roll falls back to the anchor and the key degrades
    as ``KEY_INPUTS_MISMATCH``.

    167.1.2.2.1 D-06 (founder 2026-10-10) — THE WRITER'S OWN FLOWS AND DAY P&L. The roll above
    rebuilds the writer's NAV from other numbers (event-time USD flows, stored returns, the
    dropped days), and on PROD that rebuild missed the writer's own prev0 by 1.3% of the first
    return day's level: the gap accumulates over the history. ``writer_day_pnl`` ({ISO day:
    ``NAV_t - NAV_{t-1} - F_t`` in USD}, the day set called W below) and ``writer_flows`` (the
    writer's composed flows, ``ExternalFlow`` rows) are the two series the writer's NAV obeys,
    stored by the derive. They are given together or not at all (``ValueError``). ``flows`` stays
    the event-time flows.

    When W is non-empty the days replayed are the union of the return days, the flow days, the
    dropped days AND W (no writer P&L day is stepped over), and the roll is the writer's own
    identity, ``equity_{t-1} = equity_t - F_t - P_t`` with no return factor, so every level is
    the writer's NAV and the opening-run ``implied_start`` (which subtracts the first opening
    day's writer P&L) is the writer's prev0. It applies ONLY when the row and the returns come
    from one derive: every return day is in W or carries a stored return of exactly ``0.0`` (a
    gap-fill row that carries the level), every writer flow day is in W, and ``realized_terminal``
    is given on ``max(W)``, the series' last day. Otherwise the roll above runs unchanged on the
    event-time ``flows`` (exactly the call without the two arguments), the flag
    ``writer_basis_mismatch`` is set and the key degrades as ``KEY_INPUTS_MISMATCH`` (blocking),
    the CR-01 precedent. In writer-basis mode the flag ``writer_basis`` is ``True``.

    SC-3 is not weakened: the Pitfall 5 hardening and the ``dropped_day_pnl_*`` flags read ONLY
    the dropped-day map and the stored returns, never W (W covers every NAV day, so reading it
    would explain every collapse). A stretch must still begin on a withdrawal, a stored
    dropped-day P&L or a stored non-zero return that left a positive level (an ordinary
    trading loss, CR-01 of the PR-2 review). 302: a loss that leaves exactly nothing counts too, but
    only when the writer's own flows and day P&L start from an empty account (``from_nothing``). A deposit after the last return day into an account that stood
    empty is that account coming back and is not counted in ``out_of_window_flows``.

    234 founder ruling 2026-11-24 — STATED TAIL DAYS. ``tiny_base_days`` is the key's own stored
    ``key_inputs.tiny_base_days`` (the days the derive stated it left out of the returns). A flow
    dated AFTER the last return day on one of those days is a stated day's flow, not a flow
    outside the window, and is not counted in ``out_of_window_flows``. The scope is exactly that:
    a flow before the first return day, a flow after the last return day on an unlisted day, and
    a listed day inside the return window all keep today's behaviour. It applies to the event
    flows in the legacy roll and to the writer's composed flows in writer-basis mode (``fbd``
    holds whichever the replay runs on). ``None`` or empty behaves exactly as before.

    254 founder ruling 2026-11-26 ("Exempt it, book for v1.23") — THE OPENING DEPOSIT ON EVERY
    VENUE. When ``history_reaches_inception`` is False, a day whose net flow in ``fbd`` is
    strictly positive and which is exactly the day before the first return day is the key's
    opening deposit. It is not counted in ``out_of_window_flows``, and the count flag
    ``opening_deposit_exempted`` (1, never True, so it never reaches the payload's flag tokens)
    names it. It is not judged by the zero-start band. A withdrawal or net-negative day on that
    day, any earlier flow and any flow after the last return day keep today's behaviour. On a
    full-history key that day ends the D-13 opening run and is judged by the band exactly as
    before. It applies to the event flows in the legacy roll and to the writer's composed flows
    in writer-basis mode. No level changes (IN-02). Known limit, accepted by the ruling's
    narrow scope: on a retention-capped venue a deposit on that day is exempted even when the
    returns start at the retention edge rather than at the account's start. Known edge: a later
    segment of a key split at an unpriced hole is replayed with ``history_reaches_inception``
    False whatever its venue, so the day before that segment's first return day is exempted
    the same way (such a segment never had the D-13 check, so no check is skipped).

    Structural refusals raise ``NavReconstructionError`` (permanent, mirroring
    ``nav_twr``): a return factor ``1 + r_t <= 0`` (an un-replayable ≤ −100% day)
    or a non-positive reconstructed intermediate equity (a withdrawal dwarfing
    prior capital). Refusal text carries counts/day-indices ONLY — never a raw USD
    magnitude (T-115-05 / T-73-02).

    A forward/backward construction-sanity self-check (the ``nav_twr``
    reconcile pattern) replays FORWARD and asserts byte-agreement, reddening only
    on a roll-loop-vs-identity code divergence."""
    if (writer_day_pnl is None) != (writer_flows is None):
        raise ValueError(
            "replay_key_equity: writer_day_pnl and writer_flows are given together or not at all"
        )

    if anchor is None:
        return KeyEquity(
            None, REASON_NO_ANCHOR, degrade_reasons=frozenset({DegradeReason.NO_ANCHOR})
        )

    # F5 (Fable, same finiteness class as C1/F3): refuse a non-finite anchor. Without
    # this, ``anchor=inf`` builds an INFINITE equity series that passes the forward
    # self-check (``abs(inf−inf)=nan > tol`` is False) with is_trustworthy=True, and
    # ``anchor=nan`` trips the MISATTRIBUTED flow-dominance guard. Data-quality message,
    # no USD leak.
    if not math.isfinite(float(anchor)):
        raise NavReconstructionError(
            "allocator equity replay: non-finite anchor — refusing a data-quality "
            "NaN/inf terminal equity (distinct from the flow-dominance guard)"
        )

    if realized_terminal is not None and not math.isfinite(float(realized_terminal[1])):
        raise NavReconstructionError(
            "allocator equity replay: non-finite realized terminal — refusing a "
            "data-quality NaN/inf terminal equity"
        )

    # C-idx: enforce the ISO-day-string index contract before any day keying.
    _assert_iso_day_index(returns.index, "allocator equity replay")

    # C1: refuse a non-finite return VALUE at ingestion (a csv-gap NaN) with a
    # DATA-QUALITY diagnostic. Without this, a NaN return sails past the ≤−100%
    # factor guard (``nan <= 0`` is False), poisons the roll, and trips the
    # MISATTRIBUTED "a flow dominates prior capital" refusal downstream. Mirrors the
    # perf_curve / blend MEDIUM-2 refusal (no USD leak).
    bad_returns = _nonfinite_count(returns)
    if bad_returns:
        raise NavReconstructionError(
            f"allocator equity replay: {bad_returns} non-finite return value(s) — "
            "refusing a data-quality NaN/inf (distinct from the flow-dominance guard)"
        )

    fbd = _flows_by_day(flows)
    r = {str(d): float(v) for d, v in returns.items()}
    pnl_by_day, ignored_pnl_days = _dropped_pnl_by_day(dropped_day_pnl, r)
    # HIGH-1: union flow days into the return index BEFORE the roll. D-15: so are the
    # dropped days, which carry P&L and no return.
    days = sorted(set(r) | set(fbd) | set(pnl_by_day))
    # D-06: the writer's own flows and day P&L, when the row and the returns agree. ``roll_pnl``
    # is what the roll, the forward self-check and the implied start subtract; ``pnl_by_day``
    # stays the DROPPED-day map (the hardening and the flags read it and nothing else).
    roll_pnl: Mapping[str, float] = pnl_by_day
    r_roll: Mapping[str, float] = r
    writer_mode = False
    writer_mismatch = False
    if writer_day_pnl:
        w_flows = _flows_by_day(writer_flows)
        w_pnl: dict[str, float] = {}
        for w_day, w_amount in writer_day_pnl.items():
            w_value = float(w_amount)
            if not math.isfinite(w_value):
                raise NavReconstructionError(
                    "allocator equity replay: non-finite writer day P&L — refusing a "
                    "data-quality NaN/inf amount"
                )
            w_pnl[str(w_day)] = w_value
        w_days = sorted(set(r) | set(w_flows) | set(pnl_by_day) | set(w_pnl))
        last_w = max(w_pnl)
        writer_mode = (
            all(d in w_pnl or r[d] == 0.0 for d in r)
            and all(d in w_pnl for d in w_flows)
            and realized_terminal is not None
            and realized_terminal[0] == last_w
            and w_days[-1] == last_w
        )
        writer_mismatch = not writer_mode
        if writer_mode:
            days = w_days
            fbd = w_flows
            roll_pnl = w_pnl
            r_roll = {}
    n = len(days)
    if n == 0:
        return KeyEquity(
            None, REASON_NO_ANCHOR, degrade_reasons=frozenset({DegradeReason.NO_ANCHOR})
        )

    # MEDIUM-5: a flow dated OUTSIDE the return window [first, last] silently extends
    # the reconstructed curve with a fabricated point (a typo-year / out-of-window
    # transfer). We do NOT drop it (the HIGH-1 pre-window no-trade-day union is a
    # legitimate shape) but COUNT it so the extension is never invisible — a 115.1
    # consumer can refuse when nonzero. Return-day window bounds the check.
    ret_days = sorted(r)
    out_of_window_flows = 0
    opening_run: list[str] = []
    opening_deposit_exempted = False
    if ret_days:
        lo, hi = ret_days[0], ret_days[-1]
        if history_reaches_inception:
            opening_run = _opening_flow_run(fbd, lo)
        # 234 founder ruling 2026-11-24: a flow AFTER the last return day, on a day the
        # key's own row states in ``tiny_base_days``, belongs to a stated day and is
        # not an out-of-window flow. Both conditions are required; nothing else moves.
        stated = frozenset(tiny_base_days or ())
        out_of_window_flows = sum(
            1 for fd in fbd if fd < lo or (fd > hi and fd not in stated)
        ) - len(opening_run)
        # 254 founder ruling 2026-11-26 ("Exempt it, book for v1.23"): on a key whose history
        # does not reach the account's start, a deposit (the day's net flow strictly positive)
        # dated exactly the day before the first return day is the key's opening deposit, not
        # an out-of-window flow. A full-history key's same day ends the D-13 opening run and is
        # judged by the zero-start band below. ``fbd`` holds whichever flows the replay runs on.
        if not history_reaches_inception:
            opening_eve = (date.fromisoformat(lo) - timedelta(days=1)).isoformat()
            if fbd.get(opening_eve, 0.0) > 0.0:
                opening_deposit_exempted = True
                out_of_window_flows -= 1

    equity = [0.0] * n
    # CR-01: start from the writer's realized terminal when it is on the series' last
    # day; otherwise from the live anchor (an older row, or a row/returns mismatch).
    terminal_level = float(anchor)
    from_realized = False
    if realized_terminal is not None and realized_terminal[0] == days[-1]:
        terminal_level = float(realized_terminal[1])
        from_realized = True
    equity[n - 1] = terminal_level
    for t in range(n - 1, 0, -1):
        day_t = days[t]
        if writer_mode:
            # D-06: the writer's own identity, no return factor.
            equity[t - 1] = equity[t] - fbd.get(day_t, 0.0) - roll_pnl.get(day_t, 0.0)
            continue
        factor = 1.0 + r.get(day_t, 0.0)
        if factor <= 0.0:
            # An un-replayable ≤ −100% day: the backward identity has no positive
            # denominator. Fail loud with a day-index only (no USD).
            raise NavReconstructionError(
                f"allocator equity replay: non-positive return factor at "
                f"day-index {t} of {n} — cannot roll backward through a ≤−100% day"
            )
        equity[t - 1] = (
            equity[t] - fbd.get(day_t, 0.0) - pnl_by_day.get(day_t, 0.0)
        ) / factor

    # 167.1.2.2.1 SC-3 / D-01: classify emptied days on the RAW writer-basis levels,
    # chronologically. The prior peak (D-02) is the maximum over EARLIER non-emptied
    # levels only; an emptied day never lifts it, and a later level never reclassifies a
    # past day. D-04: a deposit landing on the day right after an emptied day ends the
    # stretch — that day is not emptied and the peak restarts at its level. D-07
    # (founder, 2026-10-10) amends D-04: the deposit ends the stretch only when it lifts
    # the level to at least EMPTIED_FRACTION of the prior peak (still the pre-stretch
    # peak here, since an emptied day never lifts it). A smaller (dust) deposit leaves
    # the stretch running and the peak untouched; PROD held one deposit of about 1e-8 of
    # the peak that, under D-04 alone, restarted the peak at dust and left the near-zero
    # days after it classified live. D-09 (founder, 2026-10-10) amends D-08: the emptied band
    # itself is bounded above by the SMALLER of EMPTIED_FRACTION of the prior peak and
    # EMPTIED_RESTART_FLOOR_USD (``_emptied_ceiling``), so a balance of that amount or more is
    # live capital whether or not a deposit follows, and the deposit that ends a stretch is
    # simply the one that lifts the level out of the band (the peak restarts at its level).
    # A non-positive level with no prior peak is not emptied and still refuses below, and
    # neither is a level more than EMPTIED_NEGATIVE_FRACTION of the prior peak below zero
    # (CR-02).
    #
    # 302: ``from_nothing`` is the proof a loss of everything needs: the writer's own flows and day
    # P&L lead back to an account that began empty, within the band the inception check uses. A
    # balance wrongly read as zero moves every level down by what the account really holds, so a
    # losing day can look like a -100% day, but then the record does not start from nothing. With the
    # proof, a level down to ``-DUST_NAV_FLOOR`` is an emptied account too: a broker's stop-out can end
    # a little below zero.
    from_nothing = writer_mode and (
        abs(equity[0] - fbd.get(days[0], 0.0) - roll_pnl.get(days[0], 0.0))
        <= _INCEPTION_ZERO_START_BAND * max(equity)
    )
    debit_floor = DUST_NAV_FLOOR if from_nothing else 0.0
    emptied = [False] * n
    peak: float | None = None
    peak_at_last_day: float | None = None
    for t in range(n):
        e = equity[t]
        if t == n - 1:
            peak_at_last_day = peak
        ends_stretch = (
            t > 0
            and emptied[t - 1]
            and fbd.get(days[t], 0.0) > 0.0
            and peak is not None
            and e >= _emptied_ceiling(peak)
        )
        if ends_stretch:
            if e > 0.0:
                peak = e
        elif (
            peak is not None
            and -max(EMPTIED_NEGATIVE_FRACTION * peak, debit_floor) <= e < _emptied_ceiling(peak)
        ):
            emptied[t] = True
        elif e > 0.0:
            peak = e if peak is None else max(peak, e)

    # 302: money put back into an emptied account after its last return day. That day can have no
    # return (nothing was in the account before it), so on the writer's basis the deposit is the
    # account coming back, not a flow outside the window. Nor is taking out the few dollars that were
    # left: a withdrawal no larger than the level before it.
    if writer_mode and out_of_window_flows:
        out_of_window_flows -= sum(
            1
            for t in range(1, n)
            if days[t] > ret_days[-1]
            and days[t] not in stated
            and emptied[t - 1]
            and (
                fbd.get(days[t], 0.0) > 0.0
                or 0.0 < -fbd.get(days[t], 0.0) <= equity[t - 1] + _SELF_CHECK_ABS
            )
        )

    bad = sum(1 for e, m in zip(equity, emptied) if not m and not (e > 0.0))
    if bad:
        raise NavReconstructionError(
            f"allocator equity replay: non-positive reconstructed equity on "
            f"{bad} of {n} day(s) — a flow dominates prior capital (refusing to "
            "fabricate a floor)"
        )

    # Pitfall 5: a stretch must begin on a day the ledger explains: a withdrawal flow, a
    # stored dropped-day P&L, or a stored LOSS that accounts for the drop (the writer's own
    # account of that day, i.e. an ordinary trading loss; CR-01, review round 1, tightened by
    # D-09 c / SFH-R2-F1). "Accounts for the drop" means the previous level times (1 + r)
    # reaches this level (``_loss_accounts_for_drop``): a stored return that merely differs
    # from zero (a small loss, a gain, a loss far short of the fall) explains nothing, because
    # a mis-dated flow that lands a level in the band would otherwise pass as zero capital on
    # any trading day. A level that falls below the band with none of the three is a data
    # fault (a double-counted flow, a mis-dated row) and must not be silently read as zero
    # capital. A stored return of exactly 0.0 is a gap-fill row that carries the level; it
    # explains nothing. Only the stored returns are read here, never the writer's day P&L W
    # (W covers every NAV day, so reading it would explain every collapse). Day indices and
    # counts only (T-115-05).
    for t in range(n):
        if emptied[t] and (t == 0 or not emptied[t - 1]):
            day = days[t]
            explained = (
                fbd.get(day, 0.0) < 0.0
                or day in pnl_by_day
                or (t > 0 and _loss_accounts_for_drop(equity[t - 1], equity[t], r.get(day, 0.0)))
                or (from_nothing and r.get(day, 0.0) <= -1.0 + _EMPTIED_LOSS_REL_TOL)
            )
            if not explained:
                raise NavReconstructionError(
                    f"allocator equity replay: an emptied stretch begins on day {t} of "
                    f"{n} with no withdrawal, no stored day P&L and no stored return that "
                    "accounts for the fall — refusing to read a data fault as zero capital"
                )

    # Pitfall 6: the forward self-check runs on the RAW levels. Zeroing first would make
    # the per-step identity fail at the stretch edges.
    series = pd.Series(equity, index=days, name=getattr(returns, "name", None))
    _assert_forward_agreement(series, r_roll, fbd, days, roll_pnl)
    emptied_days = sum(emptied)
    if emptied_days:
        series = series.copy()
        series[pd.Series(emptied, index=series.index)] = 0.0
    flags: dict[str, Any] = {}
    reasons: set[DegradeReason] = set()
    if writer_mode:
        flags["writer_basis"] = True
    if writer_mismatch:
        flags["writer_basis_mismatch"] = True
        reasons.add(DegradeReason.KEY_INPUTS_MISMATCH)
    if realized_terminal is not None and not from_realized:
        flags["realized_terminal_day_mismatch"] = True
        reasons.add(DegradeReason.KEY_INPUTS_MISMATCH)
    # A stretch that runs to the last day: the live anchor decides, on the same two-sided
    # band as a replayed level (D-09). Inside it the anchor IS zero capital (the level stays
    # exactly 0.0, and a non-positive anchor is not a refusal). At or above the band the
    # account holds real equity now, so today's step below runs and the anchor wins; the flag
    # says the last day was classified emptied. Further below zero than the band
    # (EMPTIED_NEGATIVE_FRACTION of the prior peak) is a data fault, not a drained account: it
    # falls through to the non-positive refusal below, as on origin/main (R2-WR-01).
    anchor_in_band = False
    if emptied[n - 1]:
        # An emptied day always has a prior peak; the None test only narrows the type.
        if (
            peak_at_last_day is not None
            and -EMPTIED_NEGATIVE_FRACTION * peak_at_last_day
            <= float(anchor)
            < _emptied_ceiling(peak_at_last_day)
        ):
            anchor_in_band = True
            flags["emptied_last_day_anchor_in_band"] = 1
        else:
            flags["emptied_last_day_live_anchor"] = 1
    if from_realized and equity[n - 1] != float(anchor) and not anchor_in_band:
        # The live equity enters on the anchor day only. The check above ran on the
        # writer's own levels (the step into the last day is the writer's identity); this
        # is the one point the open position and any later mark move are added to.
        if not (float(anchor) > 0.0):
            raise NavReconstructionError(
                "allocator equity replay: non-positive reconstructed equity on 1 of "
                f"{n} day(s) — a flow dominates prior capital (refusing to fabricate "
                "a floor)"
            )
        series = series.copy()
        series.iloc[n - 1] = float(anchor)
    if emptied_days:
        # Counts and a bool only (T-115-05); present only when a stretch exists, so a
        # key with none keeps exactly the flag dict it had. No DegradeReason: D-01.
        flags["emptied_stretch_days"] = emptied_days
        flags["emptied_stretches"] = sum(
            1 for t in range(n) if emptied[t] and (t == 0 or not emptied[t - 1])
        )
        flags["emptied_stretch"] = True
    if pnl_by_day:
        flags["dropped_day_pnl_days"] = len(pnl_by_day)
    if ignored_pnl_days:
        flags["dropped_day_pnl_ignored_days"] = ignored_pnl_days
        # M2: a stored P&L that sits on a day with a return is a data-consistency
        # fault (the row and the returns are from different runs), not a note.
        reasons.add(DegradeReason.KEY_INPUTS_MISMATCH)
    if out_of_window_flows:
        flags["out_of_window_flows"] = out_of_window_flows
        reasons.add(DegradeReason.OUT_OF_WINDOW_FLOW)
    if opening_deposit_exempted:
        # A count (the int 1, never True): ``_bool_flag_tokens`` keeps it out of the payload.
        flags["opening_deposit_exempted"] = 1
    if opening_run:
        # The capital the replay implies before the run's first flow. That day has
        # no return row (it precedes the first return day): its level is the capital
        # before it, plus its P&L, plus its flow. D-15: the P&L is the stored one
        # (the funding day's trading result is real and is inside the level), so the
        # residue is the capital the ledger never funded, not a day's P&L. Without a
        # stored P&L (a row from before D-15) it is 0 and this is ``equity - F``.
        # D-06: on the writer's basis ``roll_pnl`` is the writer's own day P&L, so on the
        # funding day this IS the writer's prev0 (RESEARCH 6.1: ``L - F - P = prev0``).
        first_open = opening_run[0]
        implied_start = (
            equity[days.index(first_open)]
            - fbd[first_open]
            - roll_pnl.get(first_open, 0.0)
        )
        level_first_return = equity[days.index(ret_days[0])]
        if abs(implied_start) > _INCEPTION_ZERO_START_BAND * level_first_return:
            flags["inception_unreconciled_flows"] = len(opening_run)
            reasons.add(DegradeReason.INCEPTION_UNRECONCILED)
        else:
            flags["opening_flows_reconciled"] = len(opening_run)
    return KeyEquity(series, None, flags, degrade_reasons=frozenset(reasons))


def dropped_day_pnl_payload(
    returns: pd.Series, day_pnl: pd.Series
) -> list[dict[str, Any]]:
    """The ``key_inputs`` payload rows for D-15: one ``{utc_day_iso, pnl_usd}`` per
    day the TWR left out of the stored returns (a NaN in ``returns``) that has a P&L.

    ``returns`` is the series the derive is about to persist, NaN where it writes no
    row; ``day_pnl`` is the venue's actual P&L per NAV day. A NaN day absent from
    ``day_pnl`` has nothing to store and is left out (the compose then reads it as
    flat, as before). A non-finite P&L is refused: JSONB cannot hold it, and a poison
    value would fail the upsert and loop the derive."""
    rows: list[dict[str, Any]] = []
    for ts in returns.index[returns.isna().to_numpy()]:
        if ts not in day_pnl.index:
            continue
        amount = float(day_pnl.loc[ts])
        if not math.isfinite(amount):
            raise NavReconstructionError(
                "key_inputs dropped-day P&L: non-finite amount — refusing to persist it"
            )
        rows.append({"utc_day_iso": pd.Timestamp(ts).date().isoformat(), "pnl_usd": amount})
    return rows


def read_dropped_day_pnl(payload: Mapping[str, Any]) -> dict[str, float]:
    """{ISO day: P&L in USD} from a ``key_inputs`` payload; ``{}`` when the row
    predates D-15 or has none to carry. The reader of the additive ``dropped_day_pnl``
    field: an absent or null field is the old row, not an error. A present but
    malformed one raises ``ValueError``/``TypeError``/``KeyError`` like the neighbouring
    ``flows`` parse, so the job disposes it as a corrupt input instead of reading a
    guess. Malformed includes a boolean or non-numeric amount and a repeated day."""
    raw = payload.get("dropped_day_pnl")
    if raw is None:
        return {}
    out: dict[str, float] = {}
    for row in raw:
        day = date.fromisoformat(str(row["utc_day_iso"])).isoformat()
        raw_amount = row["pnl_usd"]
        # ``float(True) == 1.0``: a JSON boolean would be read as a dollar. The MT5
        # flow channel already refuses it (``_fold_mt5_deals``); so does this one.
        if isinstance(raw_amount, bool) or not isinstance(raw_amount, (int, float)):
            raise TypeError("key_inputs dropped_day_pnl: non-numeric amount")
        amount = float(raw_amount)
        if not math.isfinite(amount):
            raise ValueError("key_inputs dropped_day_pnl: non-finite amount")
        # The writer emits one row per day. A repeated day is corruption, and
        # summing it would move every earlier level by the duplicate: refuse it
        # rather than read a guess.
        if day in out:
            raise ValueError("key_inputs dropped_day_pnl: duplicate day")
        out[day] = amount
    return out


def read_tiny_base_days(payload: Mapping[str, Any]) -> frozenset[str]:
    """The ISO days a ``key_inputs`` payload states in ``tiny_base_days``; ``frozenset()``
    when the row predates the field or carries none (absent or null is the old row, not an
    error). STRICT, like every neighbouring ``key_inputs`` reader (234 CONTEXT post-research;
    RESEARCH A5 had suggested a tolerant reader and was not taken): a present but malformed
    list (not a list, a non-string item, a non-canonical or impossible day) raises
    ``TypeError``/``ValueError`` so the job disposes it as a corrupt input instead of reading
    a guess. The list relaxes one gate, so a guess is never acceptable. Messages name the
    field and never the stored value; each item is checked against ``_ISO_DAY_RE`` before
    ``date.fromisoformat``."""
    raw = payload.get("tiny_base_days")
    if raw is None:
        return frozenset()
    if not isinstance(raw, list):
        raise TypeError("key_inputs tiny_base_days: not a list")
    out: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            raise TypeError("key_inputs tiny_base_days: non-string day")
        if not _ISO_DAY_RE.match(item):
            raise ValueError("key_inputs tiny_base_days: day is not a canonical YYYY-MM-DD")
        try:
            date.fromisoformat(item)
        except ValueError:
            raise ValueError("key_inputs tiny_base_days: day is not a real calendar day") from None
        out.add(item)
    return frozenset(out)


def realized_terminal_payload(day: Any, usd: float) -> dict[str, Any]:
    """The ``key_inputs`` fields for CR-01: the level the venue writer rolled its NAV from
    (``realized_terminal_usd``) and the NAV day it sits on (``realized_terminal_day``).

    ``usd`` is the writer's REALIZED terminal: MT5 ``anchor - upnl`` (the balance),
    Deribit ``terminal_native - upnl_native`` per currency at the last ledger day's mark.
    It differs from ``anchor_usd`` (the live equity) by the open uPnL and, on Deribit, by
    any coin mark move since that day. A non-finite value is refused: JSONB cannot hold
    it, and a poison value would fail the upsert and loop the derive."""
    amount = float(usd)
    if not math.isfinite(amount):
        raise NavReconstructionError(
            "key_inputs realized terminal: non-finite amount — refusing to persist it"
        )
    return {
        "realized_terminal_usd": amount,
        "realized_terminal_day": pd.Timestamp(day).date().isoformat(),
    }


def read_realized_terminal(payload: Mapping[str, Any]) -> tuple[str, float] | None:
    """``(ISO day, USD)`` from a ``key_inputs`` payload; ``None`` when the row predates
    CR-01 (both fields absent or null), which the replay then composes from the live
    anchor exactly as before. The two fields travel together: one without the other, a
    boolean or non-numeric amount, a non-finite amount or a bad day raises
    ``ValueError``/``TypeError`` like the neighbouring parses, so the job disposes it as a
    corrupt input instead of reading a guess."""
    raw_day = payload.get("realized_terminal_day")
    raw_usd = payload.get("realized_terminal_usd")
    if raw_day is None and raw_usd is None:
        return None
    if raw_day is None or raw_usd is None:
        raise ValueError("key_inputs realized terminal: day and amount must come together")
    if isinstance(raw_usd, bool) or not isinstance(raw_usd, (int, float)):
        raise TypeError("key_inputs realized terminal: non-numeric amount")
    amount = float(raw_usd)
    if not math.isfinite(amount):
        raise ValueError("key_inputs realized terminal: non-finite amount")
    return date.fromisoformat(str(raw_day)).isoformat(), amount


def writer_basis_payload(day_pnl: pd.Series, composed_flows: pd.Series) -> dict[str, Any]:
    """The ``key_inputs`` fields for 167.1.2.2.1 D-06: the two series the writer's NAV obeys.

    ``composed_flows`` is the writer's own USD flows (native quantity x the day mark), one
    ``{utc_day_iso, flow_usd}`` per day with a non-zero flow. ``composed_day_pnl`` is its own
    day P&L ``NAV_t - NAV_{t-1} - F_t`` (day 0 against the prior capital), one
    ``{utc_day_iso, pnl_usd}`` per NAV day. Both come off the SAME levels the stored returns
    are chained from (``native_nav._native_nav_levels``), so the allocator compose can roll
    on the writer's basis instead of the event-time ``flows`` field (D-03: a value the compose
    needs is a stored input). The two fields always travel together.

    A non-finite value is refused (count only, no amount): JSONB cannot hold it, and a poison
    value would fail the upsert and loop the derive."""
    flow_rows: list[dict[str, Any]] = []
    for ts, raw in composed_flows.items():
        amount = float(raw)
        if not math.isfinite(amount):
            raise NavReconstructionError(
                "key_inputs composed flows: non-finite amount — refusing to persist it"
            )
        if amount != 0.0:
            flow_rows.append(
                {"utc_day_iso": pd.Timestamp(ts).date().isoformat(), "flow_usd": amount}
            )
    pnl_rows: list[dict[str, Any]] = []
    for ts, raw in day_pnl.items():
        amount = float(raw)
        if not math.isfinite(amount):
            raise NavReconstructionError(
                "key_inputs composed day P&L: non-finite amount — refusing to persist it"
            )
        pnl_rows.append({"utc_day_iso": pd.Timestamp(ts).date().isoformat(), "pnl_usd": amount})
    return {"composed_flows": flow_rows, "composed_day_pnl": pnl_rows}


def _read_basis_rows(raw: Any, amount_key: str, label: str) -> dict[str, float]:
    """{ISO day: amount} from one stored basis field; every malformation is a ``ValueError``."""
    if not isinstance(raw, list):
        raise ValueError(f"key_inputs {label}: not a list")
    out: dict[str, float] = {}
    for row in raw:
        if not isinstance(row, Mapping) or "utc_day_iso" not in row or amount_key not in row:
            raise ValueError(f"key_inputs {label}: malformed row")
        day = date.fromisoformat(str(row["utc_day_iso"])).isoformat()
        raw_amount = row[amount_key]
        # ``float(True) == 1.0``: a JSON boolean would be read as a dollar (as in the neighbours).
        if isinstance(raw_amount, bool) or not isinstance(raw_amount, (int, float)):
            raise ValueError(f"key_inputs {label}: non-numeric amount")
        amount = float(raw_amount)
        if not math.isfinite(amount):
            raise ValueError(f"key_inputs {label}: non-finite amount")
        # The writer emits one row per day. A repeated day is corruption, and summing or
        # overwriting it would move every earlier level: refuse it, never read a guess.
        if day in out:
            raise ValueError(f"key_inputs {label}: duplicate day")
        out[day] = amount
    return out


def read_writer_basis(
    payload: Mapping[str, Any],
) -> tuple[dict[str, float], dict[str, float]] | None:
    """``(flows_by_day, pnl_by_day)`` from a ``key_inputs`` payload, each ``{ISO day: USD}``;
    ``None`` when the row predates D-06 (both fields absent or null), which the compose then
    treats exactly as before. The reader of ``writer_basis_payload`` (167.1.2.2.1 D-06).

    The two fields travel together: one without the other, a repeated day, a bad day, a
    boolean or non-numeric amount or a non-finite amount raises ``ValueError``, so the job
    disposes it as a corrupt input instead of reading a guess."""
    raw_flows = payload.get("composed_flows")
    raw_pnl = payload.get("composed_day_pnl")
    if raw_flows is None and raw_pnl is None:
        return None
    if raw_flows is None or raw_pnl is None:
        raise ValueError("key_inputs writer basis: composed flows and day P&L must come together")
    return (
        _read_basis_rows(raw_flows, "flow_usd", "composed flows"),
        _read_basis_rows(raw_pnl, "pnl_usd", "composed day P&L"),
    )


# ── Phase 229 (MT5DERIVE2, MT5D-07): why a timed MT5 key stored no writer basis ──────────────
#
# A timed MT5 key whose derive reaches the store gate without a writer basis would compose on
# the legacy roll with nothing saying so (the compose sees neither "timed" nor the branch).
# The writer therefore stores ONE closed token in ``key_inputs`` (``writer_basis_withheld``)
# and the compose blocks the book as ``key_inputs_mismatch`` while any key carries it.
#
# The set is closed on the WRITE side. The reader below deliberately accepts a string outside
# it: a token a later writer adds still blocks (forward compatible), and the compose logs it
# under ``unknown`` rather than echoing it.
WRITER_BASIS_WITHHELD_TOKENS: Final[frozenset[str]] = frozenset(
    {
        # priced_through is None: no USD return day (closes absent for every pair).
        "no_usd_return_day",
        # An interior unpriced hole (hole_segment_ends non-empty): segments, not a whole-key basis.
        "interior_hole",
        # Unpriced days exist but none separates two events (a leading or trailing stretch).
        "unpriced_days_without_interior_hole",
        # The native NAV levels or the native day P&L are empty.
        "no_levels_or_pnl",
        # The first NAV day lies after priced_through or has no native P&L row.
        "first_day_unpriceable",
        # A calendar day between the first NAV day and priced_through has no usable close.
        "calendar_day_without_close",
        # No native level was carried to a calendar day (unreachable by construction).
        "no_carried_level",
        # The store-gate fallback when no branch named itself.
        "store_gate_unmet",
    }
)


def read_writer_basis_withheld(payload: Mapping[str, Any]) -> str | None:
    """The ``writer_basis_withheld`` token from a ``key_inputs`` payload, else ``None``.

    Absent or null is a row written before 229 (never blocked, so legacy rows and Deribit compose
    as before: the block keys on this token, never on an absent basis). A non-empty string is
    returned unchanged, one outside ``WRITER_BASIS_WITHHELD_TOKENS`` included, so an unknown token
    still blocks. Anything else, an empty string included, raises ``ValueError`` (the job disposes
    it as a corrupt input) with a message that echoes no stored value.

    A sibling of ``read_writer_basis``, which is deliberately left as it is."""
    raw = payload.get("writer_basis_withheld")
    if raw is None:
        return None
    if not isinstance(raw, str) or not raw:
        raise ValueError("key_inputs writer_basis_withheld: must be a non-empty string")
    return raw


# ── Phase 229 (MT5DERIVE2, HOLD-03): the returns a derive wrote, stored beside its basis ─────
#
# ``key_inputs`` and ``csv_daily_returns`` are two writes with no transaction, so a compose can
# read the row of one derive with the returns of another. Both can share the calendar and the
# terminal day, and the writer-basis gate then composes a wrong book as trustworthy. The derive
# therefore stores, in the SAME atomic ``key_inputs`` upsert as the basis, the exact per-day
# returns it wrote (``returns_stamp``, rows ``{utc_day_iso, return}``), and the compose compares
# each key's RAW stored returns to it, per key and before any stitch joins a series.
#
# The stamp compares RETURNS, not P&L: a timed day's stored return is a product of cohort returns
# and cannot be inverted back to a P&L, so a P&L formula falsely refuses a healthy timed day.
#
# Tolerance. Python writes the shortest round-trip repr of a float and float8 reads it back
# exactly, or within about 5e-15 for a return up to 1. A real ledger correction moves a stored
# return by about 1e-9 or more. 1e-12 sits well above the round trip and well below a correction.
RETURNS_STAMP_TOL: Final[float] = 1e-12


def returns_stamp_payload(day_returns: Mapping[str, float]) -> dict[str, Any]:
    """The ``key_inputs`` field ``returns_stamp``: one ``{utc_day_iso, return}`` per day, in ISO
    order, exactly the rows the derive upserted into ``csv_daily_returns``.

    A non-finite value is refused with a message that names no amount: JSONB cannot hold it, and
    a poison value would fail the upsert and loop the derive."""
    rows: list[dict[str, Any]] = []
    for day in sorted(day_returns):
        value = float(day_returns[day])
        if not math.isfinite(value):
            raise NavReconstructionError(
                "key_inputs returns stamp: non-finite return — refusing to persist it"
            )
        rows.append({"utc_day_iso": day, "return": value})
    return {"returns_stamp": rows}


def read_returns_stamp(payload: Mapping[str, Any]) -> dict[str, float] | None:
    """``{ISO day: return}`` from a ``key_inputs`` payload, or ``None`` when the row predates
    HOLD-03 (field absent or null: never refused, only counted by the caller). Any malformation
    raises ``ValueError`` (the job disposes it as a corrupt input), echoing no stored value."""
    raw = payload.get("returns_stamp")
    if raw is None:
        return None
    return _read_basis_rows(raw, "return", "returns stamp")


def returns_stamp_mismatch_days(
    stamp: Mapping[str, float],
    series: Mapping[str, float] | pd.Series | None,
    *,
    tol: float = RETURNS_STAMP_TOL,
) -> int:
    """How many days the key's raw stored returns disagree with the stamp of the derive that wrote
    the row. ``series`` is keyed by ISO day (``None`` for a key with no rows).

    The window is the stamp's own first to last day. Inside it a day on one side only, or on both
    with an absolute difference strictly above ``tol``, is a mismatching day. A stored row after
    the last stamped day or before the first is ignored (the routine next-day append is already
    caught, transiently, by ``realized_terminal_day_mismatch``). An empty stamp has no window and
    counts 0."""
    if not stamp:
        return 0
    first, last = min(stamp), max(stamp)
    stored: dict[str, float] = {} if series is None else {str(d): float(v) for d, v in series.items()}
    in_window = {d: v for d, v in stored.items() if first <= d <= last}
    mismatches = 0
    for day in set(stamp) | set(in_window):
        if day not in stamp or day not in in_window:
            mismatches += 1
        elif abs(in_window[day] - stamp[day]) > tol:
            mismatches += 1
    return mismatches


# ── Phase 167.1.2.2.1 (DERIBITWEDGE, PR-1): the stored account-summary read ──────────────────
#
# The Deribit key-mode derive reads ``get_account_summaries`` once. These helpers STORE that
# one read in the key's ``key_inputs`` payload as ``account_summary`` (D-03: a live read is a
# stored input, never a silent one) together with a per-currency verdict on the documented
# identity ``equity = balance + futures_session_upl + futures_session_rpl + options_value``
# (Deribit's own field semantics, standard margin). No value a derive computes reads them.

# Deribit reports every coin-denominated ``get_account_summaries`` field rounded to 8 decimal
# places (the published examples at docs.deribit.com show 8-place values for ``equity``,
# ``balance``, ``futures_session_upl``, ``futures_session_rpl`` and ``options_value``). The
# identity has FIVE rounded terms (equity, balance, futures session UPL, futures session RPL,
# options value), each off by at most half a unit of the 8th place, so an EXACT identity can
# show at most 5 * 0.5 * 10**-8 = 2.5e-8 of residual from rounding alone.
#
# The verdict is judged against that published precision and NEVER against the precision a
# value happens to show. The shipped PR-1 rule read the shortest ``repr`` of the finest field,
# which failed both ways (PR-1 review MD-02, measured): balance 1.0 with options_value
# 0.1234567891 and equity 1.12345679 read as BROKEN (the finest field tightened the tolerance
# for all), and equity 100.0 against balance 99.7 read as HOLDING (every value round, so a
# 0.4 tolerance). A relative term, 1e-9 * |equity|, covers binary-float error in the engine and
# in the float-to-JSON chain for large balances; it overtakes the floor only above
# |equity| = 25 coins, where 1e-9 of equity is still far below any economically meaningful gap.
_DERIBIT_FIELD_PLACES: int = 8
_IDENTITY_TERMS: int = 5
_IDENTITY_REL_TOL: Decimal = Decimal("1e-9")
_SUMMARY_STR_FIELDS: frozenset[str] = frozenset({"margin_model"})
_SUMMARY_BOOL_FIELDS: frozenset[str] = frozenset({"cross_collateral_enabled"})


def _identity_tolerance(equity: Decimal) -> Decimal:
    """``max(2.5e-8, 1e-9 * |equity|)`` in native units (see ``_DERIBIT_FIELD_PLACES``)."""
    rounding = (
        Decimal(_IDENTITY_TERMS) * Decimal("0.5") * Decimal(10) ** -_DERIBIT_FIELD_PLACES
    )
    return max(rounding, _IDENTITY_REL_TOL * abs(equity))


def _account_identity(snap: Mapping[str, Any]) -> dict[str, Any]:
    """The identity verdict of ONE currency's snapshot.

    ``identity_ok`` / ``identity_resid_ratio`` / ``identity_resid_native`` are ``None`` when
    the identity cannot be computed (no readable ``balance`` or ``equity``): not computable is
    never ``True``. A missing ``futures_session_rpl`` or ``options_value`` counts as 0.0 and a
    missing ``futures_session_upl`` falls back to ``session_upl`` (the order
    ``_combined_session_upl`` uses). The residual is exact decimal arithmetic.

    ``identity_resid_native`` (the SIGNED residual) and ``identity_places`` (the published
    precision the tolerance rests on) are stored so the verdict can be re-judged offline from
    the snapshot without trusting this tolerance (PR-1 review MD-02).

    Caution for a reader: on Deribit ``session_upl`` is futures PLUS options. When
    ``futures_session_upl`` is absent and an option book is open, the fallback adds the options
    session P&L on top of ``options_value``, which already holds it, so the verdict can read
    as broken for that currency. That is a limit of the fallback, not evidence about the
    account (PR-1 review IN-03)."""
    options_value = snap.get("options_value")
    ident: dict[str, Any] = {
        "identity_ok": None,
        "identity_resid_ratio": None,
        "identity_resid_native": None,
        "identity_places": _DERIBIT_FIELD_PLACES,
        "options_session_upl_nonzero": snap.get("options_session_upl", 0.0) != 0.0,
        "has_open_options": options_value is not None and options_value != 0.0,
    }
    equity = snap.get("equity")
    balance = snap.get("balance")
    if equity is None or balance is None:
        return ident
    upl = snap.get("futures_session_upl")
    if upl is None:
        upl = snap.get("session_upl")
    parts = [balance]
    parts.extend(v for v in (upl, snap.get("futures_session_rpl"), options_value) if v is not None)
    total = sum((Decimal(repr(float(v))) for v in parts), Decimal(0))
    equity_exact = Decimal(repr(float(equity)))
    residual = equity_exact - total
    tolerance = _identity_tolerance(equity_exact)
    ratio = float(abs(residual) / tolerance)
    ident["identity_resid_ratio"] = ratio
    ident["identity_resid_native"] = float(residual)
    ident["identity_ok"] = abs(residual) <= tolerance
    return ident


def account_summary_payload(state: DeribitNativeAccountState) -> dict[str, Any]:
    """The ``key_inputs`` field ``account_summary``: the derive's ONE summaries read as stored
    numbers, the instant it was read, the ``{ccy}_usd`` index it resolved, and the identity
    verdict per currency.

    The snapshot is already whitelisted by the adapter; this writer additionally refuses a
    non-finite number (JSONB cannot hold NaN/inf, and a poison value would fail the upsert
    and loop the derive), as ``realized_terminal_payload`` does."""
    summaries: list[dict[str, Any]] = []
    identity: dict[str, dict[str, Any]] = {}
    for ccy in sorted(state.summary_snapshot):
        snap = state.summary_snapshot[ccy]
        for key, value in snap.items():
            if isinstance(value, float) and not math.isfinite(value):
                raise NavReconstructionError(
                    "key_inputs account_summary: non-finite amount — refusing to persist it"
                )
        summaries.append({"currency": ccy, **snap})
        identity[ccy] = _account_identity(snap)
    index_usd: dict[str, float] = {}
    for ccy in sorted(state.index_usd_snapshot):
        price = float(state.index_usd_snapshot[ccy])
        if not math.isfinite(price):
            raise NavReconstructionError(
                "key_inputs account_summary: non-finite index — refusing to persist it"
            )
        index_usd[ccy] = price
    return {
        "account_summary": {
            "read_at": state.read_at_iso,
            "summaries": summaries,
            "index_usd": index_usd,
            "identity": identity,
        }
    }


def _strict_finite_number(raw: Any, what: str) -> float:
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise TypeError(f"key_inputs account_summary: non-numeric {what}")
    value = float(raw)
    if not math.isfinite(value):
        raise ValueError(f"key_inputs account_summary: non-finite {what}")
    return value


def read_account_summary(payload: Mapping[str, Any]) -> dict[str, Any] | None:
    """The stored ``account_summary`` from a ``key_inputs`` payload; ``None`` when the row
    predates it (absent or null) or the derive recorded ``account_summary_error`` instead.

    A present but malformed record raises ``TypeError``/``ValueError`` like the neighbouring
    parses, so the job disposes it as a corrupt input instead of reading a guess. Malformed
    includes a boolean or non-finite number, a string anywhere but ``margin_model``, a
    non-boolean ``cross_collateral_enabled``, a repeated currency and a verdict that is not a
    boolean (or null)."""
    raw = payload.get("account_summary")
    if raw is None:
        return None
    if not isinstance(raw, Mapping):
        raise TypeError("key_inputs account_summary: not an object")
    read_at = raw.get("read_at")
    if read_at is not None and not isinstance(read_at, str):
        raise TypeError("key_inputs account_summary: read_at is not a string")
    raw_summaries = raw.get("summaries")
    if not isinstance(raw_summaries, Sequence) or isinstance(raw_summaries, (str, bytes)):
        raise TypeError("key_inputs account_summary: summaries is not a list")
    summaries: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in raw_summaries:
        if not isinstance(row, Mapping):
            raise TypeError("key_inputs account_summary: a summary is not an object")
        ccy = row["currency"]
        if not isinstance(ccy, str) or not ccy:
            raise TypeError("key_inputs account_summary: bad currency")
        if ccy in seen:
            raise ValueError("key_inputs account_summary: duplicate currency")
        seen.add(ccy)
        out: dict[str, Any] = {"currency": ccy}
        for key, value in row.items():
            if key == "currency":
                continue
            if key in _SUMMARY_STR_FIELDS:
                if not isinstance(value, str):
                    raise TypeError(f"key_inputs account_summary: {key} is not a string")
                out[key] = value
            elif key in _SUMMARY_BOOL_FIELDS:
                if not isinstance(value, bool):
                    raise TypeError(f"key_inputs account_summary: {key} is not a boolean")
                out[key] = value
            else:
                out[key] = _strict_finite_number(value, key)
        summaries.append(out)
    raw_index = raw.get("index_usd")
    if not isinstance(raw_index, Mapping):
        raise TypeError("key_inputs account_summary: index_usd is not an object")
    index_usd = {str(k): _strict_finite_number(v, "index") for k, v in raw_index.items()}
    raw_identity = raw.get("identity")
    if not isinstance(raw_identity, Mapping):
        raise TypeError("key_inputs account_summary: identity is not an object")
    identity: dict[str, dict[str, Any]] = {}
    for ccy, verdict in raw_identity.items():
        if not isinstance(verdict, Mapping):
            raise TypeError("key_inputs account_summary: a verdict is not an object")
        ok = verdict["identity_ok"]
        if ok is not None and not isinstance(ok, bool):
            raise TypeError("key_inputs account_summary: identity_ok is not a boolean")
        ratio = verdict["identity_resid_ratio"]
        for flag in ("options_session_upl_nonzero", "has_open_options"):
            if not isinstance(verdict[flag], bool):
                raise TypeError(f"key_inputs account_summary: {flag} is not a boolean")
        identity[str(ccy)] = {
            "identity_ok": ok,
            "identity_resid_ratio": (
                None if ratio is None else _strict_finite_number(ratio, "ratio")
            ),
            "options_session_upl_nonzero": verdict["options_session_upl_nonzero"],
            "has_open_options": verdict["has_open_options"],
        }
        # MD-02 fields: absent on a row written before them, strictly typed when present.
        resid = verdict.get("identity_resid_native")
        if resid is not None:
            identity[str(ccy)]["identity_resid_native"] = _strict_finite_number(
                resid, "residual"
            )
        elif "identity_resid_native" in verdict:
            identity[str(ccy)]["identity_resid_native"] = None
        if "identity_places" in verdict:
            places = verdict["identity_places"]
            if isinstance(places, bool) or not isinstance(places, int):
                raise TypeError("key_inputs account_summary: identity_places is not an integer")
            identity[str(ccy)]["identity_places"] = places
    return {
        "read_at": read_at,
        "summaries": summaries,
        "index_usd": index_usd,
        "identity": identity,
    }


_LEDGER_DIGEST_KEYS: frozenset[str] = frozenset({"row_count", "max_timestamp_ms", "sha256"})
_SHA256_HEX = re.compile(r"[0-9a-f]{64}")


def _validated_ledger_digest(raw: Any) -> dict[str, Any]:
    """Strictly validate a digest object: exactly ``row_count`` (non-negative int),
    ``max_timestamp_ms`` (int or null) and ``sha256`` (64 lowercase hex). Booleans are not
    integers here. Raises ``TypeError``/``ValueError``."""
    if not isinstance(raw, Mapping):
        raise TypeError("key_inputs ledger_digest: not an object")
    if set(raw) != _LEDGER_DIGEST_KEYS:
        raise ValueError("key_inputs ledger_digest: unexpected key set")
    count = raw["row_count"]
    if isinstance(count, bool) or not isinstance(count, int):
        raise TypeError("key_inputs ledger_digest: row_count is not an integer")
    if count < 0:
        raise ValueError("key_inputs ledger_digest: negative row_count")
    max_ts = raw["max_timestamp_ms"]
    if max_ts is not None and (isinstance(max_ts, bool) or not isinstance(max_ts, int)):
        raise TypeError("key_inputs ledger_digest: max_timestamp_ms is not an integer")
    digest = raw["sha256"]
    if not isinstance(digest, str):
        raise TypeError("key_inputs ledger_digest: sha256 is not a string")
    if _SHA256_HEX.fullmatch(digest) is None:
        raise ValueError("key_inputs ledger_digest: sha256 is not 64 lowercase hex")
    return {"row_count": count, "max_timestamp_ms": max_ts, "sha256": digest}


def ledger_digest_payload(digest: Mapping[str, Any]) -> dict[str, Any]:
    """The ``key_inputs`` field ``ledger_digest`` (DERIBITWEDGE PR-1, D-03): the row count,
    max timestamp and sha256 of the transaction-log rows the derive crawled. It holds no raw
    row value. A malformed digest is refused before the upsert, like the neighbouring writers."""
    return {"ledger_digest": _validated_ledger_digest(digest)}


def read_ledger_digest(payload: Mapping[str, Any]) -> dict[str, Any] | None:
    """The stored ``ledger_digest``; ``None`` for a row that predates it (absent or null) or
    that recorded ``ledger_digest_error`` instead. A present but malformed one raises
    ``TypeError``/``ValueError`` so the job disposes it as a corrupt input."""
    raw = payload.get("ledger_digest")
    if raw is None:
        return None
    return _validated_ledger_digest(raw)


# --- 167.1.2.2.1 (DERIBITWEDGE PR-1): the native inception diagnostics ------------------------
_INCEPTION_DIAG_KEYS: frozenset[str] = frozenset(
    {
        "cap_usd", "currencies", "prev0_usd_current", "prev0_usd_balance_anchor",
        "first_nav_usd_current", "breach_ratio_current", "breach_ratio_current_with_cap",
        "breach_ratio_balance_anchor", "breach_ratio_balance_anchor_with_cap",
        "orphan_unvaluable",
    }
)
_INCEPTION_DIAG_NULLABLE_TOP: frozenset[str] = frozenset(
    {
        "prev0_usd_current", "prev0_usd_balance_anchor", "first_nav_usd_current",
        "breach_ratio_current", "breach_ratio_current_with_cap",
        "breach_ratio_balance_anchor", "breach_ratio_balance_anchor_with_cap",
    }
)
_INCEPTION_ROW_KEYS: frozenset[str] = frozenset(
    {
        "currency", "resid_native_current", "resid_native_balance_anchor", "mark0_usd",
        "throughput_native", "dust_rel_current", "dust_rel_balance_anchor",
    }
)
_INCEPTION_ROW_NULLABLE: frozenset[str] = frozenset(
    {"resid_native_balance_anchor", "dust_rel_current", "dust_rel_balance_anchor"}
)


def _refuse_non_finite(value: Any) -> None:
    """Walk a diagnostics record and refuse any non-finite number (JSONB cannot hold NaN/inf,
    and a poison value would fail the upsert and loop the derive)."""
    if isinstance(value, float) and not math.isfinite(value):
        raise NavReconstructionError(
            "key_inputs native_inception_diagnostics: non-finite amount — refusing to persist it"
        )
    if isinstance(value, Mapping):
        for item in value.values():
            _refuse_non_finite(item)
    elif isinstance(value, (list, tuple)):
        for item in value:
            _refuse_non_finite(item)


def _validated_inception_diagnostics(raw: Any) -> dict[str, Any]:
    """Strictly validate a diagnostics record: exactly the documented keys, every number a
    finite non-boolean, nulls only where a reading can be absent. Raises
    ``TypeError``/``ValueError`` and returns a plain-dict copy."""
    if not isinstance(raw, Mapping):
        raise TypeError("key_inputs native_inception_diagnostics: not an object")
    if set(raw) != _INCEPTION_DIAG_KEYS:
        raise ValueError("key_inputs native_inception_diagnostics: unexpected key set")
    out: dict[str, Any] = {}
    out["cap_usd"] = _strict_finite_number(raw["cap_usd"], "cap_usd")
    for key in sorted(_INCEPTION_DIAG_NULLABLE_TOP):
        value = raw[key]
        out[key] = None if value is None else _strict_finite_number(value, key)
    flag = raw["orphan_unvaluable"]
    if not isinstance(flag, bool):
        raise TypeError("key_inputs native_inception_diagnostics: orphan_unvaluable is not a boolean")
    out["orphan_unvaluable"] = flag
    rows = raw["currencies"]
    if not isinstance(rows, Sequence) or isinstance(rows, (str, bytes)):
        raise TypeError("key_inputs native_inception_diagnostics: currencies is not a list")
    out_rows: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, Mapping):
            raise TypeError("key_inputs native_inception_diagnostics: a currency is not an object")
        if set(row) != _INCEPTION_ROW_KEYS:
            raise ValueError("key_inputs native_inception_diagnostics: unexpected currency keys")
        ccy = row["currency"]
        if not isinstance(ccy, str) or not ccy:
            raise TypeError("key_inputs native_inception_diagnostics: bad currency")
        out_row: dict[str, Any] = {"currency": ccy}
        for key in sorted(_INCEPTION_ROW_KEYS - {"currency"}):
            value = row[key]
            if value is None:
                if key not in _INCEPTION_ROW_NULLABLE:
                    raise TypeError(f"key_inputs native_inception_diagnostics: {key} is null")
                out_row[key] = None
            else:
                out_row[key] = _strict_finite_number(value, key)
        out_rows.append(out_row)
    out["currencies"] = out_rows
    return out


def native_inception_diagnostics_payload(diag: Mapping[str, Any]) -> dict[str, Any]:
    """The ``key_inputs`` field ``native_inception_diagnostics`` (DERIBITWEDGE PR-1): the
    rolled pre-history residual per currency under today's wedge and a balance-anchored one,
    the inception-day mark, the native throughput, both day-0 capitals and four breach ratios.

    Refuses a non-finite value with ``NavReconstructionError`` before the upsert (an infinite
    breach is carried as null plus ``orphan_unvaluable``), and a malformed record with
    ``TypeError``/``ValueError``, like the neighbouring writers."""
    _refuse_non_finite(diag)
    return {"native_inception_diagnostics": _validated_inception_diagnostics(diag)}


def read_native_inception_diagnostics(payload: Mapping[str, Any]) -> dict[str, Any] | None:
    """The stored ``native_inception_diagnostics``; ``None`` for a row that predates it
    (absent or null) or that recorded ``native_inception_diagnostics_error`` instead. A
    present but malformed one raises ``TypeError``/``ValueError`` so the job disposes it as a
    corrupt input."""
    raw = payload.get("native_inception_diagnostics")
    if raw is None:
        return None
    return _validated_inception_diagnostics(raw)


def stitch_dropped_day_pnl(
    returns_links: Sequence[pd.Series],
    pnl_links: Sequence[Mapping[str, float]],
) -> dict[str, float]:
    """The dropped-day P&L of a stitched shared account, by the SAME ownership rule
    ``stitch_shared_account`` applies to flows: each member owns the days from its own
    first return day up to, not including, the next member's; the last member owns
    every day from its own first day on; the FIRST member also keeps its days before
    its first return day (the funding day is one). ``links`` are ordered as for
    ``stitch_shared_account`` (first return day, the counted member last). A day is
    taken from one member only, so a newer key that crawls back over an older key's
    days does not count its P&L twice."""
    firsts = [min(str(d) for d in series.index) for series in returns_links]
    out: dict[str, float] = {}
    for index, pnl in enumerate(pnl_links):
        own_first = firsts[index]
        next_first = firsts[index + 1] if index + 1 < len(firsts) else None
        for day, amount in pnl.items():
            if next_first is not None and day >= next_first:
                continue
            if index > 0 and day < own_first:
                continue
            out[day] = out.get(day, 0.0) + float(amount)
    return out


def _dropped_pnl_by_day(
    dropped_day_pnl: Mapping[str, float] | None, returns_by_day: Mapping[str, float]
) -> tuple[dict[str, float], int]:
    """The usable dropped-day P&L, and how many entries were not usable.

    An entry on a day that has a return row is not used: the return already says
    what the day did, and a P&L added to it would count the day twice. Counted, not
    silent. A non-finite amount is refused like a non-finite flow (D-15)."""
    usable: dict[str, float] = {}
    ignored = 0
    for day, amount in (dropped_day_pnl or {}).items():
        value = float(amount)
        if not math.isfinite(value):
            raise NavReconstructionError(
                "allocator equity replay: non-finite dropped-day P&L — refusing a "
                "data-quality NaN/inf amount"
            )
        if str(day) in returns_by_day:
            ignored += 1
            continue
        usable[str(day)] = value
    return usable, ignored


def _opening_flow_run(fbd: Mapping[str, float], first_return_day: str) -> list[str]:
    """The consecutive calendar days of flows ending the day BEFORE
    ``first_return_day``, oldest first (empty when that day carries no flow).
    Adjacency is by calendar day, so a one-day gap ends the run (D-13)."""
    run: list[str] = []
    day = date.fromisoformat(first_return_day) - timedelta(days=1)
    while day.isoformat() in fbd:
        run.append(day.isoformat())
        day -= timedelta(days=1)
    run.reverse()
    return run


def _assert_forward_agreement(
    series: pd.Series,
    r: Mapping[str, float],
    fbd: Mapping[str, float],
    days: Sequence[str],
    pnl: Mapping[str, float] | None = None,
) -> None:
    """DQ-02 construction self-check (``nav_twr.reconcile_flow_residual`` spirit):
    every adjacent pair of rolled levels must satisfy the FORWARD identity
    ``equity_t = equity_{t-1} * (1 + r_t) + F_t + P_t`` inside the band (``P_t`` the
    stored P&L of a dropped day, D-15; 0 elsewhere). Reddens ONLY on
    a roll-vs-identity code divergence, at the step where it happens — never on an
    economically wrong anchor (which shifts every level together).
    Counts/day-indices only.

    D-12 (167.1.2.2): the check is PER STEP, from the STORED previous level. It
    used to recompute ``equity_t`` by replaying forward from ``equity_0``, which
    multiplies ``equity_0``'s rounding by ``equity_0 * prod(1 + r) / equity_t``.
    After strong growth with the gains withdrawn and then a near-total withdrawal
    that factor passed 1e7 on PROD data, and a correct roll was refused (an exact
    rational replay from the same ``equity_0`` missed by the same order). The band
    is unchanged."""
    vals = series.to_numpy(dtype=float)
    for t in range(1, len(days)):
        fwd = (
            float(vals[t - 1]) * (1.0 + r.get(days[t], 0.0))
            + fbd.get(days[t], 0.0)
            + (pnl or {}).get(days[t], 0.0)
        )
        tol = _SELF_CHECK_ABS + _SELF_CHECK_REL * abs(float(vals[t]))
        if abs(fwd - float(vals[t])) > tol:
            raise NavReconstructionError(
                "allocator equity replay: forward/backward self-check diverged at "
                f"day-index {t} of {len(days)} — a roll-loop-vs-identity code "
                "divergence"
            )


def allocator_equity_curve(
    per_key_equity: Mapping[str, KeyEquity],
    seams: Sequence[Seam] | None = None,
    still_held: Collection[str] = (),
) -> AllocatorEquity:
    """Sum the anchored per-key $-equity curves over the UNION of their windows.

    A key with ``equity is None`` (no anchor) is DROPPED (never invented). The
    allocator curve spans the UNION of every surviving (anchored) key's day index;
    on each union day the portfolio $-equity is the SUM of each key's level that day.

    OWNERSHIP AT A ROTATION (Finding 1 — the discriminator is the seam list):
      * A key that is ROTATED OUT at a seam (it appears in some seam's
        ``prev_keys``) hands its capital to the NEXT block — ``build_allocator_ledger``
        already books that jump as an internal redeployment. So a rotated-out key
        STOPS contributing after its own last day: 0 thereafter, NEVER a stale
        carry-forward. Carrying it forward would DOUBLE-COUNT the redeployed capital
        (it would show as the prev key's level AND inside the next block).
      * A NON-rotated still-held key whose OWN window has ended keeps its last-known
        level CARRIED FORWARD (last-observation-carried-forward) — the WR-01 case: the
        allocator's live equity, which the ground-truth gate reconciles the terminal
        against, is the sum of every still-held key's last-known ``value_usd`` anchor,
        so the terminal MUST be ``Σ_{still-held k} anchor_k`` (rotated-out keys
        contribute 0 at the terminal), never a rolled-back intersection.

    The seam classification is taken from ``seams`` when supplied (pass the SAME list
    ``build_allocator_ledger`` consumed, for guaranteed curve/ledger agreement) or
    DERIVED internally from the anchored coverage windows otherwise — either way the
    ownership semantics match the ledger by construction. ``still_held`` names the keys the
    caller KNOWS are still in the book: one of them whose window ended before the next
    block began is silent, not rotated out, so its carry is a stale mark and never an
    unclassified rotation. A key contributes 0 on
    union days BEFORE its own window opens (not yet held); interior absent days inside
    a key's own window carry the prior level.

    WR-01: the OLD implementation summed only over the INTERSECTION of the anchored
    indices, silently dropping non-overlapping tails with ``degraded=False``. Now,
    whenever any surviving key's window is a strict SUBSET of the union, the result is
    flagged ``degraded=True``. The degraded-path ``flags`` carry: ``window_truncated``
    (bool), ``n_tail_days_carried`` (benign non-rotated stale-mark days),
    ``rotated_out_keys`` (benign classified rotations), ``unclassified_truncation_keys``
    (MEDIUM-6 — a coverage-detected rotation the passed seams did NOT classify; a
    BLOCKING signal), and ``dropped_keys``. The closed ``degrade_reasons`` set +
    ``is_trustworthy`` (C3) classify these benign-vs-blocking so a consumer can honor
    them without re-reading the dict. Every key unanchored -> ``None`` + honest-empty."""
    anchored = {
        k: ke.equity for k, ke in per_key_equity.items() if ke.equity is not None
    }
    dropped = sorted(k for k, ke in per_key_equity.items() if ke.equity is None)

    if not anchored:
        return AllocatorEquity(
            None,
            {
                "honest_empty": True,
                "reason": REASON_NO_ANCHORED_KEYS,
                "dropped_keys": dropped,
            },
            frozenset({DegradeReason.NO_ANCHORED_KEYS}),
        )

    # Rotation ownership: derive the seam classification from the anchored coverage
    # windows when the caller does not supply it, so the curve agrees with
    # ``build_allocator_ledger`` on which keys are redeployed vs still held.
    explicit_seams = seams is not None
    if seams is None:
        seams = segment_coverage(dict(anchored)).seams
    rotated_out: set[str] = set()
    for seam in seams:
        rotated_out.update(seam.prev_keys or ())

    # MEDIUM-6: a caller-passed seam list computed over a DIFFERENT key set silently
    # double-counts — a genuinely-rotated key absent from ``rotated_out`` is carried
    # forward (ffill) and summed on the next block, flagged BYTE-IDENTICALLY to a
    # benign stale mark. Guard the passed-seams path:
    #   (a) every seam-referenced key must be in ``anchored`` (a stray key means the
    #       seams were computed over a different set) -> fail loud;
    #   (b) cross-check against the internally-derived rotation: a key the coverage
    #       says rotates out but the passed seams did NOT classify is an UNCLASSIFIED
    #       truncation -> a DISTINCT non-benign flag token (not the benign carry).
    unclassified: set[str] = set()
    if explicit_seams:
        seam_keys: set[str] = set()
        for seam in seams:
            seam_keys.update(seam.prev_keys or ())
            seam_keys.update(seam.next_keys or ())
        stray = seam_keys - set(anchored)
        if stray:
            raise NavReconstructionError(
                f"allocator_equity_curve: passed seam(s) reference {len(stray)} "
                "key(s) absent from the anchored set — seams computed over a "
                "different key set (refusing a silent double-count)"
            )
        internal_rotated: set[str] = set()
        for seam in segment_coverage(dict(anchored)).seams:
            internal_rotated.update(seam.prev_keys or ())
        unclassified = internal_rotated - rotated_out - set(still_held)

    union_days = sorted({str(d) for s in anchored.values() for d in s.index})
    union_index = pd.Index(union_days)

    key_first: dict[str, str] = {}
    key_last: dict[str, str] = {}
    total = pd.Series(0.0, index=union_days, name="allocator_equity")
    last_day_levels: dict[str, float] = {}
    for k, series in anchored.items():
        day_map = {str(d): float(v) for d, v in series.items()}
        days_sorted = sorted(day_map)
        key_first[k] = days_sorted[0]
        key_last[k] = days_sorted[-1]
        # Reindex onto the union, carrying the last-known level forward across any
        # interior gap. 0 before the key opens (not yet part of the portfolio).
        contrib = pd.Series(day_map).reindex(union_days).ffill()
        if k in rotated_out:
            # Rotated OUT: real level within its window, 0 after its last day (the
            # capital is redeployed into the next block — no stale carry-forward).
            contrib = contrib.where(union_index <= key_last[k], 0.0)
        contrib = contrib.where(union_index >= key_first[k], 0.0).fillna(0.0)
        total = total.add(contrib, fill_value=0.0)
        # The unit's own contribution on the union's last day, from the same post-fillna array
        # the curve sums. Membership, not value: an emptied key at exactly 0.0 keeps its entry,
        # while a rotated-out unit that ended earlier has none.
        if key_last[k] >= union_days[-1] or k not in rotated_out:
            last_day_levels[k] = float(contrib.iloc[-1])

    # Benign stale marks are non-rotated AND non-unclassified keys carried past their
    # own last day (an unclassified key's carry is the MEDIUM-6 double-count — kept
    # OUT of the benign count so the two flag tokens stay distinct).
    n_tail_days_carried = sum(
        1
        for day in union_days
        for k in anchored
        if k not in rotated_out and k not in unclassified and day > key_last[k]
    )
    window_truncated = any(
        key_first[k] != union_days[0] or key_last[k] != union_days[-1]
        for k in anchored
    )
    rotated_out_present = sorted(rotated_out & set(anchored))

    # C3: the CLOSED reason set — BENIGN (window-truncation, stale-mark carry,
    # classified rotation) vs BLOCKING (a dropped key, an unclassified rotation).
    # ``is_trustworthy`` = no blocking reason, so a normal multi-key allocator with a
    # benign window-truncation stays trustworthy (the LOW-7 gate fix).
    reasons: set[DegradeReason] = set()
    if dropped:
        reasons.add(DegradeReason.DROPPED_KEY)
    if window_truncated:
        reasons.add(DegradeReason.WINDOW_TRUNCATED)
    if n_tail_days_carried:
        reasons.add(DegradeReason.STALE_MARK_CARRY)
    if rotated_out_present:
        reasons.add(DegradeReason.CLASSIFIED_ROTATION)
    if unclassified:
        reasons.add(DegradeReason.UNCLASSIFIED_ROTATION)

    return AllocatorEquity(
        total,
        {
            "degraded": bool(dropped) or window_truncated or bool(unclassified),
            "dropped_keys": dropped,
            "window_truncated": window_truncated,
            "n_tail_days_carried": n_tail_days_carried,
            "rotated_out_keys": rotated_out_present,
            # MEDIUM-6: a DISTINCT non-benign token — keys the coverage says rotate
            # out but the passed seams did not classify (a potential double-count),
            # never conflated with the benign n_tail_days_carried stale-mark carry.
            "unclassified_truncation_keys": sorted(unclassified),
            "n_keys": len(anchored),
        },
        frozenset(reasons),
        last_day_levels,
    )


# ── STITCH-05/06: the ONE unified cashflow ledger (real + synthetic seam) ─────
#
# Windowed stitching and cashflow accounting are ONE code path (the founder-locked
# STITCH contract). Real external flows AND the synthetic rotation-seam entries
# live in a SINGLE ordered, provenance-tagged ledger of ``ExternalFlow`` shape.
# That SAME ledger feeds both the $-replay (a seam is a $-step, not a return) and
# the Modified-Dietz / MWR scalar adapters — the KEPT ``portfolio_metrics``
# cashflow surface (which the unified backbone cannot reproduce) gets its FIRST
# production caller here. Per RESEARCH Open Question 3, the scalars are computed +
# tested but NOT display-wired this phase (thread-only STITCH-05 scope); the
# Phase 115.1 worker-side derivation is the consumer that surfaces them.
#
# L1 pin: seam synthetic flows apply ONLY at genuine rotation boundaries (the
# ``segment_coverage`` Seam list — disjoint covering sets). A concurrent-blend day
# NEVER receives a seam flow; it composes via the capital-weighted blend.

LEDGER_REAL = "real"
LEDGER_SEAM = "seam"


@dataclass(frozen=True)
class LedgerScalars:
    """The two KEPT ``portfolio_metrics`` scalars threaded from the unified ledger
    (C4). ``computable`` is False ONLY on the fail-loud unknown-magnitude ledger (a
    ``known=False`` seam) — this is DISTINCT from an ordinarily-uncomputable
    individual scalar (``mwr`` / ``dietz`` may still be ``None`` when the IRR / Dietz
    solve degenerates even though ``computable`` is True). Replaces the transposable
    ``(mwr, dietz)`` tuple that aliased the fail-loud path with the uncomputable one."""

    mwr: float | None
    dietz: float | None
    computable: bool


@dataclass(frozen=True)
class LedgerEntry:
    """One dated entry in the unified allocator cashflow ledger.

    ``flow`` is the ``ExternalFlow`` (deposit +, withdrawal −; a synthetic seam
    step carries the boundary equity jump). ``provenance`` is ``LEDGER_REAL`` for
    a genuine external flow or ``LEDGER_SEAM`` for a rotation-boundary synthetic
    entry. ``known`` is ``False`` ONLY for a seam whose magnitude is unknowable
    because a boundary segment is unanchored — the scalar adapters then fail loud
    (never a fabricated number) and the flow's ``usd_signed`` is ``nan``."""

    flow: ExternalFlow
    provenance: str
    known: bool = True


def build_allocator_ledger(
    real_flows_by_key: Mapping[str, Sequence[Any]],
    seams: Sequence[Seam],
    per_key_equity: Mapping[str, KeyEquity],
    returns_by_key: Mapping[str, pd.Series] | None = None,
) -> list[LedgerEntry]:
    """Build the ONE ordered, provenance-tagged allocator cashflow ledger.

    Real external flows (per key) enter tagged ``LEDGER_REAL``. Each rotation
    ``Seam`` becomes ONE synthetic ``LEDGER_SEAM`` entry dated on the next segment's
    first day, carrying the boundary equity JUMP — a deposit if capital grew across
    the handoff, a withdrawal if it shrank (STITCH-06).

    SEAM MAGNITUDE (Finding 3 — the module's own forward identity):
    ``next_eq`` is the next block's END-of-first-day level, so it ALREADY contains
    that day's return ``r_next`` on the redeployed capital. The convention-consistent
    synthetic flow is therefore ``F = next_eq − prev_eq·(1 + r_next)`` — the module
    identity ``equity_t = equity_{t-1}·(1 + r_t) + F_t`` solved for ``F`` at the seam.
    The naive ``next_eq − prev_eq`` folded ``prev_eq·r_next`` of first-day P&L on the
    redeployed capital INTO the flow, dropping it from performance (Dietz numerator).
    ``r_next`` is the next block's first-day return, capital-weighted across a
    multi-key incoming block (``_seam_next_first_return``); it needs
    ``returns_by_key`` (the per-key daily-return series). When a boundary segment is
    unanchored OR the next-side return is unavailable (no ``returns_by_key``) the
    magnitude is UNKNOWN: the entry is flagged ``known=False`` (``nan``) so the scalar
    adapters fail loud rather than fabricate a jump.

    Entries are sorted ascending by UTC day. This is the SINGLE construction site for
    the ledger — both the $-replay and the Dietz/MWR adapters read the returned list."""
    entries: list[LedgerEntry] = []

    for key in sorted(real_flows_by_key):
        for flow in real_flows_by_key[key]:
            entries.append(_ledger_entry(str(flow[0]), float(flow[1]), LEDGER_REAL))

    for seam in seams:
        # WR-04: resolve boundary equity by SUMMING the constituent keys' levels
        # (``seam.prev_keys`` / ``seam.next_keys``), NEVER the '+'-joined scalar
        # label. A single-key rotation is the 1-member sum; a concurrent-block
        # rotation now resolves.
        prev_eq = _boundary_equity_block(
            per_key_equity, seam.prev_keys, seam.prev_last_day
        )
        next_eq = _boundary_equity_block(
            per_key_equity, seam.next_keys, seam.next_first_day
        )
        r_next = _seam_next_first_return(
            returns_by_key, per_key_equity, seam, real_flows_by_key
        )
        if prev_eq is None or next_eq is None or r_next is None:
            # Magnitude unknown (an unanchored boundary or a missing next-side
            # return) — flag, never fabricate. usd_signed is nan; scalars refuse.
            entries.append(
                _ledger_entry(
                    seam.next_first_day, float("nan"), LEDGER_SEAM, known=False
                )
            )
        else:
            # Finding 3: forward-identity flow — strip the redeployed capital's
            # first-day return out of the synthetic flow (it is performance, not
            # cash movement).
            # F1 (Fable): ``next_eq`` ALREADY contains any REAL external flow dated the
            # seam day into a next-block member (each next key's replayed first-day
            # equity folds its own same-day flow in), and those flows are booked ONCE
            # as LEDGER_REAL above. Subtract them from the residual so the seam carries
            # ONLY the non-return, non-real-flow redeployment magnitude — never
            # double-booking a seam-day real deposit/withdrawal.
            seam_day_real = sum(
                float(flow[1])
                for k in seam.next_keys
                for flow in real_flows_by_key.get(k, [])
                if str(flow[0]) == seam.next_first_day
            )
            seam_usd = next_eq - prev_eq * (1.0 + r_next) - seam_day_real
            entries.append(
                _ledger_entry(seam.next_first_day, seam_usd, LEDGER_SEAM, known=True)
            )

    entries.sort(key=lambda e: e.flow.utc_day_iso)
    return entries


def _seam_next_first_return(
    returns_by_key: Mapping[str, pd.Series] | None,
    per_key_equity: Mapping[str, KeyEquity],
    seam: Seam,
    real_flows_by_key: Mapping[str, Sequence[Any]] | None = None,
) -> float | None:
    """The incoming (NEXT) block's first-day return on the seam day, weighted by each
    member's START capital (Finding 3). For a single-key rotation this is just that
    key's return on ``next_first_day``. Returns ``None`` if ``returns_by_key`` is absent
    or any next-side return / equity is missing (the seam magnitude is then unknown —
    never fabricated).

    F2 (Fable): the redeployed capital earns the START-capital-weighted return
    ``Σ sᵢ·rᵢ / Σ sᵢ``. G1 (Fable, F1+F2 composition): the member's END-of-day equity
    ``eqᵢ`` ALREADY contains any seam-day REAL flow ``fᵢ`` into it (the replay identity
    ``equity_t = equity_{t-1}(1+r)+F``), so the true start capital is
    ``sᵢ = (eqᵢ − fᵢ)/(1+rᵢ)`` — NOT ``eqᵢ/(1+rᵢ)``, which over-recovers by
    ``fᵢ/(1+rᵢ)`` and tilts the weight toward the flow-receiving member. Weighting by
    the end-of-day ``eqᵢ`` (or an un-stripped start capital) biases toward the winner
    and books a spurious synthetic flow on a pure (zero-cash) rotation. The
    ``1+rᵢ > 0`` denominator is guaranteed for an anchored key (replay refuses a
    ≤−100% day)."""
    if not returns_by_key:
        return None
    total_start = 0.0
    weighted = 0.0
    for n in seam.next_keys:
        eq = _boundary_equity(per_key_equity, n, seam.next_first_day)
        rser = returns_by_key.get(n)
        if eq is None or rser is None:
            return None
        rmap = {str(day): float(val) for day, val in rser.items()}
        r = rmap.get(str(seam.next_first_day))
        if r is None or (1.0 + r) <= 0.0:
            return None
        # G1: strip the member's seam-day real flow out of the END equity BEFORE
        # recovering start capital (``eqᵢ`` already folded it in).
        f_i = sum(
            float(flow[1])
            for flow in (real_flows_by_key or {}).get(n, [])
            if str(flow[0]) == seam.next_first_day
        )
        start_capital = (eq - f_i) / (1.0 + r)
        total_start += start_capital
        weighted += start_capital * r
    if total_start == 0.0:
        return None
    return weighted / total_start


def _ledger_entry(
    day: str, usd_signed: float, provenance: str, *, known: bool = True
) -> LedgerEntry:
    """The SOLE ledger-entry construction site (one-ledger invariant — the
    STITCH-05 grep pin asserts a single construction of the entry in the
    module; every real/seam entry funnels through here)."""
    # G2 (Fable): the LedgerEntry contract is ``nan usd_signed ⇔ known=False``. Enforce
    # it here (the sole construction site) so a non-finite magnitude on the known=True
    # path — e.g. a nan seam-day real flow summed into the seam residual — fails loud
    # into C4's fail-loud channel instead of laundering as ``computable=True,
    # dietz=None``. The known=False path legitimately carries ``nan`` (unknown seam).
    if known and not math.isfinite(float(usd_signed)):
        raise NavReconstructionError(
            "allocator ledger entry: non-finite usd_signed on a known=True entry — "
            "refusing a data-quality NaN/inf magnitude (contract: nan ⇔ known=False)"
        )
    return LedgerEntry(ExternalFlow(day, usd_signed), provenance, known)


def _boundary_equity_block(
    per_key_equity: Mapping[str, KeyEquity], keys: tuple[str, ...], day: str
) -> float | None:
    """The summed boundary $-equity of a (possibly multi-key) segment on ``day``:
    ``Σ_k _boundary_equity(k, day)`` over the segment's constituent ``keys`` (WR-04).

    A single-key rotation is the 1-member sum. A concurrent-block rotation sums the
    block members' levels — the keys live at that boundary. Returns ``None`` if ANY
    member is unanchored / absent that day (the WHOLE boundary magnitude is unknown;
    never a partial sum) or if ``keys`` is empty (no resolvable block)."""
    if not keys:
        return None
    total = 0.0
    for k in keys:
        lvl = _boundary_equity(per_key_equity, k, day)
        if lvl is None:
            return None
        total += lvl
    return total


def _boundary_equity(
    per_key_equity: Mapping[str, KeyEquity], key: str, day: str
) -> float | None:
    """The anchored $-equity of ``key`` on ``day``, or ``None`` when that key is
    unanchored (no $-series) or the day is absent — the caller flags the seam
    magnitude-unknown rather than inventing a boundary level."""
    ke = per_key_equity.get(key)
    if ke is None or ke.equity is None:
        return None
    series = ke.equity
    day = str(day)
    if day in {str(d) for d in series.index}:
        return float(series[day])
    return None


def mwr_and_dietz_from_ledger(
    ledger: Sequence[LedgerEntry],
    *,
    begin_value: float,
    end_value: float,
    period_start: str,
    period_days: int,
) -> LedgerScalars:
    """Thread the unified ledger through the KEPT ``portfolio_metrics`` scalars
    (STITCH-05) — the first production caller of ``compute_mwr`` /
    ``compute_modified_dietz``.

    Fails loud on an unknown-magnitude ledger: ANY ``known=False`` seam entry ->
    ``LedgerScalars(None, None, computable=False)`` (never a fabricated scalar; C4
    keeps this DISTINCT from an ordinarily-uncomputable scalar). Otherwise the
    adapter converts
    each ``ExternalFlow`` entry into the two dict shapes the KEPT helpers expect:

      * MWR (annualised IRR, investor perspective): a portfolio deposit is an
        investment OUT of the investor's pocket, so the sign FLIPS
        (``amount = −usd_signed``); the ``begin_value`` is prepended as the
        initial investment at ``period_start`` and ``end_value`` is the terminal
        inflow. WR-03: ONLY ``LEDGER_REAL`` (real-external) flows enter the
        IRR — a ``LEDGER_SEAM`` entry is the SAME capital redeployed from one key to
        the next (internal), NOT money entering/leaving the investor's pocket, and
        its magnitude is largely independent-anchor reconciliation noise; injecting
        it as an investor cash flow corrupts the IRR. Rotation seams are EXCLUDED.
      * Modified Dietz (portfolio perspective): ``amount = usd_signed`` directly
        (deposit +, withdrawal −, matching ``ExternalFlow``); ``day`` is the
        0-based offset from ``period_start``. Seam entries ARE kept here (both
        provenances): Modified-Dietz subtracts ΣF from the return NUMERATOR, so
        including the boundary jump REMOVES it from performance (the same reason
        TWR stays clean across a rotation) — the portfolio-perspective return is not
        credited/debited for an internal redeployment. This asymmetry with MWR is
        intentional: Dietz is portfolio-return-clean, MWR is investor-action-clean.

    Thread-only: the returned scalars are NOT display-wired this phase."""
    if any(not e.known for e in ledger):
        return LedgerScalars(None, None, computable=False)

    start = date.fromisoformat(str(period_start))
    end_date = (start + timedelta(days=int(period_days))).isoformat()

    # MEDIUM-4: an entry dated OUTSIDE [period_start, period_start + period_days] is a
    # CONSTRUCTION bug (a mis-dated seam/flow). ``compute_modified_dietz`` would
    # SILENTLY clamp the day offset (M-0695) — a pre-period entry launders to a
    # full-weight t=0 flow, a post-period entry to a zero-weight one — quietly
    # re-weighting the return. Fail loud instead (extending the known=False
    # fail-loud discipline). Bounds carry day-offset counts only (no USD).
    for e in ledger:
        offset = (date.fromisoformat(e.flow.utc_day_iso) - start).days
        if offset < 0 or offset > int(period_days):
            raise NavReconstructionError(
                f"allocator ledger entry dated {offset} day(s) from period_start is "
                f"outside [0, {int(period_days)}] — a mis-dated seam/flow (refusing "
                "the silent Modified-Dietz day clamp)"
            )

    # WR-03: MWR (investor IRR) sees ONLY real-external flows; synthetic rotation
    # seams are internal capital redeployment, never an investor action.
    mwr_flows: list[dict[str, Any]] = [
        {"date": period_start, "amount": -float(begin_value)}
    ]
    mwr_flows += [
        {"date": e.flow.utc_day_iso, "amount": -float(e.flow.usd_signed)}
        for e in ledger
        if e.provenance != LEDGER_SEAM
    ]
    # Finding 2: append the terminal value EXPLICITLY rather than relying on
    # compute_mwr's ``final_value>0 AND net_cf<0`` heuristic — for a
    # withdrawal-heavy ledger (net cash flow >= 0) that heuristic SILENTLY omits the
    # terminal and the IRR ignores ending wealth (identical MWR for every
    # end_value). Passing ``final_value=0.0`` makes the helper's own conditional
    # append a no-op, so the terminal is present exactly once.
    mwr_flows.append({"date": end_date, "amount": float(end_value)})
    mwr = compute_mwr(mwr_flows, final_value=0.0, end_date=end_date)

    dietz_flows: list[dict[str, Any]] = [
        {
            "amount": float(e.flow.usd_signed),
            "day": (date.fromisoformat(e.flow.utc_day_iso) - start).days,
        }
        for e in ledger
    ]
    dietz = compute_modified_dietz(
        float(begin_value), float(end_value), dietz_flows, int(period_days)
    )
    return LedgerScalars(mwr, dietz, computable=True)
