/**
 * Phase 150 / Plan 150-02 — the shared dollar validator + the shared USD
 * formatter, both LIFTED (cut, not copied) from their prior single call sites:
 *
 *   - `isValidDollar` from `api/strategies/finalize-wizard/route.ts` (the
 *     aum / max_capacity guard, audit-2026-05-07 H-0325/H-0326)
 *   - `formatUsd` from `(dashboard)/allocations/components/HoldingsTable.tsx`
 *
 * Both are behaviour pins on a MOVE: every expectation below is a literal
 * typed into this file (never imported from the module under test, never from
 * `MAGNITUDE_CAPS`), so a drifted cap or a "cleaned up" formatter reddens here
 * rather than silently changing what a money surface accepts or renders.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it, expect } from "vitest";
import {
  isValidDollar,
  formatEur,
  formatEurUsdRate,
  formatUsd,
  formatUsdPrice,
  formatUsdSigned,
  signAtCents,
} from "./dollar-validation";

// The AUM / capacity bound, typed in as a literal ORACLE — deliberately NOT
// `MAGNITUDE_CAPS.MAX_DOLLAR_VALUE_USD`. Asserting a constant against itself
// proves nothing; this pins the economic boundary the route promises its
// clients ("a finite number in [0, 1e12)").
const MAX_DOLLAR_VALUE_LITERAL = 1_000_000_000_000;

describe("isValidDollar — the AUM / max-capacity bound", () => {
  it("pins the cap literal against the module's actual boundary", () => {
    expect(isValidDollar(MAX_DOLLAR_VALUE_LITERAL - 1)).toBe(true);
    expect(isValidDollar(MAX_DOLLAR_VALUE_LITERAL)).toBe(false);
  });

  it("accepts zero (a real, declarable AUM — not the same as omitted)", () => {
    expect(isValidDollar(0)).toBe(true);
  });

  it("accepts ordinary positive amounts", () => {
    expect(isValidDollar(1)).toBe(true);
    expect(isValidDollar(120_000)).toBe(true);
    expect(isValidDollar(1_000_000_000)).toBe(true);
    expect(isValidDollar(999_999_999_999.99)).toBe(true);
  });

  it("rejects negatives", () => {
    expect(isValidDollar(-1)).toBe(false);
    expect(isValidDollar(-0.01)).toBe(false);
  });

  it("rejects above-cap magnitudes (the 1e20 client-typo class)", () => {
    expect(isValidDollar(1_000_000_000_001)).toBe(false);
    expect(isValidDollar(1e20)).toBe(false);
  });

  it("rejects non-finite numbers", () => {
    expect(isValidDollar(Number.NaN)).toBe(false);
    expect(isValidDollar(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidDollar(Number.NEGATIVE_INFINITY)).toBe(false);
  });

  it("rejects non-numbers — a numeric STRING is not a dollar value", () => {
    // The route's contract is "client must send a finite number"; coercion is
    // exactly the fail-quiet behaviour H-0325 replaced with fail-loud.
    expect(isValidDollar("1000")).toBe(false);
    expect(isValidDollar(null)).toBe(false);
    expect(isValidDollar(undefined)).toBe(false);
    expect(isValidDollar({})).toBe(false);
    expect(isValidDollar([])).toBe(false);
    expect(isValidDollar(true)).toBe(false);
  });
});

describe("formatEur — whole euros, symbol first, en-US separators (291 FX-03)", () => {
  it.each([
    [400000, "€400,000"],
    [-100000, "−€100,000"],
    [1234.5, "€1,235"],
    [-0.4, "€0"],
    [0, "€0"],
  ])("formats %s as %s", (n, expected) => {
    expect(formatEur(n)).toBe(expected);
  });

  it.each([null, Number.NaN, Number.POSITIVE_INFINITY])("renders %s as the em-dash, never €0", (n) => {
    expect(formatEur(n)).toBe("—");
  });
});

describe("formatEurUsdRate — USD per 1 EUR at exactly four decimals (291 FX-03)", () => {
  it.each([
    [1.1, "1 EUR = 1.1000 USD"],
    [1.08424, "1 EUR = 1.0842 USD"],
    [1.08426, "1 EUR = 1.0843 USD"],
  ])("formats %s as %s", (rate, expected) => {
    expect(formatEurUsdRate(rate)).toBe(expected);
  });

  it.each([null, Number.NaN, Number.POSITIVE_INFINITY])("renders %s as the em-dash", (rate) => {
    expect(formatEurUsdRate(rate)).toBe("—");
  });
});

describe("formatUsd — the ONE money formatter for the allocations surface", () => {
  it("renders whole-dollar amounts with thousands separators and no cents", () => {
    expect(formatUsd(120000)).toBe("$120,000");
    expect(formatUsd(1000000000)).toBe("$1,000,000,000");
    expect(formatUsd(0)).toBe("$0");
  });

  it("rounds to whole dollars (0 fraction digits, both bounds)", () => {
    expect(formatUsd(1234.56)).toBe("$1,235");
    expect(formatUsd(999.5)).toBe("$1,000");
  });

  it("renders negatives with the locale's leading-minus form", () => {
    expect(formatUsd(-2500)).toBe("−$2,500");
  });

  it("renders the em-dash for a null amount — never $0 (no-invented-data)", () => {
    expect(formatUsd(null)).toBe("—");
  });

  // 2026-09-29, Phase 169 review round 1 (IN-04 + SFH L-3). The private copy in
  // HoldingDetail.tsx guarded non-finite input and this module did not, so
  // routing it here must not turn a NaN allocation into "$NaN". And an amount
  // that rounds to zero dollars reads "$0", never "-$0": the sign is the one of
  // the ROUNDED value, the rule formatUsdSigned/signAtCents already follow.
  it("renders the em-dash for a non-finite amount — never $NaN or $∞", () => {
    expect(formatUsd(Number.NaN)).toBe("—");
    expect(formatUsd(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatUsd(Number.NEGATIVE_INFINITY)).toBe("—");
  });

  it("an amount that rounds to zero dollars carries no sign — never -$0", () => {
    expect(formatUsd(-0)).toBe("$0");
    expect(formatUsd(-0.4)).toBe("$0");
    // Half away from zero, as toLocaleString rounds: -0.5 is a real -$1.
    expect(formatUsd(-0.5)).toBe("−$1");
  });
});

/**
 * Phase 169 D-50 (founder UAT 2026-09-27) — /allocations Open Positions showed a
 * $0.42 entry or mark price as "$0", a +$0.37 P&L as "+$0", and a tiny negative
 * as a red "−$0". The whole-dollar `formatUsd` above is RIGHT for amounts (AUM,
 * notional, allocations) and stays pinned unchanged; prices and P&L get their
 * own formatters here. Every expectation is a typed literal.
 */
