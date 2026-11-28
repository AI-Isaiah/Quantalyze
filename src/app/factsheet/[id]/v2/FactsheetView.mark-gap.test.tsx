/** @vitest-environment jsdom */
/**
 * Phase 262 OKXREACHGUARD plan 04 (SC-4, second half) - the factsheet names the days the NAV marks
 * skipped.
 *
 * WHY it exists. The derive publishes `data_quality_flags.mark_gap_days`: the days `apply_marks`
 * lists because they have no return row of their own (an unmarked day, or a mark with no usable
 * base). Nothing on the page read it, so a viewer saw a record with a quiet hole and no word about
 * it. The note states the count and the days, says the next return carries their move (so the
 * cumulative return is exact), and says volatility and Sharpe use that many fewer days. It is muted,
 * not amber: a lost day is permanent, not a recoverable state, and it is never red (DESIGN.md).
 * It is NOT a withhold: every figure below it still renders.
 *
 * Every expected sentence is a typed literal, never the composer's own output, so a copy or
 * date-format drift fails here.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, within, act, screen } from "@testing-library/react";
import type { FactsheetPayload, FactsheetUsdView } from "@/lib/factsheet/types";
import { markGapPayloadFields, parseMarkGapDays } from "@/lib/factsheet/mark-gap-days";
import { FactsheetProvider, useXRange } from "./factsheet-context";
import { FactsheetView } from "./FactsheetView";
import { MetricsColumn, type MetricsPart } from "./MetricsColumn";
import { censusPayloadA } from "./test-fixtures/census-payloads";

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
vi.mock("@/hooks/useBreakpoint", () => ({ useBreakpoint: vi.fn(() => "desktop" as const) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.setConfig({ testTimeout: 60_000 });

const lsStore = new Map<string, string>();
const localStorageMock = {
  getItem: vi.fn((k: string) => lsStore.get(k) ?? null),
  setItem: vi.fn((k: string, v: string) => {
    lsStore.set(k, v);
  }),
  removeItem: vi.fn((k: string) => {
    lsStore.delete(k);
  }),
  clear: vi.fn(() => lsStore.clear()),
  key: vi.fn(() => null),
  length: 0,
};
// Installed PER TEST: `vitest.config.ts` sets `unstubGlobals: true` (DEF-16-1).
beforeEach(() => {
  lsStore.clear();
  vi.stubGlobal("localStorage", localStorageMock);
  Object.defineProperty(window, "localStorage", { value: localStorageMock, configurable: true });
});

Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, get: () => 1024 });
Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, get: () => 768 });

const NOTE = '[data-testid="metrics-mark-gap-note"]';
const UNAVAILABLE = '[data-testid="metrics-mark-gap-unavailable"]';
const ANY = '[data-testid^="metrics-mark-gap-"]';

const THREE_DAYS =
  "No daily return for 3 days: Nov 24, 2026 – Nov 26, 2026. The next return carries their move, so the cumulative return is exact and volatility and Sharpe use 3 fewer days.";

function withGapDays(days: unknown): FactsheetPayload {
  return { ...censusPayloadA(), markGapDays: parseMarkGapDays(days) } as FactsheetPayload;
}

function mount(payload: FactsheetPayload, part: MetricsPart) {
  return render(
    <FactsheetProvider payload={payload} persist={false}>
      <article id="factsheet-main">
        <MetricsColumn part={part} />
      </article>
    </FactsheetProvider>,
  );
}

describe("MetricsColumn - the mark-gap note (tracer)", () => {
  it("part=main: one muted note names the three gap days, before the Main metrics table", () => {
    const { container } = mount(withGapDays(["2026-11-24", "2026-11-25", "2026-11-26"]), "main");
    const notes = container.querySelectorAll(NOTE);
    expect(notes, "the mark-gap note did not render exactly once").toHaveLength(1);
    const note = notes[0] as HTMLElement;
    expect(note.className).toBe("mt-2 text-fixed-11 text-text-muted");
    expect((note.textContent ?? "").replace(/ /g, " ")).toBe(THREE_DAYS);
    const panel = note.closest("section") ?? note.parentElement!;
    const table = panel.querySelector("table") as HTMLElement;
    expect(table, "the Main metrics table did not render").not.toBeNull();
    expect(note.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

const THREE = ["2026-11-24", "2026-11-25", "2026-11-26"];
const norm = (s: string | null) => (s ?? "").replace(/\u00a0/g, " ");

describe("MetricsColumn - the mark-gap note, every mount and every state", () => {
  it("part=all (the whole rail): the same note renders, before the first figure", () => {
    const { container } = mount(withGapDays(THREE), "all");
    const notes = container.querySelectorAll(NOTE);
    expect(notes, "the whole rail did not render the note exactly once").toHaveLength(1);
    expect(norm(notes[0].textContent)).toBe(THREE_DAYS);
    const panel = notes[0].closest("section") ?? notes[0].parentElement!;
    const table = panel.querySelector("table") as HTMLElement;
    expect(notes[0].compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("one day reads in the singular", () => {
    const { container } = mount(withGapDays(["2026-11-25"]), "main");
    expect(norm(container.querySelector(NOTE)!.textContent)).toBe(
      "No daily return for 1 day: Nov 25, 2026. The next return carries its move, so the cumulative return is exact and volatility and Sharpe use 1 fewer day.",
    );
  });

  it("is not a withhold: every figure the rail shows without the note is still shown", () => {
    const plain = Array.from(mount(censusPayloadA(), "main").container.querySelectorAll("tr")).map((tr) => tr.textContent);
    const gapped = Array.from(mount(withGapDays(THREE), "main").container.querySelectorAll("tr")).map((tr) => tr.textContent);
    expect(gapped).toEqual(plain);
    expect(gapped.length).toBeGreaterThan(5);
  });

  it.each<MetricsPart>(["main", "all"])("part=%s: an absent field renders no mark-gap element and the panel DOM is byte-identical", (part) => {
    const base = mount(censusPayloadA(), part).container;
    expect(base.querySelector(ANY)).toBeNull();
    const withEmpty = mount({ ...censusPayloadA(), markGapDays: parseMarkGapDays([]) } as FactsheetPayload, part).container;
    expect(withEmpty.querySelector(ANY)).toBeNull();
    expect(withEmpty.innerHTML).toBe(base.innerHTML);
  });

  it.each<MetricsPart>(["main", "all"])("part=%s: a malformed flag renders the explicit unavailable line, with no day in it", (part) => {
    // Built through the one parser from a real malformed flag (a non-calendar day), as the payload does.
    const payload = { ...censusPayloadA(), ...markGapPayloadFields(["2026-02-30"]) } as FactsheetPayload;
    expect(payload.markGapDaysUnavailable).toBe(true);
    const { container } = mount(payload, part);
    expect(container.querySelector(NOTE)).toBeNull();
    const line = container.querySelector(UNAVAILABLE) as HTMLElement;
    expect(line, "the unavailable line did not render").not.toBeNull();
    expect(line.className).toBe("mt-2 text-fixed-11 text-text-muted");
    expect(norm(line.textContent)).toBe("The days with no daily return are not available for this record.");
    expect(line.textContent).not.toMatch(/\d{4}/);
  });

  it("the detailed half does not carry the note (it belongs to the Main metrics heading)", () => {
    expect(mount(withGapDays(THREE), "detailed").container.querySelector(ANY)).toBeNull();
  });
});

/**
 * MD-01 (review 262-REVIEW-0304): inside a selected range the Main metrics figures are the range's,
 * so the note must name only the gap days that fall in it. The whole-record list under a range that
 * loses none of those days would tell the viewer volatility and Sharpe use days they do not lose.
 * Payload A holds 730 consecutive days ending 2026-04-30, so index 719 is 2026-04-20.
 */
