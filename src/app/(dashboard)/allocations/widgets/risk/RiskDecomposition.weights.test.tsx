import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type React from "react";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { RiskDecomposition } from "./RiskDecomposition";
import { bookRiskInput } from "../lib/book-risk-input";
import type { TimeframeKey } from "../../lib/types";

// ---------------------------------------------------------------------------
// Phase 293 EXPO-03 (SC-4) - the risk decomposition weighs each key by its
// capital in the allocation, and shows that weight.
//
// Why this matters: the weights used to come from holdings rows. Deribit
// reports none, so a key holding most of the capital weighed 0 and the split
// showed all the risk on the other keys, with nothing on screen to say so.
//
// These cases read the weight TABLE: Recharts renders no tooltip in jsdom.
// ResponsiveContainer measures 0x0 in jsdom, so it is sized here (the idiom of
// RiskDecomposition.names.test.tsx).
// ---------------------------------------------------------------------------

vi.mock("recharts", async () => {
  const actual = await vi.importActual<typeof import("recharts")>("recharts");
  const { cloneElement } = await import("react");
  return {
    ...actual,
    ResponsiveContainer: ({
      children,
    }: {
      children: React.ReactElement<{ width?: number; height?: number }>;
    }) => cloneElement(children, { width: 400, height: 300 }),
  };
});
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

afterEach(cleanup);

const base = { timeframe: "1YTD" as TimeframeKey, width: 0, height: 0 };

// Two 28-day series of plus or minus 1%, each with mean 0. SERIES_1 flips every
// day and SERIES_2 every second day, so their products cancel in every 4 days:
// equal variance v, covariance 0. A key's risk contribution is then
// w^2 / (sum of w^2), which the literals below work out by hand.
const day = (i: number) => `2026-01-${String(i + 1).padStart(2, "0")}`;
const SERIES_1 = Array.from({ length: 28 }, (_, i) => ({
  date: day(i),
  value: i % 2 === 0 ? 0.01 : -0.01,
}));
const SERIES_2 = Array.from({ length: 28 }, (_, i) => ({
  date: day(i),
  value: i % 4 < 2 ? 0.01 : -0.01,
}));

const K1 = "key-aaaa-1111";
const K2 = "key-bbbb-2222";
const LABEL_1 = "Binance — Main";
const LABEL_2 = "Deribit — Options";

const terminal = (apiKeyId: string, levelUsd: number) => ({
  apiKeyId,
  levelUsd,
  pricedThrough: "2026-01-28",
  readingDay: null,
  basis: null,
});

/** Two connected keys with returns; only K1 has a holdings row, as Deribit reports none. */
function book(
  over: Partial<Record<string, unknown>> = {},
): MyAllocationDashboardPayload {
  return {
    strategies: [],
    analytics: null,
    apiKeys: [
      { id: K1, exchange: "binance", label: "Main" },
      { id: K2, exchange: "deribit", label: "Options" },
    ],
    perKeyReturnsByApiKeyId: { [K1]: SERIES_1, [K2]: SERIES_2 },
    allocatorEligibleApiKeyIds: [K1, K2],
    holdingsSummary: [
      {
        symbol: "BTC",
        quantity: 1,
        mark_price_usd: null,
        value_usd: 1000,
        venue: "binance",
        holding_type: "spot",
        api_key_id: K1,
        side: "flat",
        entry_price: null,
        unrealized_pnl_usd: null,
      },
    ],
    equityHistoryState: "ready",
    equityDailyReturns: SERIES_1,
    ...over,
  } as unknown as MyAllocationDashboardPayload;
}

const draw = (payload: MyAllocationDashboardPayload) =>
  render(<RiskDecomposition data={bookRiskInput(payload)} {...base} />);

/** The weight table's body, one array of cell texts per row. */
function tableRows(): string[][] {
  const table = within(
    screen.getByRole("region", { name: /^Risk decomposition/ }),
  ).getByRole("table");
  return [...table.querySelectorAll("tbody tr")].map((tr) =>
    [...tr.querySelectorAll("td")].map((td) => td.textContent ?? ""),
  );
}

const barNames = (container: HTMLElement) =>
  [
    ...container.querySelectorAll(
      ".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value",
    ),
  ].map((t) => t.textContent);

