/**
 * Phase 150 / Plan 150-02 — the shared dollar validator and the shared USD
 * formatter. Both bodies were MOVED here verbatim, not rewritten:
 *
 *   - `isValidDollar` came from `src/app/api/strategies/finalize-wizard/route.ts`
 *     (the aum / max_capacity guard). It was route-local, so Phase 150's
 *     allocation route would otherwise have minted a SECOND dollar validator.
 *   - `formatUsd` came from
 *     `src/app/(dashboard)/allocations/components/HoldingsTable.tsx`, where it
 *     was module-private. The Mark-ownership confirm copy and the Holdings
 *     allocation cells/dialog must render amounts through the SAME formatter —
 *     a second money formatter on this surface is forbidden (150-UI-SPEC).
 *
 * `MAGNITUDE_CAPS` is NOT re-declared and NOT re-exported here: its canonical
 * home is `@/lib/closed-sets` (five existing importers). Downstream consumers
 * import the caps from there directly.
 */

import { MAGNITUDE_CAPS } from "@/lib/closed-sets";
import { roundForDisplay } from "@/lib/factsheet/display-sign";

/**
 * The AUM / max-capacity dollar bound: a finite number in [0, 1e12).
 *
 * audit-2026-05-07 H-0325/H-0326 — fail-LOUD on invalid dollar values instead
 * of coercing to NULL. Pre-fix a client typo like '-5' or '1e20' silently
 * dropped to NULL on the server and a strategy finalized with missing AUM — at
 * minimum bad UX, at worst regulatory exposure for a "Verified by Quantalyze"
 * factsheet with no AUM. The contract: client must send a finite number in
 * [0, 1e12), or omit the field (null / undefined) entirely.
 *
 * NOTE the cap split (closed-sets.ts:538-541): this is
 * `MAX_DOLLAR_VALUE_USD` ($1e12), the AUM/capacity bound. The allocation
 * TICKET cap is the distinct `MAX_TICKET_SIZE_USD` ($1e9) — do not conflate.
 */
export const isValidDollar = (v: unknown): v is number =>
  typeof v === "number" &&
  Number.isFinite(v) &&
  v >= 0 &&
  v < MAGNITUDE_CAPS.MAX_DOLLAR_VALUE_USD;

/**
 * Whole-dollar USD rendering for amounts (AUM, notional, allocations, balances).
 * `null` and non-finite input render the em-dash, never `$0`, `$NaN` or `$∞`
 * (no-invented-data).
 *
 * Phase 169 review round 1 (IN-04, SFH L-3), 2026-09-29: the value is rounded
 * to whole dollars BEFORE it is formatted, and a negative that rounds to zero
 * is normalised (`+ 0` turns -0 into 0), so -0.4 reads "$0", never "−$0". This
 * is the rounded-value sign rule `formatUsdSigned` follows. `toFixed` rounds
 * half away from zero, as `toLocaleString` does, so -0.5 still reads "−$1".
 */
export function formatUsd(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const whole = Number(n.toFixed(0)) + 0;
  return whole.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).replace("-", "−");
}

/**
 * Phase 291 FXCONVERT plan 03 (FX-03) — whole-euro rendering, symbol first with
 * en-US separators (`€400,000`, `−€100,000`), the euro twin of `formatUsd`
 * (UI-SPEC § Number formats, FQ-9). The same rounded-value rule: the value is
 * rounded to whole euros BEFORE it is formatted and a negative that rounds to
 * zero is normalised, so -0.4 reads `€0`, never `−€0`. `null` and non-finite
 * input render the em-dash, never `€0` (no-invented-data).
 */
export function formatEur(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const whole = Number(n.toFixed(0)) + 0;
  return whole.toLocaleString("en-US", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).replace("-", "−");
}

