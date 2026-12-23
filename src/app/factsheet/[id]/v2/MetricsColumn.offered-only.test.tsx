/** @vitest-environment jsdom */
/**
 * A client's own allocation, and a scenario built from it, are not for sale. They share the
 * factsheet's rail, so they used to say "My allocation operates as a allocator_portfolio strategy",
 * list fees "on request" and send the client to the manager for an offering memorandum.
 * A published strategy keeps both blocks, in words a reader knows.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import { FactsheetProvider } from "./factsheet-context";
import { FactsheetBody } from "./FactsheetView";
import { MetricsColumn } from "./MetricsColumn";
import { censusPayloadA } from "./test-fixtures/census-payloads";

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
vi.mock("@/hooks/useBreakpoint", () => ({ useBreakpoint: vi.fn(() => "desktop" as const) }));
vi.setConfig({ testTimeout: 60_000 });
afterEach(cleanup);

const SALES_TEXT = /Strategy Thesis|operates as|is a strategy|on request|offering memorandum|Fees & Subscription/;

const METHOD = "How these figures are calculated";

function rail(types: string[], props: { scenarioMode?: boolean; part?: "detailed" }, extra: Partial<FactsheetPayload> = {}) {
  const payload = { ...censusPayloadA(), strategyTypes: types, ...extra } as FactsheetPayload;
  const { container } = render(
    <FactsheetProvider payload={payload} persist={false}>
      <MetricsColumn {...props} />
    </FactsheetProvider>,
  );
  const sections = Array.from(container.querySelectorAll("section > header h2")).map((h) => h.textContent);
  return { text: (container.textContent ?? "").replace(/\s+/g, " "), sections };
}

describe.each([undefined, "detailed"] as const)("the rail (part %s)", (part) => {
  it("a client's own book has neither block, and no empty Terms section", () => {
    const { text, sections } = rail(["allocator_portfolio"], { part }, { computedAt: "2026-10-28T05:40:00Z" });
    expect(text).not.toMatch(SALES_TEXT);
    expect(text).not.toContain("allocator_portfolio");
    expect(sections).toContain(METHOD);
    expect(text).toContain("ComputedOct 28, 2026Risk-free rate0%ReturnsReturns are compounded and shown in percent");
    expect(sections).toContain("Performance");
    expect(sections).not.toContain("Terms");
  });

  it("a scenario has neither block, and no empty Terms section", () => {
    // A scenario is computed on screen: its payload carries no compute date, so the line is left out.
    const { text, sections } = rail([], { part, scenarioMode: true }, { computedAt: "" });
    expect(text).not.toMatch(SALES_TEXT);
    expect(sections).toContain(METHOD);
    expect(text).toContain(`${METHOD}Risk-free rate0%ReturnsReturns are compounded and shown in percent`);
    expect(sections).toContain("Performance");
    expect(sections).not.toContain("Terms");
  });

  it("a published strategy keeps both", () => {
    const { text, sections } = rail(["Market Neutral"], { part });
    expect(text).toContain("Strategy Thesis");
    expect(text).toContain("operates as a market neutral strategy");
    expect(text).toContain("request the full fund offering memorandum");
    expect(sections).toContain("Terms");
    expect(sections).not.toContain(METHOD);
  });
});

it("a book whose returns are added up says so", () => {
  const { text } = rail(["allocator_portfolio"], {}, { cumulativeMethod: "arithmetic" });
  expect(text).toContain("Returns are added up, not compounded, and shown in percent");
});

it.each([
  [["Arbitrage"], "operates as an arbitrage strategy"],
  [["Other"], "is a strategy"],
  [["trend_following"], "operates as a trend following strategy"],
])("a published strategy listed as %s reads as a sentence", (types, sentence) => {
  expect(rail(types, {}).text).toContain(sentence);
});

it("the masthead prints no stored code", () => {
  const payload = { ...censusPayloadA(), strategyTypes: ["trend_following"] } as FactsheetPayload;
  const { container } = render(
    <FactsheetProvider payload={payload} persist={false}>
      <FactsheetBody payload={payload} hideFooter />
    </FactsheetProvider>,
  );
  expect(container.textContent).toContain("trend following");
  expect(container.textContent).not.toContain("trend_following");
});
