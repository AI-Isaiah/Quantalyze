import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import type { BenchmarkPricesOpt } from "@/lib/factsheet/build-payload";
import type { DailyPrice, DailyReturn, FactsheetPayload } from "@/lib/factsheet/types";
import { MIN_PAIRED_OBSERVATIONS } from "@/lib/factsheet/joint";
import { FactsheetProvider } from "./factsheet-context";
import { FactsheetBody } from "./FactsheetView";

/**
 * 169.4 review round 2 (SFH-R2 MEDIUM-2). Below `MIN_PAIRED_OBSERVATIONS` the
 * comparator block builds no joint (D-69: no figure below the floor on any
 * surface). Round 1 left that as a silent drop: the KPI strip fell to 7 cells
 * and §IV vanished while the picker and chart still showed the comparator, so
 * the absence named no cause. The Allocations widget beside it names one.
 *
 * The case is the reviewer's own (a day later since Phase 308): a strategy starting 2026-04-28, whose SPX
 * pairing stops at the SPX fixture's last close (2026-05-08), so it pairs fewer
 * than 10 intervals with SPX while pairing 30 with BTC. With SPX active the
 * alpha/IR cells and §IV must stay, read "—", and carry the widget's sentence
 * ("this record has N"). With BTC active the figures render and no reason does.
 */

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
// The S&P file as it stood in May 2026: this record outlives its last close.
vi.mock("@/lib/factsheet/benchmarks", async (importActual) => {
  const real = await importActual<typeof import("@/lib/factsheet/benchmarks")>();
  return { ...real, SPX_DAILY: real.SPX_DAILY.filter((p) => p.date <= "2026-05-08") };
});

const lsStore = new Map<string, string>();
beforeEach(() => {
  lsStore.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => lsStore.get(k) ?? null,
    setItem: (k: string, v: string) => void lsStore.set(k, v),
    removeItem: (k: string) => void lsStore.delete(k),
    clear: () => lsStore.clear(),
    key: () => null,
    length: 0,
  });
});

const DAY = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

const STRATEGY = {
  id: "s-169-4-r2-joint-floor",
  name: "Joint Floor Strategy",
  types: ["quant"],
  markets: ["crypto"],
  computedAt: "2026-09-30T00:00:00Z",
  trustTier: null,
  assetClass: "crypto",
  ingestSource: "api" as const,
};

const START = "2026-04-28";
const N_DAYS = 30;

function build(start: string = START, n: number = N_DAYS): FactsheetPayload {
  const rows: DailyReturn[] = Array.from({ length: n }, (_, i) => ({
    date: addDays(start, i),
    value: ((i % 7) - 3) / 1000,
  }));
  // BTC closes from the day before the first date through the last: every
  // interval pairs with BTC, so only SPX is below the floor.
  const btc: DailyPrice[] = Array.from({ length: n + 1 }, (_, i) => ({
    date: addDays(start, i - 1),
    close: 90000 + ((i * 37) % 11) * 250,
  }));
  const opt: BenchmarkPricesOpt = { prices: btc, through: btc[btc.length - 1].date, dropped: [] };
  const payload = buildFactsheetPayload(STRATEGY, rows, { benchmarkPrices: opt });
  if (!payload) throw new Error("fixture must build a payload");
  return payload;
}

function mount(payload: FactsheetPayload) {
  return render(
    <FactsheetProvider payload={payload} persist={false}>
      <FactsheetBody payload={payload} hideHeader hideFooter />
    </FactsheetProvider>,
  );
}

function cellValue(label: string): string {
  // Phase 201 plan 09: the label text sits in a Term span inside the factsheet-kpi-label <p>.
  const text = screen.getByText(label);
  const cell = (text.closest('[data-testid="factsheet-kpi-label"]') ?? text).parentElement!;
  return cell.querySelectorAll("p")[1]?.textContent ?? "";
}

