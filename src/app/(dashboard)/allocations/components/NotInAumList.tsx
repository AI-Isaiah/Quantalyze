import { DegradeLine } from "@/components/degrade/DegradeLine";
import { apiKeyLabelById } from "@/lib/api-key-label";
import {
  DUST_NAV_FLOOR_USD,
  type KeyOmission,
  type KeyOmissionReason,
  type NoCapitalExitedKey,
} from "@/lib/aum-breakdown";
import {
  departedHistoryInclusion,
  departedHistoryKeysOf,
  type DepartedHistoryReason,
} from "@/lib/departed-history";
import {
  degradeSegments,
  type DegradeId,
  type DegradeSegment,
} from "@/lib/degrade-warnings";
import type { FailingKeyExit, UnpricedNativeAccount } from "@/lib/queries";

/**
 * Phase 289 plan 08 (BAUM-03, EXPO-02; 288 S3 "Not in AUM"). Every key the allocation does not
 * count, named once with its reason, directly under S2 (or under the missing-data message when
 * S2 is not rendered), always expanded. One muted `<p>` per key, ordered by key label, each a
 * degrade-registry entry through `DegradeLine`. Static at first render, so it is not
 * `role="status"`. When no key is out of AUM it renders nothing: no eyebrow, no empty shell.
 *
 * It also holds the G7 move: the shipped whole-unpriced and failing-key lines render ONLY here
 * (their old mounts in `AllocationDashboardV2` are gone), so one fact prints once.
 *
 * ONE LINE PER KEY, by this precedence (interim, ruled in plan 289-13; 288 does not say which
 * line wins when a key qualifies twice):
 *   1. a key in AUM (`inAumKeyIds`: a key holding a terminal, or a S2 row for a key not priced
 *      on the latest day) has NO line, whatever else the compose says of it (orchestrator
 *      amendment, 2026-12-20: `failing_key_exits` and `no_capital_exited_keys` can name a key
 *      that also holds a terminal);
 *   2. a departed key (`disconnected_at` set), by its `departedHistoryInclusion` decision;
 *   3. `sync_status` revoked, then sign_in_failed;
 *   4. the compose's own record: a failing exit, a no-capital exit, a whole-unpriced key, then
 *      `key_omissions`.
 *
 * When `membershipUnknown` (AUM is shown but the terminal list could not be read whole, so
 * `inAumKeyIds` is empty and says nothing), rule 1 cannot be applied. The compose documents that
 * a departed, revoked or sign-in-failed key and the failing / no-capital exits CAN also hold a
 * terminal (`allocator_equity_compose.py`, `key_terminals` doc: a departed key whose end is the
 * curve's last day, or the only key, still sits in the last point). Those keys get NO line then,
 * because "its capital is not counted" could contradict the Total above. `key_omissions` (never
 * names a terminal holder) and whole-unpriced keys (out of the curve whole) cannot overlap, so
 * they print as usual.
 *
 * The label is `apiKeyLabelById` (the one S2 and S9 print), falling back to the entry's own
 * label for a key the list does not hold.
 */

/** The registry ids a departed key's decision can map to. */
type DepartedLineId =
  | "allocation.not-in-aum.disconnected"
  | "allocation.not-in-aum.history-unknown"
  | "allocation.not-in-aum.history-owner-excluded"
  | "allocation.not-in-aum.history-same-account"
  | "allocation.not-in-aum.history-no-returns"
  | "allocation.not-in-aum.history-same-account-pending";

/**
 * Every reason a departed key's decision can carry, and the S3 line it prints. `awaiting` is the
 * named set with no line yet (rendered as no line until ruled). 288 mapped nothing for
 * `no_returns` and `same_account_as_connected_key_pending` (UI-SPEC OI-10); the founder supplied
 * both lines on 2026-12-21 (plan 289-13, q1-copy), so no departed reason awaits now. Keyed by the
 * full union, so a reason added to `DepartedHistoryReason` fails to compile here until someone
 * decides it.
 */