describe("RiskDecomposition - capital-share weights (EXPO-03)", () => {
  it("a key with capital and no holdings rows is weighted by its capital, and the table shows it", () => {
    draw(book({ keyTerminals: [terminal(K1, 60_000), terminal(K2, 40_000)] }));
    expect(tableRows()).toEqual([
      // 60,000 / 100,000. Risk: 0.6^2 / (0.6^2 + 0.4^2) = 0.36 / 0.52 = 69.23%.
      [LABEL_1, "60.0%", "69.2%"],
      // 40,000 / 100,000. Risk: 0.16 / 0.52 = 30.77%.
      [LABEL_2, "40.0%", "30.8%"],
    ]);
  });

  it("the table names its three columns", () => {
    draw(book({ keyTerminals: [terminal(K1, 60_000), terminal(K2, 40_000)] }));
    expect(
      screen.getAllByRole("columnheader").map((th) => th.textContent),
    ).toEqual(["Strategy", "Weight (capital share)", "Risk contribution"]);
  });

  it("the largest capital share comes first, in the table and in the bars", () => {
    const { container } = draw(
      book({ keyTerminals: [terminal(K1, 40_000), terminal(K2, 60_000)] }),
    );
    expect(tableRows().map((r) => r[0])).toEqual([LABEL_2, LABEL_1]);
    expect(barNames(container)).toEqual([LABEL_2, LABEL_1]);
  });

  it("a key with no capital level is left out, and the others share 100%", () => {
    draw(book({ keyTerminals: [terminal(K1, 60_000)] }));
    expect(tableRows()).toEqual([[LABEL_1, "100.0%", "100.0%"]]);
  });
});

const PENDING = "The risk decomposition appears after the next daily recompute.";
const EMPTY = "No strategy data for risk decomposition";
const oneKey = {
  apiKeys: [{ id: K1, exchange: "binance", label: "Main" }],
  perKeyReturnsByApiKeyId: { [K1]: SERIES_1 },
  allocatorEligibleApiKeyIds: [K1],
};

const barCount = (container: HTMLElement) =>
  container.querySelectorAll(".recharts-bar-rectangle").length;

