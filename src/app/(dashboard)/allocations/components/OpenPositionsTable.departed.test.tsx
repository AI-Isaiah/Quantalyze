/** @vitest-environment jsdom */
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, within } from "@testing-library/react";
import { UNTRUSTED_KEY_SET_NOUN } from "@/lib/closed-sets";
import { OpenPositionsTable, type OpenPositionRow } from "./OpenPositionsTable";

/**
 * Phase 292 plan 06 (EXPO-04, C-2). A departed key's derivative rows stay
 * reachable under the panel's shipped show-revoked toggle and enter no total:
 * the footer sums the LIVE rows only. With the toggle off, departed and
 * attention rows leave the body, as the spot table's do, and the hidden-count
 * line counts every one of them (D-16: a filter never hides a row its counter
 * does not count).
 *
 * Every figure below is typed by hand from the fixture.
 */

function makeRow(over: Partial<OpenPositionRow> = {}): OpenPositionRow {
  return {
    id: "live-1",
    venue: "binance",
    symbol: "BTC-PERP",
    side: "long",
    quantity: 1,
    notional_usd: 100_000,
    entry_price: 60_000,
    mark_price: 72_000,
    unrealized_pnl_usd: 1_200,
    api_key_id: "key-live",
    source_key_sync_status: "complete",
    source_key_disconnected_at: null,
    ...over,
  };
}

/** A departed key's row: revoked, the shape the panel builds with `departed: true`. */
function makeDeparted(over: Partial<OpenPositionRow> = {}): OpenPositionRow {
  return makeRow({
    id: "departed-1",
    symbol: "ETH-PERP",
    side: "short",
    notional_usd: 50_000,
    unrealized_pnl_usd: -300,
    api_key_id: "key-departed",
    source_key_sync_status: "revoked",
    departed: true,
    ...over,
  });
}

function bodyRows(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("tbody > tr"));
}

function footerText(root: HTMLElement): string {
  return root.querySelector("tfoot tr")?.textContent ?? "";
}