/**
 * Phase 169 D-50 — the sign of a money value AS IT WILL BE READ, i.e. of the
 * value rounded to cents. This is the ONE rounding decision both the text sign
 * (`formatUsdSigned`) and a P&L colour read, so the two cannot disagree: a
 * value that rounds to zero (-0.0001, 0.004) is `"zero"`, which shows no sign
 * and the neutral colour, never a red "−$0" (DESIGN.md: red is never for a
 * zero). `null` means there is no value to sign (null or non-finite input).
 *
 * Phase 170.6 WR-02 (D-05): the rounding is NOT implemented here. It is
 * `roundForDisplay(n, 2)` from `src/lib/factsheet/display-sign.ts`, the one place
 * the rounded-sign rule lives. That is `Number(n.toFixed(2))`, which rounds the
 * exact binary value half away from zero (the same rule `toLocaleString`
 * applies), with a negative that rounds to zero normalised to a plain 0.
 */
export type MoneySign = "positive" | "negative" | "zero";

export function signAtCents(n: number | null): MoneySign | null {
  const rounded = roundForDisplay(n, 2);
  if (rounded == null) return null;
  if (rounded > 0) return "positive";
  if (rounded < 0) return "negative";
  return "zero";
}

/**
 * Phase 169 D-50 — a signed money amount (unrealized P&L) at 2 decimals, e.g.
 * "+$0.37", "−$0.21" (U+2212 minus), "+$1,300.00". The sign comes from
 * `signAtCents`, so a value that rounds to zero reads "$0.00" with no sign. The
 * digits come from the same `roundForDisplay` value the sign reads.
 * Null or non-finite renders the em-dash, never a fabricated $0.00.
 * Assignable to `KeyTrustClauseRender.amount`.
 */
export function formatUsdSigned(n: number | null): string {
  const rounded = roundForDisplay(n, 2);
  if (rounded == null) return "—";
  const sign = signAtCents(n);
  const magnitude = Math.abs(rounded).toLocaleString(
    "en-US",
    {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    },
  );
  if (sign === "positive") return `+${magnitude}`;
  if (sign === "negative") return `−${magnitude}`;
  return magnitude;
}

/**
 * Phase 169 D-50 — a unit price (entry, mark). A price of $1 or more shows 2
 * decimals ("$60,000.00"); a price under $1 shows 4 significant digits
 * ("$0.4213", "$0.00009876"), so a sub-dollar instrument never reads "$0".
 * A sub-dollar price that rounds to 1 at 4 significant digits takes the $1
 * form ("$1.00"), and a zero price, which has no significant digits, reads
 * "$0.00". Null or non-finite renders the em-dash.
 *
 * Amounts (AUM, notional, allocations) are NOT prices and stay whole dollars
 * through `formatUsd`.
 *
 * Phase 169 review round 1 SFH L-3, 2026-09-29: a negative zero (a mark derived
 * as 0 / -qty) is normalised to 0 first, so it reads "$0.00", never "-$0.00".
 * Only an exact -0 can reach the 2-decimal branch as a zero: any other negative
 * under $1 takes the significant-digits branch and keeps a real sign.
 */
export function formatUsdPrice(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const price = n + 0;
  const subDollar = price !== 0 && Math.abs(Number(price.toPrecision(4))) < 1;
  return price.toLocaleString(
    "en-US",
    subDollar
      ? {
          style: "currency",
          currency: "USD",
          minimumSignificantDigits: 4,
          maximumSignificantDigits: 4,
        }
      : {
          style: "currency",
          currency: "USD",
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        },
  );
}

/**
 * Phase 291 FXCONVERT plan 03 (FX-03) — the ECB reference rate as USD per 1 EUR,
 * always beside its fixing day (DESIGN.md Numbers Contract, UI-SPEC § Number
 * formats): `1 EUR = 1.0842 USD`, exactly four decimals. Null or non-finite
 * renders the em-dash. The one rate formatter; no call site inlines `toFixed`.
 */
export function formatEurUsdRate(rate: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return "—";
  return `1 EUR = ${rate.toFixed(4)} USD`;
}