// A split drawn from equal weights or from holdings looks as real as a true one.
// When the capital is not known the widget has to say so instead.
describe("RiskDecomposition - capital not known, or not usable", () => {
  it.each([
    ["null", null],
    ["absent", undefined],
  ])("two keys, capital levels %s: the pending line, and no split at all", (_state, keyTerminals) => {
    const { container } = draw(book({ keyTerminals }));
    const line = container.querySelector(
      '[data-degrade-id="allocation.risk.decomposition-pending"]',
    );
    expect(container.textContent).toBe(PENDING);
    expect(line?.textContent).toBe(PENDING);
    expect(barCount(container)).toBe(0);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("one key, capital levels not known: it is the whole allocation, 100.0% of the capital and of the risk", () => {
    const { container } = draw(book({ ...oneKey, keyTerminals: null }));
    expect(tableRows()).toEqual([[LABEL_1, "100.0%", "100.0%"]]);
    expect(barCount(container)).toBe(1);
  });

  it("two keys held and returns on one, capital levels not known: the pending line, never 100% on the one", () => {
    const { container } = draw(
      book({ ...oneKey, apiKeys: book().apiKeys, keyTerminals: null }),
    );
    expect(container.textContent).toBe(PENDING);
  });

  it.each([
    ["flat returns", SERIES_1.map(({ date }) => ({ date, value: 0 }))],
    ["one day of returns", SERIES_1.slice(0, 1)],
  ])("one strategy with %s carries all of the risk there is: 100.0%%", (_why, returns) => {
    draw(
      book({
        ...oneKey,
        perKeyReturnsByApiKeyId: { [K1]: returns },
        keyTerminals: [terminal(K1, 60_000)],
      }),
    );
    expect(tableRows()).toEqual([[LABEL_1, "100.0%", "100.0%"]]);
  });

  it("one key with a capital level reads the same", () => {
    const { container } = draw(
      book({ ...oneKey, keyTerminals: [terminal(K1, 60_000)] }),
    );
    expect(tableRows()).toEqual([[LABEL_1, "100.0%", "100.0%"]]);
    expect(barCount(container)).toBe(1);
  });

  it("two keys with exactly equal capital get equal weights, in label order", () => {
    // The payload order is reversed, so only the label can put Binance first.
    draw(
      book({
        perKeyReturnsByApiKeyId: { [K2]: SERIES_2, [K1]: SERIES_1 },
        keyTerminals: [terminal(K2, 50_000), terminal(K1, 50_000)],
      }),
    );
    expect(tableRows()).toEqual([
      [LABEL_1, "50.0%", "50.0%"],
      [LABEL_2, "50.0%", "50.0%"],
    ]);
  });

  it("a key whose capital is 0 stays in the table at 0.0%", () => {
    draw(book({ keyTerminals: [terminal(K1, 60_000), terminal(K2, 0)] }));
    expect(tableRows()).toEqual([
      [LABEL_1, "100.0%", "100.0%"],
      [LABEL_2, "0.0%", "0.0%"],
    ]);
  });

  it.each([
    ["sums to 0", 0, 0],
    ["is negative for one key", 60_000, -10_000],
    // 1e308 + 1e308 is past the largest double, so the sum is Infinity.
    ["sums past the largest number", 1e308, 1e308],
  ])("capital that %s: the shipped empty line, never equal weights", (_why, level1, level2) => {
    const { container } = draw(
      book({ keyTerminals: [terminal(K1, level1), terminal(K2, level2)] }),
    );
    expect(container.textContent).toBe(EMPTY);
  });

  it("a level that is not a number draws no split", () => {
    // The capital reader and the widget's payload check both refuse it first.
    const { container } = draw(
      book({ keyTerminals: [terminal(K1, 60_000), terminal(K2, NaN)] }),
    );
    expect(barCount(container)).toBe(0);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it.each([
    ["not known", null, ""],
    [
      "known",
      [terminal(K1, 60_000)],
      `${LABEL_1} is not in the decomposition or the correlation matrix: it has no daily returns yet.`,
    ],
  ])("no key with returns, capital %s: the shipped empty line, and each key with capital named", (_state, keyTerminals, named) => {
    const { container } = draw(book({ perKeyReturnsByApiKeyId: {}, keyTerminals }));
    expect(container.textContent).toBe(EMPTY + named);
  });
});

// The split is measured on the days every strategy shares. A key that joined last week
// cuts that window for all of them, and a covariance of one or two days is noise that
// prints like a measurement.
describe("RiskDecomposition - too few shared days to measure", () => {
  const K3 = "key-cccc-3333";
  const LABEL_3 = "OKX — New";
  const SHORT =
    "Risk contributions appear once these strategies share at least 10 days of returns.";
  const withThird = (days: number, level: number) =>
    book({
      apiKeys: [...book().apiKeys, { id: K3, exchange: "okx", label: "New" }],
      perKeyReturnsByApiKeyId: {
        [K1]: SERIES_1,
        [K2]: SERIES_2,
        [K3]: days === 0 ? [] : SERIES_1.slice(-days),
      },
      allocatorEligibleApiKeyIds: [K1, K2, K3],
      keyTerminals: [terminal(K1, 60_000), terminal(K2, 30_000), terminal(K3, level)],
    });

  it.each([1, 2, 9])("%i shared days: the weights print, each risk contribution is a dash, and the line says why", (days) => {
    const { container } = draw(withThird(days, 10_000));
    expect(tableRows()).toEqual([
      [LABEL_1, "60.0%", "—"],
      [LABEL_2, "30.0%", "—"],
      [LABEL_3, "10.0%", "—"],
    ]);
    expect(barCount(container)).toBe(0);
    expect(
      container.querySelector('[data-degrade-id="allocation.risk.few-shared-days"]')?.textContent,
    ).toBe(SHORT);
  });

  it("10 shared days: the contributions print, sum to 100, and no line renders", () => {
    const { container } = draw(withThird(10, 10_000));
    const shares = tableRows().map((r) => Number(r[2].replace("%", "")));
    expect(Math.abs(shares.reduce((a, b) => a + b, 0) - 100)).toBeLessThan(0.2);
    expect(container.textContent).not.toContain(SHORT);
  });

  it("a key with no capital does not narrow the window for the others", () => {
    draw(withThird(1, 0));
    expect(tableRows()).toEqual([
      // 60/90 and 30/90. Risk: 0.36 / (0.36 + 0.09) = 80%, and 0.09 / 0.45 = 20%.
      [LABEL_1, "66.7%", "80.0%"],
      [LABEL_2, "33.3%", "20.0%"],
      [LABEL_3, "0.0%", "0.0%"],
    ]);
  });
});
