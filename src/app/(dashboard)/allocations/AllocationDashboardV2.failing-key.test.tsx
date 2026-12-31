import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { AllocationDashboardV2 } from "./AllocationDashboardV2";
import type { MyAllocationDashboardPayload } from "@/lib/queries";

// ---------------------------------------------------------------------------
// Phase 186 plan 08 (D-03, D-05, D-07, SC-4). When the compose stopped counting
// a key, or holds the book at its last complete read, the Overview names the
// key (the owner's own label) and the day the total counts it through, in the
// founder-approved sentences. Muted, never a warning.
//
// Phase 289 plan 08 (G7, BAUM-03): those sentences MOVED into S3 "Not in AUM", one line
// per key (the old note joined keys sharing a clause), and the old
// `dashboard-failing-key-note` mount is gone, so one fact prints once. The sentences
// are the registry's, unchanged.
// ---------------------------------------------------------------------------

import { vi } from "vitest";

vi.mock("@/components/portfolio/InsightStrip", () => ({
  InsightStrip: () => <div data-testid="mock-insight-strip" />,
}));
vi.mock("./components/AlertBanner", () => ({
  AlertBanner: () => <div data-testid="mock-alert-banner" />,
}));
vi.mock("./widgets/performance/EquityChart", () => ({
  default: () => <div data-testid="mock-equity-chart" />,
}));
vi.mock("@/app/factsheet/[id]/v2/factsheet-context", () => ({
  FactsheetProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/app/factsheet/[id]/v2/FactsheetView", () => ({
  FactsheetBody: () => <div data-testid="mock-factsheet-body" />,
}));
vi.mock("@/lib/factsheet/allocator-portfolio-payload", () => ({
  buildAllocatorPortfolioFactsheetPayload: () => null,
}));

const baseProps = {
  portfolio: {
    id: "p1",
    user_id: "u1",
    name: "Test Portfolio",
    description: null,
    created_at: "2023-01-01T00:00:00Z",
    is_test: false,
  },
  strategies: [],
  analytics: {
    total_aum: 100_000,
    return_ytd: 0.1,
    return_mtd: 0.01,
    portfolio_sharpe: 1.2,
    portfolio_max_drawdown: -0.05,
    portfolio_volatility: 0.15,
    avg_pairwise_correlation: 0.25,
    attribution_breakdown: null,
  } as never,
  apiKeys: [
    {
      id: "k1",
      exchange: "okx",
      is_active: true,
      sync_status: "complete",
      last_sync_at: "2026-05-28T11:00:00Z",
      sync_error: null,
      disconnected_at: null,
      label: "OKX Key",
    },
  ] as never,
  holdingsSummary: [
    {
      symbol: "BTC",
      quantity: 1,
      mark_price_usd: 50_000,
      value_usd: 50_000,
      venue: "okx",
      holding_type: "spot",
      api_key_id: "k1",
      side: null,
      entry_price: null,
      unrealized_pnl_usd: null,
    },
  ] as never,
  flaggedHoldings: [],
  equityDailyPoints: [],
  activeVenues: [],
  snapshotCount: 0,
  allocator_id: "alloc-1",
  alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
  allKeysStale: false,
  lastSyncAt: "2026-05-28T11:00:00Z",
  hasSyncing: false,
} as unknown as MyAllocationDashboardPayload;

type Exit = NonNullable<MyAllocationDashboardPayload["failingKeyExits"]>[number];
const E = (
  label: string,
  reason: Exit["reason"] = "sync_failing",
  day: string | null = "2026-06-03",
): Exit => ({ apiKeyId: `id-${label}`, label, reason, day });

const TID = "aum-not-in-aum";
const OLD_TID = "dashboard-failing-key-note";

// Phase 199 plan 03 (CD-05): each clause ends with its one action, per clause kind.
const ACT_FAILING = "Reconnect the key on the Exchanges page.";
const ACT_INCOMPLETE =
  "Wait for the next sync, or reconnect the key on the Exchanges page if this persists.";
const ACT_UNDATED = "Reconnect the key on the Exchanges page or wait for the next sync.";

function renderWith(
  exits: Exit[] | undefined,
  state: "ready" | "rebuilding" = "ready",
) {
  return render(
    <AllocationDashboardV2
      {...baseProps}
      equityHistoryState={state}
      failingKeyExits={exits}
    />,
  );
}

/** The S3 lines, one <p> per key. */
const linesOf = () =>
  Array.from(screen.getByTestId(TID).querySelectorAll("p[data-degrade-id]")) as HTMLElement[];

