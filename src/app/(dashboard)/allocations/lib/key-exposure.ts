/**
 * Phase 292 plan 05 (EXPO-01): the rows of the Exposure-by-key table.
 *
 * Each row is the per-key split of the combined Exposure card: the SAME
 * `exposureSnapshotFromHoldings` rule, run over that key's rows alone. Because
 * the card's snapshot groups by (key, type, venue, symbol, side) and never
 * merges two keys (170.4 D-08), the column sums over the rows equal the card's
 * figures by construction, and a test pins it with integer dollars.
 *
 * WHICH KEYS GET A ROW (CONTEXT "Per-key table rows"). The live keys of the
 * allocation that either hold rows in `holdingsSummary`, or that the reader says
 * were read with no positions (`emptyReadKeyIds`). A departed key has no row. A
 * key absent from `apiKeys` still gets its row when it holds rows, so the
 * columns still sum to the card; its label is null, never its id.
 *
 * `$0` versus `—` (CONTEXT "$0 or —"): an empty-read key is `read: "empty"` and
 * its exposure cells are 0; a key with no reading has no row until the Capital
 * plan joins S2 rows. Cash is `null` (`—`) when the key has no cash row, as on
 * the card.
 *
 * Pure and client-safe: payload types come in TYPE-ONLY, no Supabase client.
 */

import { apiKeyLabelById } from "@/lib/api-key-label";
import { isLiveKey } from "@/lib/departed-history";
import type { ExposureSnapshot } from "@/lib/portfolio-exposure";
import {
  exposureSnapshotFromHoldings,
  longShortOf,
  type ExposureHoldingRow,
} from "./exposure-snapshot";

/** A key as this builder reads it (a subset of the payload's `apiKeys`). */
export interface KeyExposureKey {
  id: string;
  exchange: string;
  label: string | null;
  is_active: boolean;
  sync_status: string | null;
  disconnected_at: string | null;
}

export interface KeyExposureRow {
  apiKeyId: string;
  /** `{Exchange} — {nickname}` (`apiKeyLabelById`), null for a key absent from `apiKeys`. */
  label: string | null;
  venue: string;
  gross: number;
  net: number;
  long: number;
  short: number;
  /** null when the key has no cash row: the table prints `—`, as the card does. */
  cash: number | null;
  /** "empty": the reader says the key was read with no positions (`$0`). */
  read: "rows" | "empty";
}

export function keyExposureRows({
  holdings,
  apiKeys,
  emptyReadKeyIds,
}: {
  holdings: ReadonlyArray<ExposureHoldingRow>;
  apiKeys: ReadonlyArray<KeyExposureKey>;
  emptyReadKeyIds: ReadonlyArray<string>;
}): KeyExposureRow[] {
  const keysById = new Map(apiKeys.map((k) => [k.id, k]));
  const labels = apiKeyLabelById(
    apiKeys.map((k) => ({ id: k.id, exchange: k.exchange, label: k.label ?? "" })),
  );
  // A key absent from `apiKeys` is not departed (292-04): it stays, label null.
  const isCounted = (keyId: string): boolean => {
    const key = keysById.get(keyId);
    return key === undefined || isLiveKey(key);
  };

  const byKey = new Map<string, ExposureHoldingRow[]>();
  for (const h of holdings) {
    if (!isCounted(h.api_key_id)) continue;
    const group = byKey.get(h.api_key_id);
    if (group === undefined) byKey.set(h.api_key_id, [h]);
    else group.push(h);
  }

  const rows: KeyExposureRow[] = [];
  for (const [apiKeyId, group] of byKey) {
    const snapshot = exposureSnapshotFromHoldings(group);
    if (snapshot === null) continue;
    const { long, short } = longShortOf(snapshot);
    rows.push({
      apiKeyId,
      label: labels.get(apiKeyId) ?? null,
      venue: group[0].venue,
      gross: snapshot.totalGrossUsd,
      net: snapshot.totalNetUsd,
      long,
      short,
      cash: snapshot.cashUsd,
      read: "rows",
    });
  }
  for (const apiKeyId of new Set(emptyReadKeyIds)) {
    const key = keysById.get(apiKeyId);
    // Only a key we can name: an empty-read id with no `apiKeys` entry has no
    // venue to print and is not shown. Departed and already-listed keys too.
    if (key === undefined || !isLiveKey(key) || byKey.has(apiKeyId)) continue;
    rows.push({
      apiKeyId,
      label: labels.get(apiKeyId) ?? null,
      venue: key.exchange,
      gross: 0,
      net: 0,
      long: 0,
      short: 0,
      cash: null,
      read: "empty",
    });
  }

  return rows.sort(compareRows);
}

/**
 * OI-2: by key label ascending until the Capital plan; a null-label row after
 * every labelled row; then by `api_key_id`, so the order is deterministic.
 */
function compareRows(a: KeyExposureRow, b: KeyExposureRow): number {
  if (a.label !== null && b.label !== null) {
    const byLabel = a.label.localeCompare(b.label, "en");
    if (byLabel !== 0) return byLabel;
  } else if (a.label !== null) {
    return -1;
  } else if (b.label !== null) {
    return 1;
  }
  return a.apiKeyId < b.apiKeyId ? -1 : a.apiKeyId > b.apiKeyId ? 1 : 0;
}

/**
 * The Total row of the table: the combined card's OWN figures (`totalGrossUsd`,
 * `totalNetUsd`, `longShortOf`, `cashUsd`), never a re-sum of the rows. A null
 * snapshot (every row an empty-read key, or no rows) is a book read with zero
 * positions: `$0` for the four exposure figures, and `null` (`—`) for Cash,
 * which no row was read for.
 */
export function keyExposureTotals(snapshot: ExposureSnapshot | null): {
  gross: number;
  net: number;
  long: number;
  short: number;
  cash: number | null;
} {
  if (snapshot === null) return { gross: 0, net: 0, long: 0, short: 0, cash: null };
  const { long, short } = longShortOf(snapshot);
  return {
    gross: snapshot.totalGrossUsd,
    net: snapshot.totalNetUsd,
    long,
    short,
    cash: snapshot.cashUsd,
  };
}
