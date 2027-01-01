/** @vitest-environment jsdom */
/**
 * Phase 313 (DP S2, S8, P5, P7): the caveats are what an allocator must be able to read. They were
 * 9 px, mono or italic, the notes about the data were stacked in a narrow right-aligned column, and
 * panel headings came in four styles.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import { FactsheetProvider } from "./factsheet-context";
import { FactsheetView } from "./FactsheetView";
import { TermsPanel } from "./MandatePanels";

const ROOT = join(process.cwd(), "src/app/factsheet");
const sources = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
  .map((f) => ({ f, text: readFileSync(join(ROOT, f), "utf8") }));

describe("factsheet type scale", () => {
  it("has no text below 10 px and only the ladder's letter spacing", () => {
    expect(sources.length).toBeGreaterThan(20);
    for (const { f, text } of sources) {
      expect(text, f).not.toMatch(/text-fixed-[1-9]\b|text-\[[1-9]px\]|fontSize=(\{|")[1-9]\b/);
      expect(text, f).not.toMatch(/tracking-wider|tracking-\[0\.(12|28)em\]/);
    }
  });

  it("sets italics only in the display serif, never on a caveat", () => {
    for (const { f, text } of sources) {
      for (const cls of text.match(/className="[^"]*\bitalic\b[^"]*"/g) ?? []) expect(cls, f).toContain("font-serif");
    }
  });
});

function payload(over: Partial<FactsheetPayload> = {}): FactsheetPayload {
  const p = buildFactsheetPayload(
    { id: "page-type", name: "Page type", types: ["test"], markets: ["crypto"], computedAt: "2026-12-20T00:00:00Z", trustTier: "api_verified", assetClass: "crypto", ingestSource: "api" },
    Array.from({ length: 400 }, (_, i) => ({ date: new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), value: Math.sin(i / 9) * 0.01 })),
  );
  if (!p) throw new Error("fixture must build");
  return { ...p, ...over } as FactsheetPayload;
}

describe("data notes", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("holds the notes about the data, and none is left in the date column", () => {
    render(<FactsheetView payload={payload({ analyticsUpdating: true })} />);
    const line = screen.getByTestId("factsheet-analytics-updating");
    expect(screen.getByTestId("data-notes").contains(line)).toBe(true);
  });

  it("sets the picker's caveat as a sentence, and Terms says how the returns were joined", () => {
    render(<FactsheetView payload={payload({ returnsUnit: "BTC" })} />);
    expect(screen.getByText(/BTC not available: /).className).toBe("text-caption text-text-muted");
    cleanup();
    const summed = payload({ cumulativeMethod: "arithmetic" });
    render(
      <FactsheetProvider payload={summed} persist={false}>
        <TermsPanel />
      </FactsheetProvider>,
    );
    expect(screen.getByText("Returns are added up, not compounded, and shown in percent")).toBeTruthy();
  });

  it("names a record joined from several keys as a composite, in the header and in Terms", () => {
    const joined = payload({ trustTier: null, dataQuality: { composite: true } });
    const { container } = render(<FactsheetView payload={joined} />);
    expect(container.querySelector('header [data-testid="trust-tier-label"]')?.textContent).toBe("Composite");
    cleanup();
    render(
      <FactsheetProvider payload={joined} persist={false}>
        <TermsPanel />
      </FactsheetProvider>,
    );
    expect(screen.getByText("Data source").nextElementSibling!.textContent).toBe("Composite");
  });

  it("takes no room when there is nothing to note", () => {
    render(<FactsheetView payload={payload({ tradesFetchedAt: null })} />);
    const notes = screen.getByTestId("data-notes");
    // `hidden has-[p]:grid`: shown by CSS only when a sentence is inside.
    expect(notes.className).toMatch(/\bhidden\b.*has-\[p\]:grid/);
    expect(notes.querySelector("p")).toBeNull();
  });

  it("says so when the public link could not be copied", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
    document.execCommand = () => false;
    render(<FactsheetView payload={payload()} />);
    fireEvent.click(screen.getByRole("button", { name: /copy share link/i }));
    expect(await screen.findByText(/couldn't copy/i)).toBeTruthy();
  });
});
