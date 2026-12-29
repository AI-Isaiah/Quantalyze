import { describe, it, expect } from "vitest";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { bookRiskInput } from "./book-risk-input";

// ---------------------------------------------------------------------------
// Phase 169.4-01 (SC2) — the Risk tab's one adapter from the dashboard payload
// to the risk widgets.
//
// Why this matters: every risk widget reads `compositeReturns` first and only
// falls back to `buildCompositeReturns(strategies)`, the legacy
// portfolio-strategies set. On a key-connected book that set is empty or
// zero-weighted, so VaR said "Insufficient return data" while the Overview
// charted the book. The adapter hands the widgets the book's OWN daily returns,
// the series the Overview's factsheet is built from, and must not reweight,
// reorder or drop anything else the widgets (or 169.4-02's alpha/beta) read.
// ---------------------------------------------------------------------------

const bookReturns = Array.from({ length: 60 }, (_, i) => ({
  date: `2026-0${1 + Math.floor(i / 28)}-${String((i % 28) + 1).padStart(2, "0")}`,
  value: (((i * 37) % 23) - 11) / 1000,
}));

function payload(
  over: Partial<Record<string, unknown>> = {},
): MyAllocationDashboardPayload {
  return {
    strategies: [],
    analytics: null,
    apiKeys: [],
    holdingsSummary: [],
    perKeyReturnsByApiKeyId: {},
    allocatorEligibleApiKeyIds: [],
    equityHistoryState: "ready",
    equityDailyReturns: bookReturns,
    unrelatedField: { keep: "me" },
    ...over,
  } as unknown as MyAllocationDashboardPayload;
}

describe("bookRiskInput — the book's daily returns reach the risk widgets", () => {
  it("compositeReturns IS the book's daily-return series, unchanged", () => {
    const out = bookRiskInput(payload());
    expect(out.compositeReturns).toEqual(bookReturns);
  });

  it("compositeReturns is an array even when the payload carries no daily returns, so no series widget rebuilds one from the key weights", () => {
    const out = bookRiskInput(payload({ equityDailyReturns: undefined }));
    expect(out.compositeReturns).toEqual([]);
  });

  it("every other payload field passes through untouched", () => {
    const p = payload({ btcBenchmarkPrices: [{ date: "2026-01-01", value: 1 }] });
    const out = bookRiskInput(p) as unknown as Record<string, unknown>;
    expect(out.unrelatedField).toBe(
      (p as unknown as Record<string, unknown>).unrelatedField,
    );
    expect(out.btcBenchmarkPrices).toBe(
      (p as unknown as Record<string, unknown>).btcBenchmarkPrices,
    );
  });
});

// ---------------------------------------------------------------------------
// Task 3 (SC2): risk decomposition and the correlation matrix run over the
// per-key set the Scenario uses, each key named by the one label rule and
// weighted by its capital, the USD level the daily compose stored for it
// (Phase 293 EXPO-03). Holdings rows are no weight: Deribit reports none, so a
// Deribit key with most of the book's capital used to weigh 0. The legacy
// portfolio-strategies set (and its precomputed correlation matrix, which
// describes THAT set) must not reach them.
// ---------------------------------------------------------------------------

const keyA = "key-aaaa-1111";
const keyB = "key-bbbb-2222";
const keyManager = "key-mmmm-9999";
const seriesA = bookReturns.map((d) => ({ date: d.date, value: d.value / 2 }));
const seriesB = bookReturns.map((d, i) => ({ date: d.date, value: ((i % 7) - 3) / 500 }));

function holding(
  api_key_id: string,
  holding_type: "spot" | "derivative",
  value_usd: number,
  unrealized_pnl_usd: number | null,
) {
  return {
    symbol: "X",
    quantity: 1,
    mark_price_usd: null,
    value_usd,
    venue: "binance",
    holding_type,
    api_key_id,
    side: holding_type === "spot" ? "flat" : "long",
    entry_price: null,
    unrealized_pnl_usd,
  };
}