const DEPARTED_LINE: Record<DepartedHistoryReason, DepartedLineId | "awaiting"> = {
  distinct_account: "allocation.not-in-aum.disconnected",
  latest_key_on_account: "allocation.not-in-aum.disconnected",
  owner_included: "allocation.not-in-aum.disconnected",
  account_unknown: "allocation.not-in-aum.history-unknown",
  owner_excluded: "allocation.not-in-aum.history-owner-excluded",
  same_account_as_connected_key: "allocation.not-in-aum.history-same-account",
  same_account_as_later_key: "allocation.not-in-aum.history-same-account",
  same_account_as_earlier_key: "allocation.not-in-aum.history-same-account",
  no_returns: "allocation.not-in-aum.history-no-returns",
  same_account_as_connected_key_pending: "allocation.not-in-aum.history-same-account-pending",
};

/**
 * What a `key_omissions` reason prints. `nonpositive` needs a `{day}` the omission does not carry:
 * founder ruling q2-backend (2026-12-21) holds it in the awaiting set until the backend writes
 * that day, then 288's no-capital line is used verbatim. No UI copy is invented for it.
 */
type OmissionLine =
  | "allocation.not-in-aum.dust"
  | "allocation.not-in-aum.unit"
  | "allocation.not-in-aum.balance-failed"
  | "allocation.not-in-aum.not-computable"
  | "allocation.unpriced-whole";

const OMISSION_LINE: Record<KeyOmissionReason, OmissionLine | "awaiting"> = {
  dust: "allocation.not-in-aum.dust",
  nonpositive: "awaiting",
  balance_error: "allocation.not-in-aum.balance-failed",
  nonfinite: "allocation.not-in-aum.not-computable",
  flow_drop: "allocation.not-in-aum.not-computable",
  native_unit: "allocation.not-in-aum.unit",
  native_unpriced: "allocation.unpriced-whole",
};

/**
 * The reasons a reachable decision or omission can carry that render NO line yet (plan 289-13:
 * the departed reasons were ruled, only the `nonpositive` omission still awaits the backend's
 * day): they are named here so a test can enumerate them, never a silent blank.
 * Derived from the two tables above, so the set cannot drift from the mapping.
 */
export const S3_AWAITING_RULING = {
  departed: (Object.keys(DEPARTED_LINE) as DepartedHistoryReason[]).filter(
    (r) => DEPARTED_LINE[r] === "awaiting",
  ),
  omission: (Object.keys(OMISSION_LINE) as KeyOmissionReason[]).filter(
    (r) => OMISSION_LINE[r] === "awaiting",
  ),
} as const;

/** Exposed for the enumeration test: the full mapping tables. */
export const S3_REASON_TABLES = { departed: DEPARTED_LINE, omission: OMISSION_LINE } as const;

/** The fields of a key the lines read. The identity columns feed the departed-history decision. */
export type NotInAumKey = {
  id: string;
  exchange: string;
  label: string;
  is_active?: boolean;
  sync_status: string | null;
  disconnected_at: string | null;
  account_currency?: string | null;
  history_inclusion?: string | null;
  venue_account_id?: string | null;
  venue_server?: string | null;
  account_shared_with_api_key_id?: string | null;
  account_share_kind?: string | null;
};

export type NotInAumInput = {
  apiKeys: ReadonlyArray<NotInAumKey>;
  /** Keys in AUM: every key of a trusted terminal list, and every S2 row. They get no line. */
  inAumKeyIds: ReadonlySet<string>;
  /**
   * AUM is shown but which keys hold a terminal is unknown (the list is unreadable), so
   * `inAumKeyIds` proves nothing. Keys that can hold a terminal then get no line.
   */
  membershipUnknown?: boolean;
  keyOmissions: ReadonlyArray<KeyOmission>;
  noCapitalExitedKeys: ReadonlyArray<NoCapitalExitedKey>;
  /** The exits the missing-data message does not already name (the caller filters). */
  failingKeyExits: ReadonlyArray<FailingKeyExit>;
  unpricedNativeAccounts: ReadonlyArray<UnpricedNativeAccount>;
  /** Each key's daily returns: the first and last day feed the departed-history decision. */
  perKeyReturnsByApiKeyId: Readonly<Record<string, ReadonlyArray<{ date: string }>>>;
};

