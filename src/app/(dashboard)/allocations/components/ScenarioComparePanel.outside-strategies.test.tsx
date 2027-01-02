import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

import { ScenarioComparePanel, type ScenarioComparePanelProps } from "./ScenarioComparePanel";
import type { SavedScenarioListRow } from "./SavedScenariosList";
import { SCENARIO_SCHEMA_VERSION, type ScenarioDraft } from "../lib/scenario-state";
import { resolveSharedScenario } from "@/app/scenario-share/[token]/share-resolve";
import { formatPercent } from "@/lib/utils";

// 311 review A-2: a strategy added from Browse is not in the allocation, so the panel had
// no returns for it. A 50/50 scenario of one own and one added strategy printed the own
// strategy's figures alone. Real engine and real codec here; only the network is a stub.

const OWN = "31100000-0000-4000-8000-0000000000a1";
const ADDED = "31100000-0000-4000-8000-0000000000a2";

const series = (from: string, days: number, cycle: number[]) => {
  const t0 = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => ({
    date: new Date(t0 + i * 86_400_000).toISOString().slice(0, 10),
    value: cycle[i % cycle.length],
  }));
};
const SERIES: Record<string, { date: string; value: number }[]> = {
  [OWN]: series("2025-01-01", 300, [0.01, -0.008, 0.006]),
  [ADDED]: series("2025-02-01", 300, [-0.004, 0.003, 0.002]),
};

const draft: ScenarioDraft = {
  schema_version: SCENARIO_SCHEMA_VERSION,
  init_holdings_fingerprint: "",
  toggleByScopeRef: { [OWN]: true, [ADDED]: true },
  addedStrategies: [
    { id: OWN as never, name: "Own", markets: [], strategy_types: [] },
    { id: ADDED as never, name: "Added", markets: [], strategy_types: [] },
  ],
  weightOverrides: { [OWN]: 0.5, [ADDED]: 0.5 },
  memberKeyIds: [],
  lastEditedAt: "2026-12-23T00:00:00.000Z",
};
const row = (id: string): SavedScenarioListRow =>
  ({ id, name: id, schema_version: SCENARIO_SCHEMA_VERSION, created_at: "", updated_at: "", draft }) as SavedScenarioListRow;

const payload = {
  holdingsSummary: [],
  strategies: [
    {
      strategy: {
        id: OWN,
        disclosure_tier: "public",
        strategy_analytics: { daily_returns: SERIES[OWN] },
      },
    },
  ],
} as unknown as ScenarioComparePanelProps["payload"];

const shared = resolveSharedScenario({
  name: "s",
  draft,
  schema_version: SCENARIO_SCHEMA_VERSION,
  series: [OWN, ADDED].map((id) => ({ strategy_id: id, daily_returns: SERIES[id] })),
});
if (shared.kind !== "ok") throw new Error("fixture");
const SHARED_DD = formatPercent(shared.metrics.max_drawdown);
const OWN_ALONE = resolveSharedScenario({
  name: "s",
  draft: { ...draft, toggleByScopeRef: { [OWN]: true, [ADDED]: false } },
  schema_version: SCENARIO_SCHEMA_VERSION,
  series: [{ strategy_id: OWN, daily_returns: SERIES[OWN] }],
});
const OWN_ALONE_DD = OWN_ALONE.kind === "ok" ? formatPercent(OWN_ALONE.metrics.max_drawdown) : "";

let answer: (r: unknown) => void;
const fetchMock = vi.fn(
  (_url: string, _init?: unknown) => new Promise((resolve) => (answer = resolve)),
);

