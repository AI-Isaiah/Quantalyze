import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HoldingsTable, type HoldingRow } from "./HoldingsTable";
import { OpenPositionsTable, type OpenPositionRow } from "./OpenPositionsTable";
import type { FlaggedRows } from "../lib/flagged-position-map";
import type { StrategyRow } from "../lib/strategies-row-adapter";
import { OWN_CAPITAL } from "@/lib/capital-ownership";

const screenSize = vi.hoisted(() => ({ now: "mobile" }));
vi.mock("@/hooks/useBreakpoint", () => ({ useBreakpoint: () => screenSize.now }));

/**
 * Founder, 2026-12-31: on a phone a position is two short lines and the rest opens with a tap. What
 * may never wait for the tap: a loss, a missing price, a flag, and a key that needs attention.
 */
const spot = (id: string, over: Partial<HoldingRow> = {}): HoldingRow => ({
  id,
  venue: "okx",
  symbol: "BTC",
  holding_type: "spot",
  quantity: 2,
  value_usd: 80_000,
  entry_price: 45_000,
  mark_price_usd: 40_000,
  unrealized_pnl_usd: -10_000,
  api_key_id: "k1",
  key_label: "OKX — Main",
  source_key_sync_status: "complete",
  source_key_disconnected_at: null,
  ...over,
});
const perp = (id: string, over: Partial<OpenPositionRow> = {}): OpenPositionRow => ({
  id,
  venue: "okx",
  symbol: "BTC-PERP",
  side: "short",
  quantity: 2.4,
  notional_usd: 90_000,
  entry_price: 60_000,
  mark_price: 61_500,
  unrealized_pnl_usd: -3_600,
  api_key_id: "k1",
  key_label: "OKX — Main",
  source_key_sync_status: "complete",
  source_key_disconnected_at: null,
  ...over,
});
const flagged = (id: string, onToggle = vi.fn(), openRowId: string | null = null): FlaggedRows => ({
  flaggedRowIds: new Set([id]),
  openRowId,
  onToggle,
  renderOutcome: () => <p>outcome form</p>,
});
const holdings = (rows: HoldingRow[], over: { flagged?: FlaggedRows; onShowRevokedChange?: (next: boolean) => void } = {}) =>
  render(<HoldingsTable holdings={rows} showRevoked onShowRevokedChange={() => {}} {...over} />);
const row = (id: string) => document.querySelector(`[data-phone-row="${id}"]`) as HTMLElement;
/** The closed face of a row: what is read without a tap. */
const face = (id: string) => within(row(id)).getAllByRole("button")[0];

beforeEach(() => {
  screenSize.now = "mobile";
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));
});
afterEach(() => vi.unstubAllGlobals());

describe("Holdings on a phone", () => {
  it("shows the value and the loss without a tap, and no table to scroll", () => {
    holdings([spot("a")]);
    expect(screen.queryByRole("table")).toBeNull();
    expect(face("a").textContent).toContain("$80,000");
    expect(face("a").textContent).toContain("Spot 2.00");
    expect(within(face("a")).getByText("−$10,000.00")).toHaveClass("text-negative");
    expect(face("a").textContent).not.toContain("$45,000");
    fireEvent.click(face("a"));
    expect(row("a").textContent).toContain("Entry price$45,000.00");
    expect(row("a").textContent).toContain("Price when read$40,000.00");
  });

  it("a balance valued at a fixing says so opened, and never calls the rate a price", () => {
    holdings([
      spot("a", { symbol: "EURC", quantity: 1_000, value_usd: 1_084.5, mark_price_usd: 1.0845, entry_price: null, unrealized_pnl_usd: null, price_basis: { rate: 1.0845, fixingDay: "2026-12-29" } as never }),
    ]);
    fireEvent.click(face("a"));
    expect(row("a").textContent).toContain("ECB fixing of");
    expect(row("a").textContent).not.toContain("Price when read");
  });

  it("a row with no price says so, and never a measured amount", () => {
    holdings([spot("a", { mark_price_usd: 0, value_usd: 0, unrealized_pnl_usd: null })]);
    expect(face("a").textContent).toContain("No price");
    expect(face("a").textContent).not.toMatch(/\$0/);
  });

  it("a key that needs attention says so on the row, and its figures are struck through", () => {
    holdings([spot("a", { source_key_sync_status: "revoked" }), spot("b", { api_key_id: "k2", key_label: "Bybit" })]);
    expect(within(face("a")).getByText("Key revoked")).toHaveClass("text-warning");
    expect(within(face("a")).getByText("$80,000")).toHaveClass("line-through");
    expect(within(face("a")).getByText("−$10,000.00")).toHaveClass("line-through");
    expect(within(face("b")).getByText("$80,000")).not.toHaveClass("line-through");
    // The warning took the fact's place, so the opened row carries it.
    fireEvent.click(face("a"));
    expect(row("a").textContent).toContain("Spot2.00");
  });

  it("a key missing from the key list is named on the row", () => {
    holdings([spot("a", { source_key_missing: true })]);
    expect(within(face("a")).queryByText(/^Spot/)).toBeNull();
    expect(face("a").textContent).toMatch(/status/i);
  });

  it("the filter for those keys stands below the rows, and only when there is one", () => {
    const onShowRevokedChange = vi.fn();
    const { unmount } = holdings([spot("a")]);
    expect(screen.queryByRole("checkbox")).toBeNull();
    unmount();
    holdings([spot("a", { source_key_sync_status: "revoked" })], { onShowRevokedChange });
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onShowRevokedChange).toHaveBeenCalledWith(false);
  });

  it("a flagged position carries its mark closed, and its action opened", () => {
    const onToggle = vi.fn();
    holdings([spot("a"), spot("b", { symbol: "ETH" })], { flagged: flagged("a", onToggle) });
    expect(within(face("a")).getByText("Flagged")).toBeInTheDocument();
    expect(within(face("a")).getByText("Flagged").closest(".truncate")).toBeNull();
    expect(within(face("b")).queryByText("Flagged")).toBeNull();
    fireEvent.click(face("a"));
    fireEvent.click(within(row("a")).getByRole("button", { name: /record outcome/i }));
    expect(onToggle).toHaveBeenCalledWith("a");
  });

  it("names an account once above its positions, and no row is read under another account", () => {
    holdings([spot("a"), spot("x", { venue: "bybit", api_key_id: "k2", key_label: "Bybit — Hedge" }), spot("b", { symbol: "ETH" })]);
    expect(screen.getAllByText("OKX — Main")).toHaveLength(1);
    const main = screen.getByRole("list", { name: "Holdings, OKX — Main" });
    expect(within(main).getAllByRole("listitem")).toHaveLength(2);
    expect(within(screen.getByRole("list", { name: "Holdings, Bybit — Hedge" })).getAllByRole("listitem")).toHaveLength(1);
  });
});