describe("MetricsColumn - the mark-gap note inside a selected range", () => {
  const GAP = ["2026-04-20", "2026-04-21", "2026-04-22"];

  function RangeHarness({ range }: { range: readonly [number, number] }) {
    const { setXRange } = useXRange();
    return (
      <button data-testid="zoom" onClick={() => setXRange(range)}>
        zoom
      </button>
    );
  }

  async function mountZoomed(range: readonly [number, number]) {
    const payload = withGapDays(GAP);
    expect(payload.dates[719]).toBe("2026-04-20");
    expect(payload.dates[721]).toBe("2026-04-22");
    const view = render(
      <FactsheetProvider payload={payload} persist={false}>
        <RangeHarness range={range} />
        <MetricsColumn part="main" />
      </FactsheetProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("zoom"));
    });
    return view.container;
  }

  it("a range holding none of the gap days draws no note", async () => {
    const container = await mountZoomed([0, 600]);
    expect(container.querySelector(ANY), "a range with no gap day still printed the whole-record note").toBeNull();
  });

  it("a range holding some of the gap days names only those, with their count", async () => {
    const container = await mountZoomed([650, 720]);
    const note = container.querySelector(NOTE) as HTMLElement;
    expect(note, "the range holding two gap days lost the note").not.toBeNull();
    expect(norm(note.textContent)).toBe(
      "No daily return for 2 days: Apr 20, 2026 – Apr 21, 2026. The next return carries their move, so the cumulative return is exact and volatility and Sharpe use 2 fewer days.",
    );
  });

  it("the full range still names every gap day", async () => {
    const container = await mountZoomed([0, 729]);
    expect(norm((container.querySelector(NOTE) as HTMLElement).textContent)).toBe(
      "No daily return for 3 days: Apr 20, 2026 – Apr 22, 2026. The next return carries their move, so the cumulative return is exact and volatility and Sharpe use 3 fewer days.",
    );
  });
});

