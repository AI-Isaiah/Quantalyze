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
/** The venues whose daily mark is read beside the history. */
const markedVenues = quoted(one(py("nav_marks.py"), /MARKED_EQUITY_VENUES: .*? = frozenset\((.*?)\)/));
const DAILY_VALUE = /After you connect, we also read the account's value once a day\.$/;

describe("the key step names what the reader reads", () => {
  it("Bybit: linear only", () => {
    expect(quoted(one(exchange, /_BYBIT_FILL_CATEGORIES: frozenset\[str\] = frozenset\((.*?)\)/))).toEqual(["linear"]);
    const asked = [...pnlBranch("bybit").matchAll(/"category": "(\w+)",\n/g)].map((m) => m[1]);
    expect([...new Set(asked)]).toEqual(["linear"]);
    expect(VENUE_COVERAGE.bybit).toContain(
      "we count USDT and USDC perpetuals and futures, not spot, inverse contracts or options",
    );
    expect(markedVenues).toContain("bybit");
    expect(VENUE_COVERAGE.bybit).toMatch(DAILY_VALUE);
  });

  it("Binance: the USDⓈ-M futures income only", () => {
    expect(pnlBranch("binance")).toContain("exchange.fapiprivate_get_income");
    expect(pnlBranch("binance")).not.toMatch(/dapi|eapi|papi/i);
    expect(VENUE_COVERAGE.binance).toContain(
      "we count USDⓈ-M futures, not spot, margin, COIN-M futures or options",
    );
    expect(markedVenues).toContain("binance");
    // The daily read is the default (spot) balance plus the open profit of the positions; the
    // futures wallet is not in it, so it is not "the account's value".
    expect(VENUE_COVERAGE.binance).toMatch(
      /After you connect, we also read your spot wallet and the open profit of your USDⓈ-M positions once a day\.$/,
    );
  });

  it("OKX: perpetuals and futures, no option, and what a bill in a coin does", () => {
    const bills = quoted(one(pnlBranch("okx"), /for inst_type in \[(.*?)\]:/));
    expect(bills).toEqual(quoted(one(exchange, /_OKX_FILL_INST_TYPES: tuple\[str, \.\.\.\] = \((.*?)\)/)));
    expect(bills).toEqual(["FUTURES", "MARGIN", "SPOT", "SWAP"]);
    expect(VENUE_COVERAGE.okx).toMatch(/^Perpetuals and futures settled in USDT or USDC\./);
    expect(VENUE_COVERAGE.okx).toContain("Options are not supported");
    // A non-zero bill in a coin refuses the whole read (`daily_pnl_non_usd_okx`), and a spot buy's
    // fee is such a bill, so spot and margin are read but not promised.
    expect(VENUE_COVERAGE.okx).not.toMatch(/spot|margin/i);
    expect(VENUE_COVERAGE.okx).toContain("results or fees in another coin usually cannot be read");
    expect(pnlBranch("okx")).toContain('_record_dq_flag("daily_pnl_non_usd_okx", True)');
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
