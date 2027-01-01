/** @vitest-environment jsdom */
/**
 * Phase 313 (DP B5): a saved chart leaves the page, so it must carry what the page gives it. The old
 * export copied the <svg> alone: outside the page its CSS variables are undefined, so the curve and
 * the gridlines were not drawn at all, and nothing said whose chart it was, for which days, or where
 * the record came from.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import { parseUnitSwitch } from "@/lib/factsheet/unit-segments";
import { FactsheetProvider } from "./factsheet-context";
import { FactsheetView } from "./FactsheetView";
import { TimeSeriesChart } from "./TimeSeriesChart";
import { CHART_CONFIGS } from "./chart-configs";
import { composeChartImage } from "./chart-export";

const VARS = {
  "--color-accent": "#1B6B5A",
  "--color-text-muted": "#64748B",
  "--color-text-secondary": "#4A5568",
  "--color-text-primary": "#1A1A2E",
  "--color-border": "#E2E8F0",
  "--color-positive": "#15803D",
  "--color-negative": "#DC2626",
  "--color-surface": "#FFFFFF",
  "--color-text-2": "#4A5568",
  "--font-mono": '"Geist Mono"',
  "--font-sans": '"DM Sans"',
  "--font-serif": '"Instrument Serif"',
};

let saved: Blob[] = [];
beforeEach(() => {
  saved = [];
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined, clear: () => undefined, key: () => null, length: 0 });
  // jsdom does not inherit custom properties, so the page's values are given here.
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
    const style = real(el);
    const read = style.getPropertyValue.bind(style);
    style.getPropertyValue = (name) => (VARS as Record<string, string>)[name] ?? read(name);
    return style;
  });
  URL.createObjectURL = vi.fn((b: Blob | MediaSource) => (saved.push(b as Blob), "blob:x"));
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function payload(over: Partial<FactsheetPayload> = {}): FactsheetPayload {
  const p = buildFactsheetPayload(
    { id: "export", name: "North & South", types: ["test"], markets: ["crypto"], computedAt: "2026-12-20T00:00:00Z", trustTier: "csv_uploaded", assetClass: "crypto", ingestSource: "api" },
    Array.from({ length: 400 }, (_, i) => ({ date: new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), value: Math.sin(i / 9) * 0.01 })),
  );
  if (!p) throw new Error("fixture must build");
  return { ...p, ...over } as FactsheetPayload;
}
const mount = (p: FactsheetPayload) =>
  render(
    <FactsheetProvider payload={p} persist={false}>
      <TimeSeriesChart config={CHART_CONFIGS[0]} />
    </FactsheetProvider>,
  );

async function saveSvg(p: FactsheetPayload): Promise<Document> {
  const { container, getByRole } = mount(p);
  fireEvent.click(getByRole("button", { name: "SVG", hidden: true }));
  await waitFor(() => expect(saved).toHaveLength(1));
  // The page's own chart is back at its own width.
  expect(container.querySelector("svg")!.getAttribute("viewBox")).toBe("0 0 880 280");
  return new DOMParser().parseFromString(await saved[0].text(), "image/svg+xml");
}
const texts = (doc: Document) => Array.from(doc.querySelectorAll("text")).map((t) => t.textContent ?? "");

describe("a downloaded chart", () => {
  it("has real colours and fonts and no reference to the page", async () => {
    const doc = await saveSvg(payload());
    expect(new XMLSerializer().serializeToString(doc)).not.toContain("var(");
    const curve = Array.from(doc.querySelectorAll("path")).find((p) => p.getAttribute("stroke") === "#1B6B5A");
    expect(curve?.getAttribute("d")?.length ?? 0).toBeGreaterThan(1000);
    expect(doc.querySelector("text[font-family*='Geist Mono']")).not.toBeNull();
  });

  it("names the strategy, the chart, its lines, its days and where the record comes from", async () => {
    const all = texts(await saveSvg(payload())).join("\n");
    expect(all).toContain("North & South");
    expect(all).toContain("Cumulative");
    expect(all).toContain("BTC-USD");
    expect(all).toContain("Jan\u00a01,\u00a02025 – Feb\u00a04,\u00a02026 · Source: CSV uploaded, not verified");
    expect(all).toContain("Quantalyze");
  });

  it("does not call an unstated source anything else, nor a scenario a track record", async () => {
    expect(texts(await saveSvg(payload({ trustTier: null }))).join("\n")).toContain("Source unavailable");
    cleanup();
    saved = [];
    const scenario = texts(await saveSvg(payload({ trustTier: null, computedAt: "", strategyTypes: [] }))).join("\n");
    expect(scenario).toContain("Hypothetical scenario");
    expect(scenario).not.toContain("Source:");
  });

  it("names a record joined from several keys as a composite", async () => {
    const all = texts(await saveSvg(payload({ trustTier: null, dataQuality: { composite: true } }))).join("\n");
    expect(all).toContain("Source: Composite");
    expect(all).not.toContain("Source unavailable");
  });

  it("carries the page's conversion and missing-day sentences and says when the strategy is not published", async () => {
    const plain = texts(await saveSvg(payload())).join(" ");
    expect(plain).not.toContain("Not published");
    cleanup();
    saved = [];
    // The real page, so a renamed marker or notice is seen here.
    const page = {
      ...payload(),
      unrecoveredGaps: [{ from: "2025-05-24", to: "2025-06-30" }],
      markGapDays: ["2025-03-03"],
      dataQuality: { smallBaseMeasured: true, flowTimingDayLevel: true, degradedMembers: [{ seq: 7, venue: "okx" }] },
      unitSwitch: parseUnitSwitch({ coin: "BTC", last_usd_day: "2025-11-14", first_coin_return_day: "2025-11-15" })!,
    } as FactsheetPayload;
    const { container } = render(<FactsheetView payload={page} viewerNotice="shared_privately" />);
    const chart = container.querySelector("figure")!;
    fireEvent.click(within(chart).getByRole("button", { name: "SVG", hidden: true }));
    await waitFor(() => expect(saved).toHaveLength(1));
    const all = texts(new DOMParser().parseFromString(await saved[0].text(), "image/svg+xml")).join(" ").replace(/\s+/g, " ");
    const stated = Array.from(container.querySelectorAll("[data-image-note] p, p[data-image-note]")).map((p) => p.textContent!.replace(/\s+/g, " "));
    expect(stated.length).toBeGreaterThan(1);
    for (const day of ["May 24, 2025", "Mar 3, 2025"]) expect(stated.join(" ")).toContain(day);
    for (const sentence of stated) expect(all).toContain(sentence);
    expect(all).toContain("Some days were measured on a very small balance, so their returns can be extreme.");
    expect(all).toContain("Flow timing at day level:");
    expect(all).toContain("Part of this track record could not be included: some of its data is excluded.");
    expect(all, "a saved image names no key").not.toContain("Key 7");
    expect(all).toContain("Not published on Quantalyze and not reviewed by Quantalyze.");
  });

  it("keys the daily bars by the colours they are drawn in", async () => {
    const { getByRole } = render(
      <FactsheetProvider payload={payload()} persist={false}>
        <TimeSeriesChart config={CHART_CONFIGS.find((c) => c.kind === "bars")!} />
      </FactsheetProvider>,
    );
    fireEvent.click(getByRole("button", { name: "SVG", hidden: true }));
    await waitFor(() => expect(saved).toHaveLength(1));
    const doc = new DOMParser().parseFromString(await saved[0].text(), "image/svg+xml");
    const swatch = (label: string) =>
      Array.from(doc.querySelectorAll("text")).find((t) => t.textContent === label)?.previousElementSibling?.getAttribute("fill");
    expect(swatch("North & South, up day")).toBe(VARS["--color-positive"]);
    expect(swatch("North & South, down day")).toBe(VARS["--color-negative"]);
  });

  it("is drawn at one width whatever the screen", async () => {
    const doc = await saveSvg(payload());
    expect(doc.documentElement.getAttribute("width")).toBe("1008");
    expect(doc.querySelector("svg svg")!.getAttribute("viewBox")).toBe("0 0 960 280");
  });

  it("says so when the picture cannot be made", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // jsdom has no 2d canvas and never loads the picture, so the browser's own failure is played here.
    vi.stubGlobal("Image", class { onerror?: () => void; set src(_: string) { queueMicrotask(() => this.onerror?.()); } });
    const { getByRole, findByRole } = mount(payload());
    fireEvent.click(getByRole("button", { name: "PNG", hidden: true }));
    expect((await findByRole("alert", { hidden: true })).textContent).toContain("could not be made");
  });
});

describe("composeChartImage", () => {
  it("wraps a long name and a long legend inside the picture", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 960 280");
    document.body.appendChild(svg);
    const name = Array.from({ length: 30 }, () => "Strategy").join(" ");
    const image = composeChartImage(svg, {
      name,
      title: "Cumulative",
      legend: Array.from({ length: 12 }, (_, i) => ({ name: `A fairly long line name ${i}`, color: "var(--color-accent)" })),
      notes: ["What-if at 3× leverage, not the realized track record."],
      source: "x",
    });
    svg.remove();
    for (const t of image.querySelectorAll("text")) {
      if (t.getAttribute("text-anchor") === "end") continue;
      const right = Number(t.getAttribute("x")) + (t.textContent ?? "").length * Number(t.getAttribute("font-size")) * 0.6;
      expect(right, t.textContent ?? "").toBeLessThanOrEqual(1008 - 24 + 0.5);
    }
    expect(image.textContent).toContain("What-if at 3× leverage");
    const bottom = Math.max(...Array.from(image.querySelectorAll(":scope > text")).map((t) => Number(t.getAttribute("y"))));
    expect(Number(image.getAttribute("height"))).toBeGreaterThan(bottom);
  });
});