describe("FactsheetView - the note on the factsheet, the tear sheet and the USD view", () => {
  it("the tear sheet layout (printView) renders the note under Main metrics", () => {
    const { container } = render(<FactsheetView payload={withGapDays(THREE)} printView />);
    const main = container.querySelector('[data-census-section="main-metrics"]') as HTMLElement;
    expect(main, "the main-metrics section did not render").not.toBeNull();
    const note = main.querySelector(NOTE) as HTMLElement;
    expect(note, "the tear sheet did not render the note").not.toBeNull();
    expect(norm(note.textContent)).toBe(THREE_DAYS);
    expect(container.querySelectorAll(ANY)).toHaveLength(1);
  });

  it("the factsheet (not print) renders it once too", () => {
    const { container } = render(<FactsheetView payload={withGapDays(THREE)} />);
    expect(container.querySelectorAll(NOTE)).toHaveLength(1);
  });

  function usdViewOf(payload: FactsheetPayload): FactsheetUsdView {
    return {
      payload: { ...payload, returnsUnit: "USD", convertedFrom: "BTC" } as FactsheetPayload,
      convertedFrom: "BTC",
      usdStart: "2023-01-02",
      usdEnd: "2023-10-26",
      leadingHole: false,
      unpricedDays: [],
      removedReturns: 0,
    };
  }

  it("with the USD view selected the note still renders, from the USD view's own payload", () => {
    // The native payload carries NO gap days and the USD view's payload carries three, so a note
    // seen after the switch can only have come from the USD view's payload.
    const native = { ...censusPayloadA(), returnsUnit: "BTC", usdView: usdViewOf(withGapDays(THREE)) } as FactsheetPayload;
    const { container } = render(<FactsheetView payload={native} />);
    expect(container.querySelector(ANY)).toBeNull();
    const group = within(container.querySelector('[data-testid="factsheet-unit-toggle"]') as HTMLElement).getByRole("group", { name: "Units" });
    fireEvent.click(within(group).getByRole("button", { name: "USD" }));
    const note = container.querySelector(NOTE) as HTMLElement;
    expect(note, "the USD view lost the note").not.toBeNull();
    expect(norm(note.textContent)).toBe(THREE_DAYS);
  });

  it("with the USD view selected a malformed flag still says unavailable", () => {
    const usdPayload = { ...censusPayloadA(), markGapDaysUnavailable: true } as FactsheetPayload;
    const native = { ...censusPayloadA(), returnsUnit: "BTC", usdView: usdViewOf(usdPayload) } as FactsheetPayload;
    const { container } = render(<FactsheetView payload={native} />);
    const group = within(container.querySelector('[data-testid="factsheet-unit-toggle"]') as HTMLElement).getByRole("group", { name: "Units" });
    fireEvent.click(within(group).getByRole("button", { name: "USD" }));
    expect(container.querySelector(UNAVAILABLE), "the USD view lost the unavailable line").not.toBeNull();
  });
});
