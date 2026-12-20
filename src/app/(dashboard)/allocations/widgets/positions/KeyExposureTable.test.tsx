import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { KeyExposureTable } from "./KeyExposureTable";
import type { KeyExposureRow } from "../../lib/key-exposure";
import { UNKNOWN_KEY_STATUS_ROW_LABEL } from "@/lib/closed-sets";
import { venueLabel } from "@/lib/display-labels";

/**
 * Phase 292 plan 05 (EXPO-01, 288 §S6): the Exposure-by-key data panel.
 * Figures are hand-typed. No Capital column exists until the held Capital plan.
 */

const row = (over: Partial<KeyExposureRow> = {}): KeyExposureRow => ({
  apiKeyId: "key-1",
  label: "OKX — Main",
  venue: "okx",
  gross: 700000,
  net: 300000,
  long: 500000,
  short: 200000,
  cash: 100000,
  read: "rows",
  ...over,
});

const TOTALS = { gross: 250, net: 250, long: 250, short: 0, cash: 250 };

function cellsOf(rowEl: HTMLElement) {
  return {
    gross: within(rowEl).getByTestId("key-exposure-cell-gross").textContent,
    net: within(rowEl).getByTestId("key-exposure-cell-net").textContent,
    long: within(rowEl).getByTestId("key-exposure-cell-long").textContent,
    short: within(rowEl).getByTestId("key-exposure-cell-short").textContent,
    cash: within(rowEl).getByTestId("key-exposure-cell-cash").textContent,
  };
}

describe("<KeyExposureTable>", () => {
  it("renders the eyebrow and the six headers", () => {
    render(<KeyExposureTable rows={[row()]} totals={TOTALS} />);
    expect(screen.getByRole("heading", { level: 4, name: "Exposure by key" })).toBeTruthy();
    const headers = screen.getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual([
      "Key",
      "Gross",
      "Net",
      "Long",
      "Short",
      "Cash",
    ]);
    for (const h of headers) expect(h.getAttribute("scope")).toBe("col");
    // No Capital column until the held Capital plan.
    expect(screen.queryByText("Capital")).toBeNull();
    // The scroll region is named after the table (OI-3).
    expect(screen.getByRole("region", { name: /^Exposure by key:/ })).toBeTruthy();
  });

  it("prints a row's key label and its five figures through formatUsd", () => {
    render(<KeyExposureTable rows={[row()]} totals={TOTALS} />);
    const [r] = screen.getAllByTestId("key-exposure-row");
    expect(within(r).getByText("OKX — Main")).toBeTruthy();
    expect(cellsOf(r)).toEqual({
      gross: "$700,000",
      net: "$300,000",
      long: "$500,000",
      short: "$200,000",
      cash: "$100,000",
    });
  });

  it("the Total row prints the card's figures, not a sum of the rows", () => {
    // The two rows' Gross cells sum to 100; the card says 250. The Total row
    // is the card's own figure (T-292-17), never a re-sum.
    render(
      <KeyExposureTable
        rows={[
          row({ apiKeyId: "a", label: "A", gross: 60, net: 60, long: 60, short: 0, cash: null }),
          row({ apiKeyId: "b", label: "B", gross: 40, net: 40, long: 40, short: 0, cash: null }),
        ]}
        totals={TOTALS}
      />,
    );
    const total = screen.getByRole("rowheader", { name: "Total" });
    expect(total.getAttribute("scope")).toBe("row");
    const totalRow = total.closest("tr") as HTMLElement;
    expect(totalRow.closest("tfoot")).not.toBeNull();
    expect(cellsOf(totalRow)).toEqual({
      gross: "$250",
      net: "$250",
      long: "$250",
      short: "$0",
      cash: "$250",
    });
  });

  it("an empty-read row prints $0 and a missing cash prints —", () => {
    render(
      <KeyExposureTable
        rows={[
          row({
            apiKeyId: "z",
            label: "Bybit — Hedge",
            venue: "bybit",
            gross: 0,
            net: 0,
            long: 0,
            short: 0,
            cash: null,
            read: "empty",
          }),
        ]}
        totals={TOTALS}
      />,
    );
    const [r] = screen.getAllByTestId("key-exposure-row");
    expect(cellsOf(r)).toEqual({ gross: "$0", net: "$0", long: "$0", short: "$0", cash: "—" });
  });

  it("a null-label row shows the venue and the shipped unknown-status caption, never the id", () => {
    render(
      <KeyExposureTable
        rows={[row({ apiKeyId: "key-ghost-9f3c-77aa", label: null, venue: "okx" })]}
        totals={TOTALS}
      />,
    );
    const [r] = screen.getAllByTestId("key-exposure-row");
    const keyCell = within(r).getByTestId("key-exposure-key").textContent ?? "";
    expect(keyCell).toContain(venueLabel("okx"));
    expect(keyCell).toContain(UNKNOWN_KEY_STATUS_ROW_LABEL);
    expect(keyCell).toContain("Sync status unknown");
    expect(keyCell).not.toContain("key-ghost-9f3c-77aa");
    expect(document.body.textContent).not.toContain("key-ghost-9f3c-77aa");
  });

  it("a labelled row carries no caption line", () => {
    render(<KeyExposureTable rows={[row()]} totals={TOTALS} />);
    const [r] = screen.getAllByTestId("key-exposure-row");
    expect(within(r).getByTestId("key-exposure-key").textContent).toBe("OKX — Main");
  });

  it("no figure is toned: every figure cell is text-text-primary and no tone class appears", () => {
    render(
      <KeyExposureTable
        rows={[row({ net: -100000, long: 200000, short: 300000 })]}
        totals={{ ...TOTALS, net: -100000 }}
      />,
    );
    const figureCells = screen
      .getAllByTestId(/^key-exposure-cell-/)
      .filter((el) => el.tagName === "TD");
    // 5 figures in the one row + 5 in the Total row.
    expect(figureCells).toHaveLength(10);
    for (const el of figureCells) {
      expect(el.className).toContain("text-text-primary");
      expect(el.className).not.toMatch(/text-(positive|negative|success|danger|error|red|green|amber)/);
      expect(el.getAttribute("style")).toBeNull();
    }
    expect(screen.getByTestId("key-exposure-panel").innerHTML).not.toMatch(/color:/);
  });

  it("renders nothing for no rows", () => {
    const { container } = render(<KeyExposureTable rows={[]} totals={TOTALS} />);
    expect(container.firstChild).toBeNull();
  });
});
