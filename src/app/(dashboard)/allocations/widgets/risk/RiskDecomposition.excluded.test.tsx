import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { RiskDecomposition } from "./RiskDecomposition";
import { bookRiskInput } from "../lib/book-risk-input";
import type { TimeframeKey } from "../../lib/types";

// ---------------------------------------------------------------------------
// Phase 293 EXPO-03 (SC-4) - a key that holds capital and is not in the risk
// decomposition is named under it, with the reason.
//
// Why this matters: the split is drawn over the keys it can weigh and always
// adds up to 100%. A key left out without a word reads as a key with no risk.
// ---------------------------------------------------------------------------

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

afterEach(cleanup);

const base = { timeframe: "1YTD" as TimeframeKey, width: 0, height: 0 };

const series = (seed: number) =>
  Array.from({ length: 28 }, (_, i) => ({
    date: `2027-02-${String(i + 1).padStart(2, "0")}`,
    value: (((i * seed) % 11) - 5) / 1000,
  }));

const apiKey = (id: string) => ({ id, exchange: "binance", label: id });
const terminal = (apiKeyId: string, levelUsd: number) => ({
  apiKeyId,
  levelUsd,
  pricedThrough: "2027-03-15",
  readingDay: null,
  basis: null,
});
const notPriced = (apiKeyId: string, day: string) => ({
  apiKeyId,
  label: `Binance — ${apiKeyId}`,
  kind: "dated",
  day,
  input: null,
});

/**
 * A and E: capital and returns. B: capital, no returns. C: returns, not priced
 * on the latest day. D: returns and no row in the allocation (a dust key).
 */
function book(over: Partial<Record<string, unknown>> = {}) {
  return {
    strategies: [],
    analytics: null,
    apiKeys: ["A", "B", "C", "D", "E", "F"].map(apiKey),
    holdingsSummary: [],
    perKeyReturnsByApiKeyId: { A: series(3), C: series(5), D: series(7), E: series(9) },
    contributingApiKeyIds: ["A", "C", "D", "E"],
    keyTerminals: [terminal("A", 60_000), terminal("B", 30_000), terminal("E", 40_000)],
    unpricedNativeAccounts: [notPriced("C", "2027-03-15")],
    equityHistoryState: "ready",
    equityDailyReturns: series(3),
    ...over,
  } as unknown as MyAllocationDashboardPayload;
}

const draw = (payload: MyAllocationDashboardPayload) =>
  render(<RiskDecomposition data={bookRiskInput(payload)} {...base} />).container;

const names = () =>
  [...screen.getByRole("table").querySelectorAll("tbody tr")].map(
    (tr) => tr.querySelector("td")?.textContent,
  );
const lines = (container: HTMLElement, id: string) =>
  [...container.querySelectorAll(`[data-degrade-id="${id}"]`)].map((n) => n.textContent);

const NO_RETURNS = "allocation.risk.no-returns-excluded";
const NOT_PRICED = "allocation.risk.not-priced-excluded";

describe("RiskDecomposition - the keys it leaves out are named", () => {
  it("weighs the keys with a capital level and returns, and no other", () => {
    draw(book());
    expect(names()).toEqual(["Binance — A", "Binance — E"]);
  });

  it("B is not in the decomposition or the matrix, and the line says it has no returns", () => {
    expect(lines(draw(book()), NO_RETURNS)).toEqual([
      "Binance — B is not in the decomposition or the correlation matrix: it has no daily returns yet.",
    ]);
  });

  it("C is not priced for the latest day, so the line names the day and says it has no weight", () => {
    expect(lines(draw(book()), NOT_PRICED)).toEqual([
      "Binance — C is not in the decomposition: it is not priced for Mar\u00a015,\u00a02027, so it has no weight.",
    ]);
  });

  it("a key with returns and no row in the allocation is not named here", () => {
    expect(draw(book()).textContent).not.toContain("Binance — D");
  });

  it("two keys left out for one reason share one line, in label order", () => {
    const container = draw(
      book({
        // B holds more than F, and F comes first in the lists.
        keyTerminals: [terminal("F", 90_000), terminal("A", 60_000), terminal("B", 30_000)],
        unpricedNativeAccounts: [notPriced("E", "2027-03-15"), notPriced("C", "2027-03-15")],
      }),
    );
    expect(lines(container, NO_RETURNS)).toEqual([
      "Binance — B and Binance — F are not in the decomposition or the correlation matrix: they have no daily returns yet.",
    ]);
    expect(lines(container, NOT_PRICED)).toEqual([
      "Binance — C and Binance — E are not in the decomposition: they are not priced for Mar\u00a015,\u00a02027, so they have no weight.",
    ]);
  });

  it("two keys not priced for different days get one line per day", () => {
    const container = draw(
      book({
        keyTerminals: [terminal("A", 60_000)],
        unpricedNativeAccounts: [notPriced("C", "2027-03-15"), notPriced("E", "2027-03-14")],
      }),
    );
    expect(lines(container, NOT_PRICED)).toEqual([
      "Binance — E is not in the decomposition: it is not priced for Mar\u00a014,\u00a02027, so it has no weight.",
      "Binance — C is not in the decomposition: it is not priced for Mar\u00a015,\u00a02027, so it has no weight.",
    ]);
  });

  it("with no key left to weigh, the keys are still named under the empty line", () => {
    const container = draw(book({ keyTerminals: [terminal("B", 30_000)] }));
    expect(container.textContent).toContain("No strategy data for risk decomposition");
    expect(lines(container, NO_RETURNS)).toHaveLength(1);
    expect(lines(container, NOT_PRICED)).toHaveLength(1);
  });

  it("capital levels not known: no key is called left out", () => {
    const container = draw(book({ keyTerminals: null }));
    expect(lines(container, NO_RETURNS)).toEqual([]);
    expect(lines(container, NOT_PRICED)).toEqual([]);
  });
});