function terminal(apiKeyId: string, levelUsd: number) {
  return {
    apiKeyId,
    levelUsd,
    pricedThrough: "2026-03-04",
    readingDay: null,
    basis: null,
  };
}

function perKeyPayload(over: Partial<Record<string, unknown>> = {}) {
  return payload({
    strategies: [{ strategy_id: "legacy-1", alias: "Legacy", current_weight: 1 }],
    analytics: {
      correlation_matrix: { "legacy-1": { "legacy-1": 1 } },
      keepMe: 42,
    },
    apiKeys: [
      { id: keyA, exchange: "binance", label: "Main" },
      { id: keyB, exchange: "binance", label: "Hedge" },
      { id: keyManager, exchange: "okx", label: "Manager" },
    ],
    perKeyReturnsByApiKeyId: {
      [keyA]: seriesA,
      [keyB]: seriesB,
      // A manager-side key has a series but is not contributing: the Scenario
      // drops it, so the Risk tab must too.
      [keyManager]: seriesA,
    },
    allocatorEligibleApiKeyIds: [keyA, keyB],
    holdingsSummary: [
      holding(keyA, "spot", 1000, null),
      // A derivative contributes its unrealized P&L, never its notional.
      holding(keyA, "derivative", 50_000, 250),
      holding(keyB, "spot", 400, null),
      holding(keyB, "derivative", 90_000, -900),
    ],
    ...over,
  });
}