describe("[169 D-50] formatUsdPrice — a price keeps its real precision", () => {
  it("a price under $1 shows 4 significant digits, never $0", () => {
    expect(formatUsdPrice(0.4213)).toBe("$0.4213");
    expect(formatUsdPrice(0.00009876)).toBe("$0.00009876");
  });

  it("a price of $1 or more shows 2 decimals", () => {
    expect(formatUsdPrice(60000)).toBe("$60,000.00");
    expect(formatUsdPrice(1)).toBe("$1.00");
  });

  it("a sub-dollar price that rounds to $1 at 4 significant digits reads as a $1-or-more price", () => {
    // 0.99999 at 4 significant digits is "1.000"; the reader sees a $1 price,
    // so it takes the $1-or-more form rather than a 3-decimal hybrid.
    expect(formatUsdPrice(0.99999)).toBe("$1.00");
  });

  it("a zero price has no significant digits to show and reads $0.00", () => {
    expect(formatUsdPrice(0)).toBe("$0.00");
  });

  // 2026-09-29, Phase 169 review round 1 SFH L-3 (measured by the reviewer): a
  // mark derived as 0 / -qty is -0, which took the 2-decimal branch and
  // printed "-$0.00". No signed zero, as with formatUsdSigned.
  it("a negative-zero price reads $0.00, never -$0.00", () => {
    expect(formatUsdPrice(-0)).toBe("$0.00");
  });

  it("null and non-finite render the em-dash", () => {
    expect(formatUsdPrice(null)).toBe("—");
    expect(formatUsdPrice(Number.NaN)).toBe("—");
    expect(formatUsdPrice(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("[169 D-50] formatUsdSigned — P&L at 2 decimals, sign from the ROUNDED value", () => {
  it("a sub-dollar gain or loss keeps its cents and its sign (U+2212 minus)", () => {
    expect(formatUsdSigned(0.37)).toBe("+$0.37");
    expect(formatUsdSigned(-0.21)).toBe("−$0.21");
  });

  it("a tiny negative that rounds to zero carries no sign — never a red −$0", () => {
    expect(formatUsdSigned(-0.0001)).toBe("$0.00");
  });

  it("a tiny positive, or zero, that rounds to zero carries no sign — never +$0", () => {
    expect(formatUsdSigned(0.004)).toBe("$0.00");
    expect(formatUsdSigned(0)).toBe("$0.00");
  });

  it("a whole-dollar amount gains cents and thousands separators", () => {
    expect(formatUsdSigned(1300)).toBe("+$1,300.00");
    expect(formatUsdSigned(-1234.6)).toBe("−$1,234.60");
  });

  it("null and non-finite render the em-dash", () => {
    expect(formatUsdSigned(null)).toBe("—");
    expect(formatUsdSigned(Number.NaN)).toBe("—");
  });
});

// Phase 170.6 WR-02 (D-05) CHARACTERIZATION. signAtCents / formatUsdSigned now delegate their
// rounding to display-sign. This table was typed BEFORE the refactor and passes on the
// pre-refactor code; it pins every byte the P&L columns of OpenPositionsTable and HoldingsTable
// print, including the half-cent ties (decided by the exact binary value, as toFixed does),
// the signed zeros, the grouping and the U+2212 minus.
describe("[170.6 WR-02] formatUsdSigned / signAtCents — byte-identical characterization", () => {
  const CASES: Array<[number, string, "positive" | "negative" | "zero"]> = [
    [0.37, "+$0.37", "positive"],
    [-0.21, "−$0.21", "negative"],
    [1300, "+$1,300.00", "positive"],
    [-1234.6, "−$1,234.60", "negative"],
    [1234567.891, "+$1,234,567.89", "positive"],
    [-1000000000, "−$1,000,000,000.00", "negative"],
    [0.01, "+$0.01", "positive"],
    [-0.01, "−$0.01", "negative"],
    // 0.005 is stored just above the tie (0.005000000000000000104), so it rounds up to 0.01.
    [0.005, "+$0.01", "positive"],
    [-0.005, "−$0.01", "negative"],
    // 0.015 is stored just below the tie, so it rounds down to 0.01.
    [0.015, "+$0.01", "positive"],
    // 1.005 is stored just below the tie (1.00499999999999989), so it rounds down to 1.00.
    [1.005, "+$1.00", "positive"],
    [0.004, "$0.00", "zero"],
    [-0.004, "$0.00", "zero"],
    [-0.0001, "$0.00", "zero"],
    [0, "$0.00", "zero"],
    [-0, "$0.00", "zero"],
  ];

  it.each(CASES)("%s prints %s and reads as %s", (value, text, sign) => {
    expect(formatUsdSigned(value)).toBe(text);
    expect(signAtCents(value)).toBe(sign);
  });

  it("null, NaN and both infinities print the dash and have no sign", () => {
    for (const v of [null, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(formatUsdSigned(v)).toBe("—");
      expect(signAtCents(v)).toBeNull();
    }
  });
});

describe("[169 D-50] signAtCents — the one rounding decision the text sign and the P&L colour read", () => {
  it("reads the sign of the value rounded to cents", () => {
    expect(signAtCents(0.37)).toBe("positive");
    expect(signAtCents(-0.21)).toBe("negative");
    expect(signAtCents(0.005)).toBe("positive");
    expect(signAtCents(-0.0001)).toBe("zero");
    expect(signAtCents(0.004)).toBe("zero");
    expect(signAtCents(0)).toBe("zero");
  });

  it("has no sign for a missing value", () => {
    expect(signAtCents(null)).toBeNull();
    expect(signAtCents(Number.NaN)).toBeNull();
  });
});

/**
 * 2026-09-29, Phase 169 review round 1 IN-04. DESIGN.md's Currency row names
 * this module as the one money formatter, but `HoldingDetail.tsx` and
 * `AllocatorExchangeManager.tsx` kept private `formatUsd` copies: the first
 * duplicated this body, the second rendered balances in a compact "$12.3k"
 * form no other amount uses. A reader trusting "one module" would miss them.
 *
 * The factsheet is its own surface family and owns `src/app/factsheet/[id]/v2/
 * format.ts` (DESIGN.md: "one formatter module per surface family"), so that
 * subtree is out of this scan. Everything else must import `formatUsd`.
 */
describe("[169 IN-04] formatUsd single-source contract", () => {
  const SRC_ROOT = path.resolve(__dirname, "..");
  const MODULE = path.join(SRC_ROOT, "lib", "dollar-validation.ts");
  const FACTSHEET_FAMILY = path.join(SRC_ROOT, "app", "factsheet") + path.sep;
  const DECLARATION_RE =
    /^\s*(?:export\s+)?(?:function\s+formatUsd\s*\(|const\s+formatUsd\s*[:=])/;

  function* walk(dir: string): Generator<string> {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".next") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) yield* walk(full);
      else if (
        entry.isFile() &&
        /\.tsx?$/.test(entry.name) &&
        !entry.name.endsWith(".d.ts")
      ) {
        yield full;
      }
    }
  }

  it("no source file outside the money module (and the factsheet's own family) declares a private formatUsd", () => {
    const violations: string[] = [];
    for (const file of walk(SRC_ROOT)) {
      if (file === MODULE || file.startsWith(FACTSHEET_FAMILY)) continue;
      fs.readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, idx) => {
          if (DECLARATION_RE.test(line)) {
            violations.push(`src/${path.relative(SRC_ROOT, file)}:${idx + 1}`);
          }
        });
    }
    expect(violations).toEqual([]);
  });
});
