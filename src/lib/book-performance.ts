import { captureToSentry } from "@/lib/sentry-capture";

/**
 * Phase 293 (BOOKPERF), PERF-01 and PERF-02 - the two fields the allocator-equity compose
 * stores beside the curve, and the defensive readers the app reads them through.
 *
 *  - `key_contributions` (PERF-01, 288 section S2): the per-key YTD contribution list the
 *    book's YTD TWR is the sum of. Present on EVERY payload the 293 compose writes, `[]`
 *    when the YTD window could not be linked, departed keys included.
 *  - `return_legs` (PERF-02): every key id that carried any day of the book's return. The
 *    risk clock (365 if any leg is crypto, else 252) is chosen from it, so a roster id is
 *    NEVER dropped because the viewer does not own it: dropping one could move a book from
 *    the 365 clock to the 252 clock with no visible sign.
 *
 * The payload is worker-written JSONB and untrusted here. Three readings stay apart for the
 * contributions: field absent (a row written before 293, or not a trustworthy version 2
 * payload) is `null`; present and valid is the entries; present but empty, not an array, or
 * holding one malformed or repeated entry is `[]`. A malformed list never becomes a number,
 * and never a partial list (the Total would then disagree with the YTD TWR).
 *
 * Every report names counts only (T-186-20, T-115-05): no key id, amount or day.
 *
 * The names below are pinned to the Python writer by
 * `src/__tests__/book-performance-literal-pin.test.ts`.
 */

export const KEY_CONTRIBUTIONS_FIELD = "key_contributions";
export const RETURN_LEGS_FIELD = "return_legs";
export const KEY_CONTRIBUTION_ENTRY_KEYS = ["api_key_id", "contribution_ytd"] as const;

export type KeyContribution = { apiKeyId: string; contributionYtd: number };

function trustworthyRecord(derivedPayload: unknown): Record<string, unknown> | null {
  if (derivedPayload === null || typeof derivedPayload !== "object") return null;
  const record = derivedPayload as Record<string, unknown>;
  if (record.version !== 2 || record.is_trustworthy !== true) return null;
  return record;
}

function report(reader: string, what: string, received: number, kept: number): void {
  const message = `[book-performance.${reader}] ${what}: received ${received}, kept ${kept}`;
  console.error(message);
  captureToSentry(new Error(message), { tags: { op: reader }, level: "warning" });
}

/**
 * The per-key YTD contributions of the stored curve. `null`: the payload is not a
 * trustworthy version 2 object or carries no such field. `[]`: the field is present but
 * empty, not an array, or any entry is malformed or repeats an id (reported once, counts
 * only). Otherwise the entries, in stored order.
 */
export function readKeyContributions(derivedPayload: unknown): KeyContribution[] | null {
  const record = trustworthyRecord(derivedPayload);
  if (record === null) return null;
  const raw = record[KEY_CONTRIBUTIONS_FIELD];
  if (raw === undefined) return null;
  if (!Array.isArray(raw)) {
    report("readKeyContributions", "the stored contribution list is not a list", 0, 0);
    return [];
  }
  const seen = new Set<string>();
  const out: KeyContribution[] = [];
  let clean = true;
  for (const entry of raw) {
    if (entry === null || typeof entry !== "object") {
      clean = false;
      continue;
    }
    const { api_key_id: id, contribution_ytd: amount } = entry as Record<string, unknown>;
    if (typeof id !== "string" || id === "" || typeof amount !== "number" || !Number.isFinite(amount)) {
      clean = false;
      continue;
    }
    if (seen.has(id)) {
      clean = false;
      continue;
    }
    seen.add(id);
    out.push({ apiKeyId: id, contributionYtd: amount });
  }
  if (!clean) {
    report("readKeyContributions", "the stored contribution list could not all be read", raw.length, out.length);
    return [];
  }
  return out;
}

/**
 * The leg roster of the stored curve, exactly as stored: every well-formed id, unknown or
 * unowned ones included. `null`: not a trustworthy version 2 payload, the field is absent,
 * or it is not a list of non-empty strings (reported once, counts only). The caller reads
 * `null` as crypto, never 252.
 */
export function readReturnLegs(derivedPayload: unknown): string[] | null {
  const record = trustworthyRecord(derivedPayload);
  if (record === null) return null;
  const raw = record[RETURN_LEGS_FIELD];
  if (raw === undefined) return null;
  if (!Array.isArray(raw)) {
    report("readReturnLegs", "the stored leg roster is not a list", 0, 0);
    return null;
  }
  const out = raw.filter((id): id is string => typeof id === "string" && id !== "");
  if (out.length < raw.length) {
    report("readReturnLegs", "the stored leg roster could not all be read", raw.length, out.length);
    return null;
  }
  return out;
}