describe("OpenPositionsTable, departed rows under the toggle (292-06 / EXPO-04)", () => {
  it("departed rows count in no footer total", () => {
    const { container } = render(
      <OpenPositionsTable
        rows={[makeRow()]}
        departedRows={[makeDeparted()]}
        showRevoked
        onShowRevokedChange={() => {}}
      />,
    );
    const root = container as HTMLElement;

    const rows = bodyRows(root);
    expect(rows).toHaveLength(2);
    // The live row first, the departed row after it, marked and chipped.
    expect(rows[0].hasAttribute("data-departed")).toBe(false);
    expect(rows[1].getAttribute("data-departed")).toBe("true");
    expect(within(rows[1]).getByText("Key revoked")).toBeTruthy();

    // The live +1200 alone: the departed -300 would make it +$900.00.
    expect(footerText(root)).toContain("+$1,200.00");
    expect(footerText(root)).not.toContain("+$900.00");
    // The departed row opens no key-trust part, so there is nothing to disclose.
    expect(within(root).queryByTestId("open-positions-untrusted-note")).toBeNull();
    // And it is not counted as a row whose P&L the total left out.
    expect(within(root).queryByTestId("open-positions-pnl-unavailable-note")).toBeNull();
  });

  it("toggle off hides departed and attention rows and counts them", () => {
    const onShowRevokedChange = vi.fn();
    const { container } = render(
      <OpenPositionsTable
        rows={[
          makeRow({
            id: "failing-1",
            symbol: "SOL-PERP",
            api_key_id: "key-failing",
            source_key_sync_status: "sign_in_failed",
            unrealized_pnl_usd: 500,
          }),
        ]}
        departedRows={[makeDeparted()]}
        showRevoked={false}
        onShowRevokedChange={onShowRevokedChange}
      />,
    );
    const root = container as HTMLElement;

    // Neither the failing live row nor the departed row is in the body.
    expect(bodyRows(root)).toHaveLength(0);
    // The live failing key's P&L stays in the footer, disclosed by the shipped
    // key-trust note (D-03); the departed row's -300 is in no total.
    expect(footerText(root)).toContain("+$500.00");
    expect(within(root).getByTestId("open-positions-untrusted-note")).toBeTruthy();
    // Two rows left the body, and the line says two (D-16: filter and counter agree).
    const line = within(root).getByText(
      new RegExp(`2 holdings hidden from ${UNTRUSTED_KEY_SET_NOUN}`),
    );
    expect(line.textContent).toBe(`2 holdings hidden from ${UNTRUSTED_KEY_SET_NOUN} · Show all`);

    fireEvent.click(within(line).getByRole("button", { name: "Show all" }));
    expect(onShowRevokedChange).toHaveBeenCalledWith(true);
  });

  it("the hidden-count line is singular for one row and absent when the toggle is on", () => {
    const { container, rerender } = render(
      <OpenPositionsTable
        rows={[makeRow()]}
        departedRows={[makeDeparted()]}
        showRevoked={false}
        onShowRevokedChange={() => {}}
      />,
    );
    const root = container as HTMLElement;
    // One row is live and trusted, so it stays; the departed row leaves.
    expect(bodyRows(root)).toHaveLength(1);
    expect(
      within(root).getByText(new RegExp(`1 holding hidden from ${UNTRUSTED_KEY_SET_NOUN}`)),
    ).toBeTruthy();

    rerender(
      <OpenPositionsTable
        rows={[makeRow()]}
        departedRows={[makeDeparted()]}
        showRevoked
        onShowRevokedChange={() => {}}
      />,
    );
    expect(within(root).queryByText(/hidden from/)).toBeNull();
  });

  it("only departed rows: the table is not the empty state", () => {
    const { container } = render(
      <OpenPositionsTable
        rows={[]}
        departedRows={[makeDeparted()]}
        showRevoked
        onShowRevokedChange={() => {}}
      />,
    );
    const root = container as HTMLElement;

    expect(within(root).queryByText("No open derivative positions.")).toBeNull();
    const rows = bodyRows(root);
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute("data-departed")).toBe("true");
    // No live row reported a P&L, so the total is the em-dash, not -$300.00.
    expect(footerText(root)).toContain("—");
    expect(footerText(root)).not.toContain("300");
  });

  it("only departed rows with the toggle off: the shipped empty state and the count", () => {
    const { container } = render(
      <OpenPositionsTable
        rows={[]}
        departedRows={[makeDeparted()]}
        showRevoked={false}
        onShowRevokedChange={() => {}}
      />,
    );
    const root = container as HTMLElement;

    expect(within(root).getByText("No open derivative positions.")).toBeTruthy();
    expect(
      within(root).getByText(new RegExp(`1 holding hidden from ${UNTRUSTED_KEY_SET_NOUN}`)),
    ).toBeTruthy();
  });

  it("an inactive-only departed key renders under the toggle with no chip, and leaves with it (OI-1)", () => {
    const row = makeDeparted({ source_key_sync_status: "complete" });
    const { container, rerender } = render(
      <OpenPositionsTable
        rows={[makeRow()]}
        departedRows={[row]}
        showRevoked
        onShowRevokedChange={() => {}}
      />,
    );
    const root = container as HTMLElement;
    const departed = bodyRows(root)[1];
    expect(departed.getAttribute("data-departed")).toBe("true");
    expect(within(departed).queryByText("Key revoked")).toBeNull();

    rerender(
      <OpenPositionsTable
        rows={[makeRow()]}
        departedRows={[row]}
        showRevoked={false}
        onShowRevokedChange={() => {}}
      />,
    );
    expect(bodyRows(root)).toHaveLength(1);
  });

  it("the table keeps its seven column headers with departed rows shown", () => {
    const { container } = render(
      <OpenPositionsTable
        rows={[makeRow()]}
        departedRows={[makeDeparted()]}
        showRevoked
        onShowRevokedChange={() => {}}
      />,
    );
    expect(container.querySelectorAll("thead th")).toHaveLength(7);
  });
});