describe("what is typed on a phone is kept", () => {
  it("closing the row and turning the phone both leave the note draft", async () => {
    const rows = [spot("a")];
    const ui = () => <HoldingsTable holdings={rows} showRevoked onShowRevokedChange={() => {}} />;
    const { rerender } = render(ui());
    fireEvent.click(face("a"));
    fireEvent.click(screen.getByRole("button", { name: "Note for BTC" }));
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "trim this" } });
    fireEvent.click(face("a"));
    fireEvent.click(face("a"));
    expect(screen.getByRole("textbox")).toHaveValue("trim this");
    screenSize.now = "tablet";
    rerender(ui());
    expect(screen.getByRole("textbox")).toHaveValue("trim this");
    // Text that is not stored would keep the note open.
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Note for BTC" }));
    expect(document.querySelector("[data-phone-row]")).toBeNull();
    expect(screen.getByRole("table")).toBeInTheDocument();
  });
});

describe.each(["mobile", "desktop"])("a holding note that could not be saved (%s)", (size) => {
  it("keeps its text and its error through every way of closing it, until a save works", async () => {
    screenSize.now = size;
    const phone = size === "mobile";
    let answer = 400;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "PATCH" ? { ok: answer === 200, status: answer, json: async () => ({}) } : { ok: false, status: 404, json: async () => ({}) }));
    holdings([spot("a"), spot("b", { symbol: "ETH", api_key_id: "k2" })]);
    if (phone) for (const id of ["a", "b"]) fireEvent.click(face(id));
    const note = (symbol: string) => screen.getByRole("button", { name: new RegExp(`note for ${symbol}`, "i") });
    const kept = () => screen.queryByRole("region", { name: "Note for BTC spot" });

    fireEvent.click(note("BTC"));
    const box = await screen.findByRole("textbox");
    fireEvent.change(box, { target: { value: "trim this" } });
    fireEvent.blur(box);
    fireEvent.click(note("BTC"));
    await screen.findByText("Save failed — retry");
    fireEvent.click(note("ETH"));
    if (phone) fireEvent.click(face("a"));
    expect(kept()).toHaveTextContent("trim this");
    expect(kept()).toHaveTextContent("Save failed");
    expect(kept()!.closest(".hidden")).toBeNull();
    expect(note("BTC")).toHaveAttribute("aria-expanded", "true");

    // The retry succeeds while more is typed: the note waits for that text too.
    answer = 200;
    fireEvent.click(within(kept()!).getByRole("button", { name: "Edit" }));
    fireEvent.blur(within(kept()!).getByRole("textbox"));
    fireEvent.click(within(kept()!).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(kept()!).getByRole("textbox"), { target: { value: "trim this now" } });
    await screen.findByText("Note saved");
    expect(within(kept()!).getByRole("textbox")).toHaveValue("trim this now");
    fireEvent.blur(within(kept()!).getByRole("textbox"));
    await waitFor(() => expect(kept()).toBeNull());
  });

  it("does not close under the user who types the old text back while the save lands", async () => {
    screenSize.now = size;
    let land = () => {};
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? new Promise((resolve) => (land = () => resolve({ ok: true, status: 200, json: async () => ({}) })))
        : Promise.resolve({ ok: true, status: 200, json: async () => ({ content: "old", updated_at: null }) })));
    holdings([spot("a")]);
    if (size === "mobile") fireEvent.click(face("a"));
    const toggle = screen.getByRole("button", { name: /note for BTC/i });
    fireEvent.click(toggle);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "new" } });
    fireEvent.blur(screen.getByRole("textbox"));
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "old" } });
    await act(async () => land());
    expect(screen.getByRole("textbox")).toHaveValue("old");
  });
});

