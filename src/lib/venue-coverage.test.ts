/**
 * Each caption on the key step against the lists the analytics service reads by. Adding a
 * segment to a reader, or taking one away, fails here until the sentence says so.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { VENUE_COVERAGE } from "./venue-coverage";

const py = (file: string) =>
  readFileSync(join(process.cwd(), "analytics-service/services", file), "utf8");
const exchange = py("exchange.py");
const quoted = (text: string) => [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
const one = (source: string, pattern: RegExp) => {
  const all = [...source.matchAll(new RegExp(pattern, "g"))];
  expect(all.length, `${pattern} matches once`).toBe(1);
  return all[0][1];
};
/** `fetch_daily_pnl`, the read behind the returns, one venue's branch of it. */
const pnlBranch = (venue: string) => {
  const body = exchange.slice(exchange.indexOf("async def fetch_daily_pnl"));
  const start = body.indexOf(`exchange.id == "${venue}"`);
  expect(start, `${venue} has a branch`).toBeGreaterThan(-1);
  const next = body.slice(start + 1).search(/\n {8}elif exchange\.id ==|\nasync def |\ndef /);
  return body.slice(start, start + 1 + next);
};
/** The part of the sentence that says what counts, and the part that says what does not. */
const split = (venue: keyof typeof VENUE_COVERAGE) => {
  const [yes, ...no] = VENUE_COVERAGE[venue].split(". ");
  return { yes, no: no.join(". ") };
};

describe("the key step names what the reader reads", () => {
  it("Bybit: linear only", () => {
    expect(quoted(one(exchange, /_BYBIT_FILL_CATEGORIES: frozenset\[str\] = frozenset\((.*?)\)/))).toEqual(["linear"]);
    const asked = [...pnlBranch("bybit").matchAll(/"category": "(\w+)",\n/g)].map((m) => m[1]);
    expect([...new Set(asked)]).toEqual(["linear"]);
    const { yes, no } = split("bybit");
    expect(yes).toBe("USDT and USDC perpetuals and futures");
    expect(no).toMatch(/Spot, inverse contracts and options do not count/);
  });

  it("Binance: the USDⓈ-M futures income only", () => {
    expect(pnlBranch("binance")).toContain("exchange.fapiprivate_get_income");
    expect(pnlBranch("binance")).not.toMatch(/dapi|eapi|papi/i);
    const { yes, no } = split("binance");
    expect(yes).toBe("USDⓈ-M futures");
    expect(no).toMatch(/Spot, COIN-M futures and options trades do not count/);
  });

  it("OKX: every instrument type it asks for, and no option", () => {
    const bills = quoted(one(pnlBranch("okx"), /for inst_type in \[(.*?)\]:/));
    expect(bills).toEqual(quoted(one(exchange, /_OKX_FILL_INST_TYPES: tuple\[str, \.\.\.\] = \((.*?)\)/)));
    const words: Record<string, string> = {
      SWAP: "Perpetuals",
      FUTURES: "futures",
      MARGIN: "margin",
      SPOT: "spot",
    };
    expect(bills).toEqual(Object.keys(words).sort());
    const { yes, no } = split("okx");
    for (const word of Object.values(words)) expect(yes).toContain(word);
    // A coin-settled bill refuses the whole read (`daily_pnl_non_usd_okx`).
    expect(pnlBranch("okx")).toContain('_record_dq_flag("daily_pnl_non_usd_okx", True)');
    expect(no).toMatch(/Options and coin-margined contracts are not supported/);
  });

  it("Deribit: every kind of instrument its ledger tells apart", () => {
    const source = py("deribit_txn.py");
    const body = source.slice(source.indexOf("def classify_instrument"));
    const kinds = new Set(
      [...body.slice(0, body.indexOf("\ndef ", 1)).matchAll(/^ +return (.+)$/gm)].flatMap((m) =>
        quoted(m[1]),
      ),
    );
    kinds.delete("unknown");
    expect([...kinds].sort()).toEqual([
      "future",
      "inverse_perpetual",
      "linear_perpetual",
      "option",
      "spot",
    ]);
    for (const word of ["Perpetuals", "futures", "options", "spot"]) {
      expect(VENUE_COVERAGE.deribit).toContain(word);
    }
  });
});

describe("both key steps print these sentences and no other", () => {
  it.each(["ConnectKeyStep.tsx", "MultiKeyConnectStep.tsx"])("%s", (file) => {
    const source = readFileSync(
      join(process.cwd(), "src/app/(dashboard)/strategies/new/wizard/steps", file),
      "utf8",
    );
    const captions = [...source.matchAll(/\n\s+caption: (.+),\n/g)].map((m) => m[1]);
    expect(captions.length).toBeGreaterThanOrEqual(5);
    for (const caption of captions) expect(caption).toMatch(/^VENUE_COVERAGE\.\w+$/);
  });
});
