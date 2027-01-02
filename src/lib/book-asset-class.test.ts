import { describe, it, expect } from "vitest";
import { bookAssetClass, bookWeekendMarket } from "./book-asset-class";
import { annualizationPeriods } from "./closed-sets";
import {
  PERIODS_PER_YEAR_CRYPTO,
  PERIODS_PER_YEAR_TRADITIONAL,
} from "./figure-conventions";

function expectClock(
  got: "crypto" | "traditional",
  want: "crypto" | "traditional",
) {
  expect(got).toBe(want);
  expect(annualizationPeriods(got)).toBe(
    want === "crypto" ? PERIODS_PER_YEAR_CRYPTO : PERIODS_PER_YEAR_TRADITIONAL,
  );
}

describe("bookAssetClass", () => {
  it("reads a pure-MT5 book as traditional (252)", () => {
    expectClock(bookAssetClass(["k1"], { k1: "mt5" }), "traditional");
  });

  it("reads two MT5 legs as traditional", () => {
    expectClock(
      bookAssetClass(["k1", "k2"], { k1: "mt5", k2: "MT5" }),
      "traditional",
    );
  });

  it("reads any crypto leg as crypto (365), MT5 beside binance or deribit included", () => {
    expectClock(
      bookAssetClass(["k1", "k2"], { k1: "mt5", k2: "binance" }),
      "crypto",
    );
    expectClock(
      bookAssetClass(["k1", "k2"], { k1: "mt5", k2: "deribit" }),
      "crypto",
    );
  });

  it("reads an id with no exchange entry as crypto: an unknown leg is never dropped", () => {
    expectClock(bookAssetClass(["k1", "k9"], { k1: "mt5" }), "crypto");
    expectClock(bookAssetClass(["k1", "k9"], { k1: "mt5", k9: null }), "crypto");
    expectClock(bookAssetClass(["constructor"], {}), "crypto");
  });

  it("reads an unsupported exchange string as crypto", () => {
    expectClock(bookAssetClass(["k1"], { k1: "nasdaq" }), "crypto");
    expectClock(bookAssetClass(["k1", "k2"], { k1: "mt5", k2: "" }), "crypto");
  });

  it("reads an empty, null or absent roster as crypto, never the empty blend's traditional count", () => {
    expectClock(bookAssetClass([], { k1: "mt5" }), "crypto");
    expectClock(bookAssetClass(null, { k1: "mt5" }), "crypto");
    expectClock(bookAssetClass(undefined, { k1: "mt5" }), "crypto");
  });

  it("keeps the venue rule for an MT5 leg whatever its native unit: only ids and the exchange map reach it", () => {
    // A BTC-denominated MT5 account is still an MT5 key: the helper cannot see a unit.
    expect(bookAssetClass.length).toBe(2);
    expectClock(bookAssetClass(["btc-mt5"], { "btc-mt5": "mt5" }), "traditional");
  });
});

describe("bookWeekendMarket", () => {
  const markers = { open: "open", unknown: "unknown", closed: "closed" } as const;

  it("one leg that trades, or may trade, at weekends decides the book; an unmarked leg does not", () => {
    expect(bookWeekendMarket(["closed", "unknown", "open"], markers)).toBe("open");
    expect(bookWeekendMarket(["closed", "unknown"], markers)).toBe("unknown");
    expect(bookWeekendMarket(["closed", "no-marker"], markers)).toBe("closed");
  });

  it("a book with no marked leg has none, so its figures stay what they were", () => {
    expect(bookWeekendMarket(["no-marker"], markers)).toBeNull();
    expect(bookWeekendMarket([], markers)).toBeNull();
  });
});
