import { DegradeLine } from "@/components/degrade/DegradeLine";
import { apiKeyLabelById } from "@/lib/api-key-label";
import {
  DUST_NAV_FLOOR_USD,
  type KeyOmission,
  type KeyOmissionReason,
  type NoCapitalExitedKey,
  type NotValuedReason,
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
import { cn } from "@/lib/utils";

/**
 * Phase 289 plan 08 (BAUM-03, EXPO-02; 288 S3 "Not in AUM"). Every key the allocation does not
 * count, named once with its reason, directly under S2 (or under the missing-data message when
 * S2 is not rendered). One muted `<p>` per key, ordered by key label, each a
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
 *      that also holds a terminal). One exception (302, founder ruling 2026-12-30): an account that
 *      left at zero is named with its day although its $0 row is still in S2;
 *   2. a departed key (`disconnected_at` set), by its `departedHistoryInclusion` decision;
 *   3. `sync_status` revoked, then sign_in_failed;
 *   4. the compose's own record: a failing exit, a no-capital exit, a whole-unpriced key, then
 *      `key_omissions`.
 *
 * When `membershipUnknownAsOf` is set (AUM is shown, dated on that curve day, but the terminal
 * list could not be read whole, so `inAumKeyIds` is empty and says nothing), rule 1 cannot be
 * applied from the list. The compose documents that a departed, revoked or sign-in-failed key and
 * the failing / no-capital exits CAN also hold a terminal (`allocator_equity_compose.py`,
 * `key_terminals` doc), and "its capital is not counted" under a Total that counts it would
 * contradict that Total. So a key gets NO line then, unless the SAME stored row proves it holds
 * no terminal (plan 289-13 Task 4; review rounds 2 and 3, R2-WR-01, R3-WR-01, SR3-M1, SR3-M2):
 *   - a `key_omissions` or whole-unpriced key (the compose names no terminal holder in either);
 *   - a failing exit with `day: null` (the job names only a key with no return day), or a dated
 *     `sync_failing` exit before the curve's last day (an unmarked key is departed, and a
 *     departed key that ends before the curve's last day has no last-day level);
 *   - a no-capital exit before the curve's last day (the same mechanism);
 *   - a departed key whose history decision EXCLUDES it (the compose does not compose it, so it
 *     has no level; the `disconnected` line, whose history is included, stays silenced because
 *     such a key can end on the last day).
 * Not provable, so silenced: a dated `read_incomplete` exit (the compose carries the key, so it
 * holds a terminal), an exit or no-capital exit ON the curve's last day, and a revoked,
 * sign-in-failed or included-departed key with no proof. A proof wins over the key's own
 * status: a revoked key also in `key_omissions` prints its revoked line (true: it holds none).
 *
 * The label is `apiKeyLabelById` (the one S2 and S9 print), falling back to the entry's own
 * label for a key the list does not hold.
 */

/** The registry ids a departed key's decision can map to. */
type DepartedLineId =
  | "allocation.not-in-aum.disconnected"
  | "allocation.not-in-aum.deleted"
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
 * What a `key_omissions` reason prints. `nonpositive` prints 288's no-capital line with the day the
 * compose wrote (Phase 302, founder ruling q2-backend), and the undated line when it is null.
 */
type OmissionLine =
  | "allocation.not-in-aum.dust"
  | "allocation.not-in-aum.too-short"
  | "allocation.not-in-aum.not-valued"
  | "allocation.not-in-aum.not-read"
  | "allocation.not-in-aum.no-capital"
  | "allocation.not-in-aum.unit"
  | "allocation.not-in-aum.balance-failed"
  | "allocation.not-in-aum.not-computable"
  | "allocation.unpriced-whole";

/** 293: the reason a new account could not be valued, in the reader's words. */
const NOT_VALUED_CLAUSE: Record<NotValuedReason, string> = {
  wallet_basis_mismatch: "it holds coins our figures do not count",
  wallet_unpriced: "we have no price for a coin it holds",
  option_value_unverified: "it holds options we cannot value",
  account_mode_unsupported: "we could not confirm that it is a Bybit Unified Trading Account 2.0",
  isolated_margin_unsupported: "it uses isolated margin, which we cannot value",
  borrow_present: "it has borrowed funds, which we cannot value",
  uta_wallet_mismatch: "the total Bybit reports differs from our own count of its coins",
  positions_unreadable: "we could not read its open positions",
  upnl_unreadable: "we could not read its open profit",
  option_value_unreadable: "we could not read its options",
  uta_totals_unreadable: "we could not read its totals",
  balance_unread: "we could not read its balance",
};

const OMISSION_LINE: Record<KeyOmissionReason, OmissionLine | "awaiting"> = {
  dust: "allocation.not-in-aum.dust",
  too_short: "allocation.not-in-aum.too-short",
  nonpositive: "allocation.not-in-aum.no-capital",
  balance_error: "allocation.not-in-aum.balance-failed",
  nonfinite: "allocation.not-in-aum.not-computable",
  flow_drop: "allocation.not-in-aum.not-computable",
  native_unit: "allocation.not-in-aum.unit",
  native_unpriced: "allocation.unpriced-whole",
  wallet_basis_mismatch: "allocation.not-in-aum.not-valued",
  wallet_unpriced: "allocation.not-in-aum.not-valued",
  option_value_unverified: "allocation.not-in-aum.not-valued",
  account_mode_unsupported: "allocation.not-in-aum.not-valued",
  isolated_margin_unsupported: "allocation.not-in-aum.not-valued",
  borrow_present: "allocation.not-in-aum.not-valued",
  uta_wallet_mismatch: "allocation.not-in-aum.not-valued",
  positions_unreadable: "allocation.not-in-aum.not-read",
  upnl_unreadable: "allocation.not-in-aum.not-read",
  option_value_unreadable: "allocation.not-in-aum.not-read",
  uta_totals_unreadable: "allocation.not-in-aum.not-read",
  balance_unread: "allocation.not-in-aum.not-read",
};

/**
 * The reasons a reachable decision or omission can carry that render NO line yet. Empty since Phase
 * 302 gave the `nonpositive` omission its day. A reason added without a line is named here, so a
 * test can enumerate it, never a silent blank.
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
  deleted_at?: string | null;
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
   * AUM is shown, dated on this curve day (`aum.asOfDay`), but which keys hold a terminal is
   * unknown (the list is unreadable or predates 289), so `inAumKeyIds` proves nothing. A key
   * the same stored row cannot rule out of the terminals then gets no line. `null` (or absent):
   * membership is known, or AUM is not shown.
   */
  membershipUnknownAsOf?: string | null;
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
    membershipUnknownAsOf = null,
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
    if (inAumKeyIds.has(id) && noCapital.get(id)?.reason !== "nonpositive") continue;
    if (membershipUnknownAsOf !== null && mayHoldTerminal(id, membershipUnknownAsOf)) continue;
    const label = labels.get(id) ?? failing.get(id)?.label ?? whole.get(id)?.label;
    if (label === undefined) continue;
    const line = lineFor(id, label);
    if (line !== null) lines.push({ apiKeyId: id, label, ...line });
  }
  return lines.sort(
    (a, b) => a.label.localeCompare(b.label) || (a.apiKeyId < b.apiKeyId ? -1 : a.apiKeyId > b.apiKeyId ? 1 : 0),
  );

  /**
   * Whether the stored row leaves open that this key holds a terminal. False only on a proof
   * from the same row as the curve (see the file header); everything else a key can be named
   * by (an exit on or after the curve's last day, a dated read_incomplete exit, a revoked,
   * sign-in-failed or included-departed key) stays open.
   */
  function mayHoldTerminal(id: string, curveLastDay: string): boolean {
    if (omitted.has(id) || whole.has(id)) return false;
    const exit = failing.get(id);
    if (
      exit !== undefined &&
      (exit.day === null || (exit.reason === "sync_failing" && exit.day < curveLastDay))
    ) {
      return false;
    }
    const noCap = noCapital.get(id);
    if (noCap !== undefined && noCap.day < curveLastDay) return false;
    const k = keyById.get(id);
    if (k !== undefined && k.disconnected_at != null) {
      const historyKey = historyKeys.find((h) => h.id === id);
      if (historyKey !== undefined && !departedHistoryInclusion(historyKey, historyKeys).included) {
        return false;
      }
    }
    return (
      exit !== undefined ||
      noCap !== undefined ||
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
      // A deleted key keeps its `disconnected_at`, but it has no Reconnect button.
      const deleted = key.deleted_at != null;
      const day = utcDayOf(key.deleted_at ?? key.disconnected_at);
      if (lineId === "allocation.not-in-aum.disconnected") {
        const id = deleted ? "allocation.not-in-aum.deleted" : lineId;
        return { id, segments: degradeSegments(id, { label, day }) };
      }
      const verb = deleted ? "deleted" : "disconnected";
      return { id: lineId, segments: degradeSegments(lineId, { label, day, verb }) };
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
      // A dust account still holds up to the threshold, so "zero or below" would be false.
      if (noCap.reason === "dust") return dustLine(label);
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
        return dustLine(label);
      case "allocation.not-in-aum.no-capital":
        return omission.day
          ? { id: lineId, segments: degradeSegments(lineId, { label, day: omission.day }) }
          : {
              id: "allocation.not-in-aum.no-capital-undated",
              segments: degradeSegments("allocation.not-in-aum.no-capital-undated", { label }),
            };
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
      case "allocation.not-in-aum.not-valued":
      case "allocation.not-in-aum.not-read":
        return {
          id: lineId,
          segments: degradeSegments(lineId, {
            label,
            because: NOT_VALUED_CLAUSE[omission.reason as NotValuedReason],
          }),
        };
      case "allocation.not-in-aum.too-short":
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

function dustLine(label: string): { id: DegradeId; segments: DegradeSegment[] } {
  return {
    id: "allocation.not-in-aum.dust",
    segments: degradeSegments("allocation.not-in-aum.dust", { label, thresholdUsd: DUST_NAV_FLOOR_USD }),
  };
}

/**
 * Design build step 6: one line under the "AUM by strategy" rows, in the same box. Several
 * accounts fold into one line; `ownBox` is for the state without that table, where the reasons
 * are all there is to read, so they stand open.
 */
export function NotInAumList({ ownBox = false, ...input }: NotInAumInput & { ownBox?: boolean }) {
  const lines = notInAumLines(input);
  if (lines.length === 0) return null;
  const sentences = lines.map((line) => (
    <DegradeLine
      key={line.apiKeyId}
      element="p"
      id={line.id}
      segments={line.segments}
      className="max-w-prose"
    />
  ));
  return (
    <section
      data-testid="aum-not-in-aum"
      className={cn(
        "border-border px-4 py-3 text-explanation text-text-secondary",
        ownBox ? "mb-3.5 border bg-surface" : "border-t",
      )}
    >
      {lines.length === 1 ? (
        <div className="flex flex-wrap items-baseline gap-x-3">
          <p className="text-small font-semibold text-text-primary">Not in AUM</p>
          {sentences}
        </div>
      ) : (
        <details open={ownBox}>
          <summary className="cursor-pointer text-small font-semibold text-text-primary">
            Not in AUM: {lines.length} accounts
          </summary>
          <div className="mt-2 space-y-2">{sentences}</div>
        </details>
      )}
    </section>
  );
}