describe("AllocationDashboardV2: the key the total stopped counting is named in S3 (186 SC-4, 289-08 G7)", () => {
  afterEach(() => cleanup());

  it("one sync-failing key: the approved sentence with the label and the formatted day", () => {
    renderWith([E("Main")]);
    const [line, ...rest] = linesOf();
    expect(rest).toHaveLength(0);
    expect(line.textContent).toBe(
      "The total counts Main through Jun\u00a03,\u00a02026: its exchange key is failing to sync, so its capital is no longer counted after that day. " + ACT_FAILING,
    );
    expect(line.getAttribute("role")).toBeNull();
    expect(line.tagName).toBe("P");
    expect(line.className).toContain("max-w-prose");
    expect(line.className).toContain("text-sm text-text-secondary");
    expect(screen.getByTestId(TID).firstElementChild?.textContent).toBe("Not in AUM");
  });

  it("a read that came back incomplete: the total holds the last complete day", () => {
    renderWith([E("Main", "read_incomplete")]);
    expect(linesOf()[0].textContent).toBe(
      "The total counts Main through Jun\u00a03,\u00a02026: the latest read of its exchange history came back incomplete, so the total holds its last complete day. " + ACT_INCOMPLETE,
    );
  });

  it("no day (the key never counted): the total leaves it out, for either reason", () => {
    renderWith([E("Main", "sync_failing", null)]);
    expect(linesOf()[0].textContent).toBe(
      "The total leaves out Main: its exchange key has not returned a complete history yet. " + ACT_UNDATED,
    );
    cleanup();
    renderWith([E("Main", "read_incomplete", null)]);
    expect(linesOf()[0].textContent).toBe(
      "The total leaves out Main: its exchange key has not returned a complete history yet. " + ACT_UNDATED,
    );
  });

  it("keys sharing a reason and a day get one line each (S3 is one <p> per key), ordered by label", () => {
    renderWith([E("Main"), E("Alpha"), E("Zed")]);
    expect(linesOf().map((l) => l.textContent)).toEqual(
      ["Alpha", "Main", "Zed"].map(
        (label) =>
          `The total counts ${label} through Jun\u00a03,\u00a02026: its exchange key is failing to sync, so its capital is no longer counted after that day. ` +
          ACT_FAILING,
      ),
    );
  });

  it("keys that differ in day or reason each get their own line, tied to their own day, ordered by label", () => {
    renderWith([
      E("Main", "sync_failing", "2026-06-03"),
      E("Alpha", "sync_failing", "2026-06-01"),
      E("Zed", "read_incomplete", "2026-06-03"),
      E("Beta", "sync_failing", null),
      E("Gamma", "read_incomplete", null),
    ]);
    expect(linesOf().map((l) => l.textContent)).toEqual([
      "The total counts Alpha through Jun\u00a01,\u00a02026: its exchange key is failing to sync, so its capital is no longer counted after that day. " + ACT_FAILING,
      "The total leaves out Beta: its exchange key has not returned a complete history yet. " + ACT_UNDATED,
      "The total leaves out Gamma: its exchange key has not returned a complete history yet. " + ACT_UNDATED,
      "The total counts Main through Jun\u00a03,\u00a02026: its exchange key is failing to sync, so its capital is no longer counted after that day. " + ACT_FAILING,
      "The total counts Zed through Jun\u00a03,\u00a02026: the latest read of its exchange history came back incomplete, so the total holds its last complete day. " + ACT_INCOMPLETE,
    ]);
  });

  it("each clause kind carries its own registry id, and each line its own action link", () => {
    renderWith([
      E("Main", "sync_failing", "2026-06-03"),
      E("Zed", "read_incomplete", "2026-06-03"),
      E("Beta", "sync_failing", null),
    ]);
    const note = screen.getByTestId(TID);
    expect(linesOf().map((n) => n.getAttribute("data-degrade-id"))).toEqual([
      "allocation.failing-key-undated",
      "allocation.failing-key-sync-failing",
      "allocation.failing-key-read-incomplete",
    ]);
    // One reconnect link per line: the action is a link, not just words.
    expect(note.querySelectorAll('a[href="/profile?tab=exchanges"]')).toHaveLength(3);
  });

  // Phase 289 plan 08 (G7, Rule 9; N8-D): one fact, one sentence. The note's old mount is gone,
  // and a failing-key line renders nowhere but inside S3.
  it("once: no element carries the old note's test id, and the failing-key ids appear only inside S3", () => {
    const { container } = renderWith([E("Main"), E("Zed", "read_incomplete"), E("Beta", "sync_failing", null)]);
    expect(container.querySelector(`[data-testid="${OLD_TID}"]`)).toBeNull();
    const all = Array.from(container.querySelectorAll('[data-degrade-id^="allocation.failing-key-"]'));
    expect(all).toHaveLength(3);
    const s3 = screen.getByTestId(TID);
    for (const el of all) expect(s3.contains(el)).toBe(true);
  });

  // Founder rule (CD-05): a revoked key affects only itself. With two keys on the
  // book and only K1 failing, the note names K1 and never K2, and says nothing
  // about "your keys" or "your book".
  it("dead key: with two keys and one failing, the note names only the failing key", () => {
    const keyRow = (id: string, label: string) => ({
      id,
      exchange: "okx",
      label,
      is_active: true,
      sync_status: "error",
      last_sync_at: null,
      sync_error: null,
      disconnected_at: null,
    });
    render(
      <AllocationDashboardV2
        {...baseProps}
        apiKeys={[keyRow("id-K1", "K1"), keyRow("id-K2", "K2")] as never}
        equityHistoryState="ready"
        failingKeyExits={[E("K1")]}
      />,
    );
    const text = screen.getByTestId(TID).textContent ?? "";
    expect(text).toContain("K1");
    expect(text).not.toContain("K2");
    expect(text).not.toMatch(/your keys|your book/i);
  });

  it("renders nothing while the book is rebuilding, whatever the list holds", () => {
    renderWith([E("Main")], "rebuilding");
    expect(screen.queryByTestId(TID)).toBeNull();
    expect(screen.queryByTestId(OLD_TID)).toBeNull();
  });

  // Phase 198 plan 09 (D-01, one fact one sentence). The missing-data message
  // names a key for its range, so S3 must not name it again; an exit the message
  // does not name keeps its sentence. Without the filter the same key would be
  // named twice, in two phrasings, one line apart.
  describe("a key the missing-data message names is not named again by S3", () => {
    const keyRow = (id: string, label: string) => ({
      id,
      exchange: "okx",
      label,
      is_active: true,
      sync_status: "error",
      last_sync_at: null,
      sync_error: null,
      disconnected_at: null,
    });
    const gapFor = (id: string) => ({
      apiKeyIds: [id],
      cause: "sync_failing" as const,
      firstMissingDay: "2026-06-04",
      ranges: [{ from: "2026-06-04", to: "2026-06-10" }],
    });
    const GAP_LINE =
      "OKX \u2014 Main: no data for Jun\u00a04,\u00a02026 \u2013 Jun\u00a010,\u00a02026. Reconnect the key on the Exchanges page or wait for the next sync.";

    function renderGaps(exits: Exit[], gaps: ReturnType<typeof gapFor>[] | undefined) {
      return render(
        <AllocationDashboardV2
          {...baseProps}
          apiKeys={[keyRow("id-Main", "Main"), keyRow("id-Zed", "Zed")] as never}
          equityHistoryState="ready"
          failingKeyExits={exits}
          keyDataGaps={gaps}
        />,
      );
    }

    it("K1 named by a gap: the message names K1 and S3 does not render", () => {
      renderGaps([E("Main")], [gapFor("id-Main")]);
      expect(screen.getByTestId("overview-missing-data").textContent).toContain(GAP_LINE);
      expect(screen.queryByTestId(TID)).toBeNull();
    });

    it("a second exit with no gap entry: S3 renders and names that key only", () => {
      renderGaps([E("Main"), E("Zed")], [gapFor("id-Main")]);
      expect(screen.getByTestId("overview-missing-data").textContent).toContain(GAP_LINE);
      const [line, ...rest] = linesOf();
      expect(rest).toHaveLength(0);
      expect(line.textContent).toBe(
        "The total counts OKX \u2014 Zed through Jun\u00a03,\u00a02026: its exchange key is failing to sync, so its capital is no longer counted after that day. " + ACT_FAILING,
      );
      expect(line.textContent).not.toContain("Main");
    });

    it("a gap whose key the owner's list does not label names nothing, so S3 keeps that key", () => {
      renderGaps([E("Ghost")], [gapFor("id-Ghost")]);
      expect(screen.queryByTestId("overview-missing-data")).toBeNull();
      expect(screen.getByTestId(TID).textContent).toContain("Ghost");
    });

    it("no gaps at all (a legacy payload): S3 renders the line exactly as the note did", () => {
      renderGaps([E("Main")], undefined);
      expect(screen.queryByTestId("overview-missing-data")).toBeNull();
      expect(linesOf()[0].textContent).toBe(
        "The total counts OKX \u2014 Main through Jun\u00a03,\u00a02026: its exchange key is failing to sync, so its capital is no longer counted after that day. " + ACT_FAILING,
      );
    });
  });

  it("renders nothing when the list is empty or absent", () => {
    renderWith([]);
    expect(screen.queryByTestId(TID)).toBeNull();
    cleanup();
    renderWith(undefined);
    expect(screen.queryByTestId(TID)).toBeNull();
  });
});

describe("AllocationDashboardV2: the only account lost everything (302, founder ruling 2026-12-30)", () => {
  afterEach(() => cleanup());

  it("AUM reads $0, the account keeps its row, and it is named with the day", () => {
    const { container } = render(
      <AllocationDashboardV2
        {...baseProps}
        equityHistoryState="ready"
        equityDailyPoints={[
          { date: "2026-06-04", value: 21_000 },
          { date: "2026-06-05", value: 0 },
        ]}
        equityDailyReturns={[
          { date: "2026-06-04", value: 0 },
          { date: "2026-06-05", value: -1 },
        ]}
        keyTerminals={[
          { apiKeyId: "k1", levelUsd: 0, pricedThrough: "2026-06-05", readingDay: null, basis: null },
        ]}
        noCapitalExitedKeys={[{ apiKeyId: "k1", reason: "nonpositive", day: "2026-06-05" }]}
      />,
    );
    expect(linesOf().map((l) => l.textContent)).toEqual([
      "OKX — OKX Key: no capital since Jun\u00a05,\u00a02026: the account's equity is zero or below. Check it on the Exchanges page.",
    ]);
    expect(container.textContent).not.toMatch(/NaN|Infinity/);
  });
});