export type NotInAumLine = {
  apiKeyId: string;
  label: string;
  id: DegradeId;
  segments: DegradeSegment[];
};

/** The UTC day of a stamp, as ISO `YYYY-MM-DD`; an unreadable stamp is passed through (it prints `—`). */
function utcDayOf(stamp: string): string {
  const parsed = new Date(stamp);
  return Number.isNaN(parsed.getTime()) ? stamp : parsed.toISOString().slice(0, 10);
}

/**
 * The S3 lines: at most one per key, sorted by label then key id. Pure; the component prints
 * what this returns.
 */
export function notInAumLines(input: NotInAumInput): NotInAumLine[] {
  const {
    apiKeys,
    inAumKeyIds,
    membershipUnknown = false,
    keyOmissions,
    noCapitalExitedKeys,
    failingKeyExits,
    unpricedNativeAccounts,
    perKeyReturnsByApiKeyId,
  } = input;
  const labels = apiKeyLabelById(apiKeys);
  const keyById = new Map(apiKeys.map((k) => [k.id, k]));
  const historyKeys = departedHistoryKeysOf(apiKeys, perKeyReturnsByApiKeyId);
  const failing = new Map(failingKeyExits.map((e) => [e.apiKeyId, e]));
  const noCapital = new Map(noCapitalExitedKeys.map((e) => [e.apiKeyId, e]));
  const whole = new Map(
    unpricedNativeAccounts.filter((a) => a.kind === "whole").map((a) => [a.apiKeyId, a]),
  );
  const omitted = new Map(keyOmissions.map((e) => [e.apiKeyId, e]));

  const candidates = new Set<string>([
    ...apiKeys
      .filter((k) => k.disconnected_at != null || k.sync_status === "revoked" || k.sync_status === "sign_in_failed")
      .map((k) => k.id),
    ...failing.keys(),
    ...noCapital.keys(),
    ...whole.keys(),
    ...omitted.keys(),
  ]);

  const lines: NotInAumLine[] = [];
  for (const id of candidates) {
    if (inAumKeyIds.has(id)) continue;
    if (membershipUnknown && mayHoldTerminal(id)) continue;
    const label = labels.get(id) ?? failing.get(id)?.label ?? whole.get(id)?.label;
    if (label === undefined) continue;
    const line = lineFor(id, label);
    if (line !== null) lines.push({ apiKeyId: id, label, ...line });
  }
  return lines.sort(
    (a, b) => a.label.localeCompare(b.label) || (a.apiKeyId < b.apiKeyId ? -1 : a.apiKeyId > b.apiKeyId ? 1 : 0),
  );

  /** The keys the compose lets hold a terminal while also named by a status or an exit list. */
  function mayHoldTerminal(id: string): boolean {
    const k = keyById.get(id);
    return (
      failing.has(id) ||
      noCapital.has(id) ||
      (k !== undefined &&
        (k.disconnected_at != null || k.sync_status === "revoked" || k.sync_status === "sign_in_failed"))
    );
  }

  function lineFor(id: string, label: string): { id: DegradeId; segments: DegradeSegment[] } | null {
    const key = keyById.get(id);

    // 2. A departed key: its decision, or no line at all while its reason awaits a ruling.
    if (key !== undefined && key.disconnected_at != null) {
      const historyKey = historyKeys.find((k) => k.id === id);
      if (historyKey === undefined) return null;
      const lineId = DEPARTED_LINE[departedHistoryInclusion(historyKey, historyKeys).reason];
      if (lineId === "awaiting") return null;
      const day = utcDayOf(key.disconnected_at);
      if (lineId === "allocation.not-in-aum.disconnected") {
        return { id: lineId, segments: degradeSegments(lineId, { label, day }) };
      }
      // Only the `disconnected` arm of `{disconnected|deleted}` is reachable in 289 (294 owns `deleted`).
      return { id: lineId, segments: degradeSegments(lineId, { label, day, verb: "disconnected" }) };
    }

    // 3. The key's own sync status.
    if (key?.sync_status === "revoked") {
      return { id: "allocation.not-in-aum.revoked", segments: degradeSegments("allocation.not-in-aum.revoked", { label }) };
    }
    if (key?.sync_status === "sign_in_failed") {
      return {
        id: "allocation.not-in-aum.sign-in-failed",
        segments: degradeSegments("allocation.not-in-aum.sign-in-failed", { label }),
      };
    }

    // 4. The compose's own record. The moved lines are the shipped entries, one label each.
    const exit = failing.get(id);
    if (exit !== undefined) {
      if (exit.day === null) {
        return {
          id: "allocation.failing-key-undated",
          segments: degradeSegments("allocation.failing-key-undated", { labels: [label] }),
        };
      }
      return exit.reason === "sync_failing"
        ? {
            id: "allocation.failing-key-sync-failing",
            segments: degradeSegments("allocation.failing-key-sync-failing", { labels: [label], day: exit.day }),
          }
        : {
            id: "allocation.failing-key-read-incomplete",
            segments: degradeSegments("allocation.failing-key-read-incomplete", { labels: [label], day: exit.day }),
          };
    }
    const noCap = noCapital.get(id);
    if (noCap !== undefined) {
      return {
        id: "allocation.not-in-aum.no-capital",
        segments: degradeSegments("allocation.not-in-aum.no-capital", { label, day: noCap.day }),
      };
    }
    if (whole.has(id)) return wholeLine(label);
    const omission = omitted.get(id);
    if (omission === undefined) return null;
    const lineId = OMISSION_LINE[omission.reason];
    switch (lineId) {
      case "awaiting":
        return null;
      case "allocation.not-in-aum.dust":
        return { id: lineId, segments: degradeSegments(lineId, { label, thresholdUsd: DUST_NAV_FLOOR_USD }) };
      case "allocation.not-in-aum.unit": {
        const unit = key?.account_currency?.trim();
        // A unit the key list does not carry cannot be printed; the honest line that needs none.
        return unit
          ? { id: lineId, segments: degradeSegments(lineId, { label, unit }) }
          : {
              id: "allocation.not-in-aum.not-computable",
              segments: degradeSegments("allocation.not-in-aum.not-computable", { label }),
            };
      }
      case "allocation.not-in-aum.balance-failed":
      case "allocation.not-in-aum.not-computable":
        return { id: lineId, segments: degradeSegments(lineId, { label }) };
      case "allocation.unpriced-whole":
        return wholeLine(label);
    }
  }
}

/** The shipped whole-unpriced sentence for one key (`also: false`: it never follows a dated sentence here). */
function wholeLine(label: string): { id: DegradeId; segments: DegradeSegment[] } {
  return {
    id: "allocation.unpriced-whole",
    segments: degradeSegments("allocation.unpriced-whole", { labels: [label], also: false }),
  };
}

export function NotInAumList(props: NotInAumInput) {
  const lines = notInAumLines(props);
  if (lines.length === 0) return null;
  return (
    <section data-testid="aum-not-in-aum" className="mt-6 px-1">
      <p className="text-micro font-mono font-semibold uppercase tracking-[0.18em] text-text-muted">
        Not in AUM
      </p>
      <div className="mt-2 space-y-2">
        {lines.map((line) => (
          <DegradeLine
            key={line.apiKeyId}
            element="p"
            id={line.id}
            segments={line.segments}
            className="max-w-prose text-sm text-text-secondary"
          />
        ))}
      </div>
    </section>
  );
}