describe("Open positions on a phone", () => {
  it("a position with no price says so closed and opened, also beside a key warning", () => {
    render(<OpenPositionsTable rows={[perp("a", { mark_price: 0 }), perp("b", { mark_price: 0, source_key_sync_status: "revoked" })]} />);
    expect(face("a").textContent).toContain("Short 2.40 · no price");
    expect(face("b").textContent).toContain("Key revoked · no price");
    // A long quantity is cut before it, never the words themselves.
    expect(within(face("a")).getByText(/no price/).closest(".truncate")).toBeNull();
    fireEvent.click(face("b"));
    expect(row("b").textContent).toContain("Price when readNo price");
    expect(row("b").textContent).toContain("PositionShort 2.40");
    expect(row("b").textContent).not.toContain("$0.00");
  });

  it("says in the opened row that the exposure is no equity", () => {
    render(<OpenPositionsTable rows={[perp("a")]} />);
    fireEvent.click(face("a"));
    expect(row("a")).toHaveTextContent("Only the unrealized P&L counts toward equity.");
  });

  it("shows side, exposure, the loss and the total without a tap", () => {
    render(<OpenPositionsTable rows={[perp("a"), perp("b", { symbol: "ETH-PERP", unrealized_pnl_usd: 1_100 })]} />);
    expect(face("a").textContent).toContain("Short 2.40");
    expect(face("a").textContent).toContain("$90,000");
    expect(within(face("a")).getByText("−$3,600.00")).toHaveClass("text-negative");
    expect(screen.getByText("Total P&L").parentElement?.textContent).toContain("−$2,500.00");
  });

  it("a missing P&L is a dash on the row and counted under the total", () => {
    render(<OpenPositionsTable rows={[perp("a", { unrealized_pnl_usd: null }), perp("b")]} />);
    expect(within(face("a")).getByText("—")).toBeInTheDocument();
    expect(screen.getByText(/1 .*P&L/)).toBeInTheDocument();
  });

  it("a key that needs attention is named on the row and under the total", () => {
    render(<OpenPositionsTable rows={[perp("a", { source_key_sync_status: "sign_in_failed" }), perp("b")]} />);
    expect(within(face("a")).getByText("Sign-in failed")).toHaveClass("text-warning");
    expect(screen.getByText(/needing attention/i)).toBeInTheDocument();
  });
});

describe("Strategies on a phone", () => {
  const strategy = (over: Partial<StrategyRow> = {}): StrategyRow =>
    ({
      id: "s1",
      strategy: "Alder Basis",
      manager: null,
      capitalOwnership: OWN_CAPITAL,
      weight: 1,
      allocation: 450_000,
      mtd: -0.033,
      sharpe: -0.3,
      sharpeState: "ok",
      sharpeSpanDays: 500,
      sharpeRecord: { spanDays: 500, observations: 500, crypto: true },
      maxDd: -0.4496,
      age: 120,
      ...over,
    }) as StrategyRow;

  it("shows the losing month and the drawdown closed; Sharpe and the allocation action open", () => {
    const onEditAllocation = vi.fn();
    render(<HoldingsTable strategyRows={[strategy()]} hasAnyStrategies onEditAllocation={onEditAllocation} />);
    expect(face("s1").textContent).toContain("-3.30%");
    expect(face("s1").textContent).toContain("-44.96%");
    expect(face("s1").textContent).not.toContain("-0.30");
    fireEvent.click(face("s1"));
    expect(row("s1").textContent).toContain("Sharpe-0.30");
    fireEvent.click(within(row("s1")).getByRole("button", { name: "Edit allocation…" }));
    expect(onEditAllocation).toHaveBeenCalledTimes(1);
  });

  it.each(["mobile", "desktop"])("offers the money action for own capital only (%s)", (size) => {
    screenSize.now = size;
    const rows = [strategy(), strategy({ id: "s2", allocation: null, weight: null }), strategy({ id: "s3", capitalOwnership: null })];
    render(<HoldingsTable strategyRows={rows} hasAnyStrategies />);
    if (size === "mobile") for (const r of rows) fireEvent.click(face(r.id));
    expect(screen.getAllByRole("button", { name: /allocat.*…/i }).map((b) => b.textContent)).toEqual(["Edit allocation…", "Allocate…"]);
  });

  it("says in the opened row what the <1y marker means, in words one can see", () => {
    render(<HoldingsTable strategyRows={[strategy({ sharpeState: "short", sharpeSpanDays: 200 })]} hasAnyStrategies />);
    fireEvent.click(face("s1"));
    expect(within(row("s1")).getByText("Annualized from 200 days of record, under one year.", { selector: "p" })).toBeVisible();
  });
});