describe("ScenarioComparePanel — strategies outside the allocation (311)", () => {
  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const mount = () =>
    render(
      <ScenarioComparePanel selectedRows={[row("A"), row("B")]} includeLiveBook={false} payload={payload} />,
    );

  it("prints the shared page's figure once the added strategy's returns are in, and no figure before", async () => {
    expect(SHARED_DD).not.toBe(OWN_ALONE_DD); // the fixture can tell the two apart
    const { container } = mount();
    expect(screen.getAllByText("Loading returns…")).toHaveLength(2);
    expect(container.textContent).not.toContain(OWN_ALONE_DD);
    expect(fetchMock).toHaveBeenCalledTimes(1); // both columns share one request
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/strategies/${ADDED}/returns`);

    await act(async () =>
      answer({ ok: true, status: 200, json: async () => ({ daily_returns: SERIES[ADDED] }) }),
    );
    await waitFor(() => expect(screen.getAllByText(SHARED_DD)).toHaveLength(2));
    expect(container.textContent).not.toContain("not included");
    expect(container.textContent).not.toContain(OWN_ALONE_DD);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("the weekend marker the returns route sends reaches the column's volatility", async () => {
    // The added strategy alone, so its marker alone decides the clock.
    const alone = { ...draft, toggleByScopeRef: { [OWN]: false, [ADDED]: true } };
    const withMarker = (marker: "closed" | "open") => {
      const r = resolveSharedScenario(
        { name: "s", draft: alone, schema_version: SCENARIO_SCHEMA_VERSION, series: [{ strategy_id: ADDED, daily_returns: SERIES[ADDED] }] },
        { [ADDED]: "traditional" }, {}, {}, null, {}, {}, { [ADDED]: marker },
      );
      if (r.kind !== "ok") throw new Error("fixture");
      return formatPercent(r.metrics.volatility);
    };
    expect(withMarker("closed")).not.toBe(withMarker("open"));
    for (const marker of ["closed", "open"] as const) {
      const rows = ["A", "B"].map((id) => ({ ...row(id), draft: alone }));
      render(<ScenarioComparePanel selectedRows={rows} includeLiveBook={false} payload={payload} />);
      await act(async () =>
        answer({
          ok: true,
          status: 200,
          json: async () => ({ daily_returns: SERIES[ADDED], asset_class: "traditional", weekend_market: marker }),
        }),
      );
      await waitFor(() => expect(screen.getAllByText(withMarker(marker))).toHaveLength(2));
      cleanup();
    }
  });

  it("says so when the returns cannot be loaded, instead of printing the rest of the blend", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = mount();
    await act(async () => answer({ ok: false, status: 500 }));
    await waitFor(() =>
      expect(screen.getAllByText(/Returns could not be loaded/)).toHaveLength(2),
    );
    expect(container.textContent).not.toContain(OWN_ALONE_DD);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("a strategy that has no returns yet is said to be left out, next to the figures without it", async () => {
    mount();
    await act(async () =>
      answer({ ok: true, status: 200, json: async () => ({ daily_returns: [], series_state: "computing" }) }),
    );
    await waitFor(() => expect(screen.getAllByText(OWN_ALONE_DD)).toHaveLength(2));
    expect(screen.getAllByText("1 selected strategy not included")).toHaveLength(2);
  });

  it("a strategy that is no longer available (404) is left out, not a reason to reload", async () => {
    mount();
    await act(async () => answer({ ok: false, status: 404 }));
    await waitFor(() =>
      expect(screen.getAllByText("1 selected strategy not included")).toHaveLength(2),
    );
    expect(screen.getAllByText(OWN_ALONE_DD)).toHaveLength(2);
    expect(screen.queryByText(/Reload the page/)).toBeNull();
  });

  it("under the sample floor, and for a book key outside the window, the left-out line still shows", () => {
    const K1 = "key-long";
    const K2 = "key-late";
    const bookDraft = {
      ...draft,
      addedStrategies: [],
      toggleByScopeRef: {},
      weightOverrides: {},
      memberKeyIds: [K1, K2, "manager-key"],
      window: { start: "2025-01-01", end: "2025-02-14" }, // 45 days, before K2 starts
    };
    render(
      <ScenarioComparePanel
        selectedRows={[
          { ...row("A"), draft: bookDraft },
          { ...row("B"), draft: bookDraft },
        ]}
        includeLiveBook={false}
        payload={
          {
            ...payload,
            holdingsSummary: [K1, K2].map((id) => ({
              symbol: "BTC",
              venue: "binance",
              holding_type: "spot",
              value_usd: 100,
              api_key_id: id,
            })),
            perKeyReturnsByApiKeyId: {
              [K1]: SERIES[OWN],
              [K2]: series("2025-03-01", 100, [0.001]),
            },
            eligibleApiKeyIds: [K1, K2, "manager-key"],
            contributingApiKeyIds: [K1, K2],
          } as unknown as ScenarioComparePanelProps["payload"]
        }
      />,
    );
    // K2 only: the manager key is kept out on purpose and is not "left out".
    expect(screen.getAllByText("1 selected strategy not included")).toHaveLength(2);
    expect(screen.getAllByText(/Not enough history/i).length).toBeGreaterThan(0);
  });

  it("a strategy that is switched off is neither fetched nor waited for", () => {
    const off = { ...row("A"), draft: { ...draft, toggleByScopeRef: { [OWN]: true, [ADDED]: false } } };
    render(
      <ScenarioComparePanel selectedRows={[off, { ...off, id: "B", name: "B" }]} includeLiveBook={false} payload={payload} />,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getAllByText(OWN_ALONE_DD)).toHaveLength(2);
  });
});
