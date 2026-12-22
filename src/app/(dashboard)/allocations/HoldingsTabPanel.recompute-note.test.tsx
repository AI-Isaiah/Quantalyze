import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/**
 * Phase 294 KEYREMOVAL (KEY-01, UI-SPEC S8.4). The Holdings tab shows the same
 * pending-recompute note above the Exposure section, whose figures do not include the key
 * change yet. Each arm fails if the note is not mounted, moves out of its place between
 * Positions and Exposure, or shows with nothing pending.
 */

vi.mock("@/components/portfolio/PortfolioOptimizer", () => ({
  default: () => <div data-testid="portfolio-optimizer-mock" />,
}));

import { HoldingsTabPanel } from "./HoldingsTabPanel";
import { EMPTY_EXPOSURE } from "./lib/exposure-props";
import type { RecomputeNoteLine } from "@/lib/recompute-state";

const LINE: RecomputeNoteLine = {
  keyId: "key-a",
  keyLabel: "Main",
  action: "disconnected",
  changedAt: "2026-10-01T11:00:00+00:00",
  state: "pending",
  figuresComputedAt: "2026-09-30T00:45:00+00:00",
  scheduleTimeUtc: "00:40",
  nextRunDay: "2026-10-03",
};

const payload = {
  portfolio: null,
  analytics: null,
  apiKeys: [{ id: "key-a", sync_status: "complete", exchange: "binance", label: "Main" }],
  alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
  outcomes: [],
  holdingsSummary: [],
  snapshotCount: 30,
  allKeysStale: false,
  lastSyncAt: null,
  hasSyncing: false,
  equityDailyPoints: [],
  activeVenues: [],
  flaggedHoldings: [],
  matchDecisionsByHoldingRef: {},
  strategies: [],
  liveBaselineMetrics: null,
  exposure: EMPTY_EXPOSURE,
};

function renderPanel(extra: Record<string, unknown> = {}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return render(<HoldingsTabPanel {...({ ...payload, ...extra } as any)} />);
}

const exposure = () => document.querySelector('section[aria-label="Exposure"]') as HTMLElement;

describe("HoldingsTabPanel: the pending-recompute note sits above Exposure (S8.4)", () => {
  it("one pending line: the note follows Positions and precedes the Exposure section", () => {
    renderPanel({ recomputeNotes: [LINE] });
    const note = screen.getByTestId("recompute-note");
    expect(note.textContent).toContain("after Main was disconnected");
    const positions = document.querySelector("section#positions") as HTMLElement;
    expect(positions.contains(note)).toBe(false);
    expect(exposure().contains(note)).toBe(false);
    expect(positions.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.compareDocumentPosition(exposure()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ["null (the read failed)", { recomputeNotes: null }],
    ["an empty list", { recomputeNotes: [] }],
    ["absent from the payload", {}],
  ])("recomputeNotes %s: no note, and Exposure still renders", (_, extra) => {
    renderPanel(extra);
    expect(exposure()).not.toBeNull();
    expect(screen.queryByTestId("recompute-note")).toBeNull();
  });
});