describe("bookRiskInput — the per-key set the Scenario uses", () => {
  it("one strategies entry per contributing key, named by the one label rule and carrying that key's returns", () => {
    const out = bookRiskInput(perKeyPayload());
    expect(out.strategies).toHaveLength(2);
    const [a, b] = out.strategies;
    expect(a.strategy_id).toBe(keyA);
    expect(a.alias).toBe("Binance — Main");
    expect(a.strategy?.id).toBe(keyA);
    expect(a.strategy?.name).toBe("Binance — Main");
    expect(a.strategy?.strategy_analytics?.daily_returns).toEqual(seriesA);
    expect(b.strategy_id).toBe(keyB);
    expect(b.alias).toBe("Binance — Hedge");
    expect(b.strategy?.strategy_analytics?.daily_returns).toEqual(seriesB);
    // Never a raw key id as a label (T-169-26), never the legacy row.
    for (const s of out.strategies) {
      expect(s.alias).not.toContain("key-");
      expect(s.alias).not.toBe("Legacy");
    }
  });

  it("weights each key by its capital level: a key with capital and no holdings rows weighs its capital, not 0", () => {
    const out = bookRiskInput(
      perKeyPayload({
        keyTerminals: [terminal(keyA, 60_000), terminal(keyB, 40_000)],
        holdingsSummary: [holding(keyA, "spot", 1000, null)],
      }),
    );
    const [a, b] = out.strategies;
    expect(b.current_weight).toBe(40_000); // no holdings row
    expect(a.current_weight).toBe(60_000);
    expect(out.capitalWeightsKnown).toBe(true);
  });

  it("a key not priced on the latest day has no weight (null), never 0 and never its holdings", () => {
    const out = bookRiskInput(
      perKeyPayload({
        keyTerminals: [terminal(keyA, 60_000)],
        unpricedNativeAccounts: [
          { apiKeyId: keyB, label: "Hedge", kind: "dated", day: "2026-03-04", input: null },
        ],
      }),
    );
    expect(out.strategies.map((s) => s.current_weight)).toEqual([60_000, null]);
    expect(out.capitalWeightsKnown).toBe(true);
  });

  it.each([
    ["null (the stored list could not be read)", null],
    ["absent (a payload from before the list existed)", undefined],
  ])("capital levels %s: no key has a weight, whatever its holdings say", (_state, keyTerminals) => {
    const out = bookRiskInput(perKeyPayload({ keyTerminals }));
    expect(out.strategies.map((s) => s.current_weight)).toEqual([null, null]);
    expect(out.capitalWeightsKnown).toBe(false);
  });

  // The matrix covers every key of the allocation that has returns; the split only
  // those it can weigh. A key in the first set and not the second has a null weight.
  describe("with the capital levels known, the allocation decides which keys are in", () => {
    const setOf = (over: Partial<Record<string, unknown>> = {}) =>
      bookRiskInput(
        payload({
          apiKeys: ["A", "B", "C", "D", "E"].map((id) => ({ id, exchange: "binance", label: id })),
          perKeyReturnsByApiKeyId: { A: seriesA, C: seriesB, D: seriesA, E: seriesB },
          allocatorEligibleApiKeyIds: ["A", "C", "D", "E"],
          keyTerminals: [terminal("A", 60_000), terminal("B", 30_000), terminal("E", 40_000)],
          unpricedNativeAccounts: [
            { apiKeyId: "C", label: "C", kind: "dated", day: "2027-03-15", input: null },
          ],
          ...over,
        }),
      );
    const weights = (out: ReturnType<typeof bookRiskInput>) =>
      Object.fromEntries(out.strategies.map((s) => [s.strategy_id, s.current_weight]));

    it("C (not priced on the latest day) stays, without a weight; D (no capital in the allocation) and B (no returns) do not", () => {
      expect(weights(setOf())).toEqual({ A: 60_000, C: null, E: 40_000 });
    });

    it("soleStrategy is true only for one row, and with levels unknown only for an account with one key", () => {
      const one = { keyTerminals: [terminal("A", 60_000)], unpricedNativeAccounts: [] };
      const oneKey = [{ id: "A", exchange: "binance", label: "A" }];
      expect(setOf().soleStrategy).toBe(false);
      expect(setOf(one).soleStrategy).toBe(true);
      expect(setOf({ keyTerminals: null, allocatorEligibleApiKeyIds: ["A"] }).soleStrategy).toBe(false);
      expect(setOf({ keyTerminals: null, apiKeys: oneKey }).soleStrategy).toBe(true);
    });

    it("B and C are listed as left out of the decomposition; D is not", () => {
      expect(setOf().decompositionExcluded).toEqual({
        noReturns: ["Binance — B"],
        notPriced: [{ day: "2027-03-15", labels: ["Binance — C"] }],
      });
    });

    // A revoked key leaves `allocatorEligibleApiKeyIds` at once and keeps its capital and its
    // returns until the next recompute: "it has no daily returns yet" would be false.
    it("a key with capital and returns stays in, whether or not it still contributes to the Scenario", () => {
      const out = setOf({ allocatorEligibleApiKeyIds: ["A", "C", "D"] });
      expect(weights(out)).toEqual({ A: 60_000, C: null, E: 40_000 });
      expect(out.decompositionExcluded.noReturns).toEqual(["Binance — B"]);
    });

    it("capital levels not known: every contributing key with returns, as before, and nothing listed", () => {
      const out = setOf({ keyTerminals: null });
      expect(Object.keys(weights(out))).toEqual(["A", "C", "D", "E"]);
      expect(out.decompositionExcluded).toEqual({ noReturns: [], notPriced: [] });
    });
  });

  it("a key with an empty series is skipped", () => {
    const out = bookRiskInput(
      perKeyPayload({
        perKeyReturnsByApiKeyId: { [keyA]: seriesA, [keyB]: [] },
      }),
    );
    expect(out.strategies.map((s) => s.strategy_id)).toEqual([keyA]);
  });

  it("a key with no label row falls back to the Scenario's neutral name, never its id", () => {
    const out = bookRiskInput(perKeyPayload({ apiKeys: [] }));
    for (const s of out.strategies) expect(s.alias).toBe("Connected key");
  });

  it("drops the precomputed correlation matrix (it describes the legacy set) and keeps every other analytics field", () => {
    const out = bookRiskInput(perKeyPayload());
    const analytics = out.analytics as Record<string, unknown> | null;
    expect(analytics).not.toBeNull();
    expect(analytics).not.toHaveProperty("correlation_matrix");
    expect(analytics?.keepMe).toBe(42);
  });

  it("a null analytics stays null", () => {
    expect(bookRiskInput(perKeyPayload({ analytics: null })).analytics).toBeNull();
  });
});