describe("below the paired floor the factsheet names the cause (169.4 review round 2, SFH-R2 MEDIUM-2)", () => {
  it("the SPX block carries the withheld marker with its paired count; the BTC block computes its joint", () => {
    const payload = build();
    const spx = payload.comparators.spx;
    expect(spx.joint).toBeNull();
    expect(spx.jointWithheld).not.toBeNull();
    expect(spx.jointWithheld!.floor).toBe(MIN_PAIRED_OBSERVATIONS);
    expect(spx.jointWithheld!.paired).toBeGreaterThan(0);
    expect(spx.jointWithheld!.paired).toBeLessThan(MIN_PAIRED_OBSERVATIONS);
    // The count is the pairing's, not the record length.
    expect(spx.jointWithheld!.paired).toBeLessThan(N_DAYS - 1);

    expect(payload.comparators.btc.joint).not.toBeNull();
    expect(payload.comparators.btc.jointWithheld).toBeNull();
  });

  it("SPX active: the α/IR cells stay and read \"—\", §IV stays with every row \"—\", and both name the paired count", () => {
    const base = build();
    const paired = base.comparators.spx.jointWithheld!.paired;
    mount({ ...base, activeComparator: "spx" });

    expect(cellValue("α vs SPX")).toBe("—");
    expect(cellValue("IR vs SPX")).toBe("—");

    // 170.6 plan 11 (D-08): SPX's last close (2026-05-08) is before this record's last date, so the
    // sentence now ends with the day its prices end. The rest of the sentence is unchanged.
    const reason = `Alpha and beta need at least ${MIN_PAIRED_OBSERVATIONS} days paired with SPX; this record has ${paired}. SPX prices end May\u00a08,\u00a02026.`;
    const reasons = screen.getAllByTestId("joint-floor-reason");
    // One under the KPI strip, one in §IV.
    expect(reasons).toHaveLength(2);
    for (const r of reasons) expect(r.textContent).toBe(reason);

    expect(screen.getByText("Benchmark — vs SPX")).toBeTruthy();
    const alphaRow = screen.getByText("Alpha (ann)").closest("tr")!;
    expect(within(alphaRow).getAllByRole("cell")[1].textContent).toBe("—");
    const irRow = screen.getByText("Information Ratio").closest("tr")!;
    expect(within(irRow).getAllByRole("cell")[1].textContent).toBe("—");
  });

  it("a record wholly past the SPX fixture pairs 0 intervals: the cells read \"—\" and the reason says \"has 0\" (deliberate, as the widget's \"this book has 0\")", () => {
    const base = build("2026-06-01");
    expect(base.comparators.spx.joint).toBeNull();
    expect(base.comparators.spx.jointWithheld).toEqual({ paired: 0, floor: MIN_PAIRED_OBSERVATIONS });
    mount({ ...base, activeComparator: "spx" });
    expect(cellValue("α vs SPX")).toBe("—");
    for (const r of screen.getAllByTestId("joint-floor-reason")) {
      // 170.6 plan 11 (D-08): the record is wholly past SPX's last close, so the clause says so.
      expect(r.textContent).toBe(`Alpha and beta need at least ${MIN_PAIRED_OBSERVATIONS} days paired with SPX; this record has 0. SPX prices end May\u00a08,\u00a02026.`);
    }
  });

  it("SPX active on a longer record: the strip and §IV both name the period and the number of sessions (Phase 308)", () => {
    const base = build("2026-01-05", 100);
    const { count } = base.comparators.spx.jointSessions!;
    mount({ ...base, activeComparator: "spx" });
    const note = `SPX compared over ${count} trading sessions, Jan\u00a05,\u00a02026 – Apr\u00a014,\u00a02026.`;
    expect(document.body.textContent!.split(note)).toHaveLength(3);
    expect(screen.getByTestId("joint-annualization-note").textContent).toContain(note);
  });

  it("BTC active on the same record: the figures render and no floor reason does", () => {
    // 194 plan 21 (D-15): a 400-day record. A 30-day crypto record is under the 90-day minimum,
    // so its alpha is withheld by the record gate, which this test (about the paired floor) is not.
    const base = build(START, 400);
    mount({ ...base, activeComparator: "btc" });
    expect(cellValue("α vs BTC")).toMatch(/%$/);
    expect(screen.queryByTestId("joint-floor-reason")).toBeNull();
  });
});
