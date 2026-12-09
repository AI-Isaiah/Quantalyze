/**
 * Phase 268 DEBT-01 — end-to-end arm: stored `allocator_holdings` rows through the
 * REAL `getAllocationSeries` reader into the REAL `AllocationOverTime` widget.
 *
 * Founder ruling 2026-12-07 ("Withhold"): a day on which a counted OKX spot cash
 * row is dated on or before the fix day of #1141 (`asof <= 2026-10-28`) is not
 * drawn, and the gap that replaces it is named, never a plain "No data" band.
 * The unit arms live in `src/lib/portfolio-exposure.test.ts` and
 * `../lib/chart-gaps.test.tsx`; this file proves the three layers agree, which no
 * unit arm can: a reader that withholds and a band that still says "No data"
 * would each pass their own file.
 *
 * The mocks mirror `src/lib/portfolio-exposure.test.ts` (table-aware server client
 * with `.range()` paging so `fetchHoldings` terminates, and a throwing admin
 * client: the read layer stays on the owner-RLS client) and
 * `AllocationOverTime.test.tsx` (the recharts ResponsiveContainer clone and the
 * TouchTooltip stub).
 */

import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("recharts", async () => {
  const actual = await vi.importActual<typeof import("recharts")>("recharts");
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) =>
      React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
        width: 400,
        height: 260,
      }),
  };
});

vi.mock("@/components/charts/TouchTooltip", () => ({
  TouchTooltip: () => null,
}));

interface HoldingRow {
  asof: string;
  venue: string;
  symbol: string;
  holding_type: string;
  side: string;
  value_usd: number;
  api_key_id: string;
  updated_at: string;
}

const holdingsResolver = vi.hoisted(() => ({ rows: [] as unknown[] }));
const keysResolver = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      if (table !== "api_keys" && table !== "allocator_holdings") {
        throw new Error(`unexpected table read: ${table}`);
      }
      const isKeys = table === "api_keys";
      let range: [number, number] | null = null;
      let limitN: number | null = null;
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.gte = () => chain;
      chain.order = () => chain;
      chain.limit = (n: number) => {
        limitN = n;
        return chain;
      };
      chain.range = (from: number, to: number) => {
        range = [from, to];
        return chain;
      };
      chain.then = (
        onFulfilled: (v: { data: unknown; error: unknown }) => unknown,
      ) => {
        let data = (isKeys ? keysResolver.rows : holdingsResolver.rows).slice();
        data.sort((a, b) => {
          const x = (a as HoldingRow).asof ?? "";
          const y = (b as HoldingRow).asof ?? "";
          return x < y ? -1 : x > y ? 1 : 0;
        });
        if (range) data = data.slice(range[0], range[1] + 1);
        else if (limitN !== null) data = data.slice(0, limitN);
        return Promise.resolve({ data, error: null }).then(onFulfilled);
      };
      return chain;
    },
  }),
}));

// The read layer must never reach the admin client (T-98-07 owner-RLS boundary).
vi.mock("@/lib/supabase/admin", () => {
  throw new Error(
    "portfolio-exposure must not import @/lib/supabase/admin (T-98-07 owner-RLS boundary)",
  );
});

import { getAllocationSeries } from "@/lib/portfolio-exposure";
import { AllocationOverTime } from "./AllocationOverTime";

const USER_ID = "11111111-1111-1111-1111-111111111111";
const K1 = "aaaaaaaa-0000-4000-8000-000000000001";
const K2 = "aaaaaaaa-0000-4000-8000-000000000002";

function row(overrides: Partial<HoldingRow> = {}): HoldingRow {
  return {
    asof: "2026-10-27",
    venue: "binance",
    symbol: "BTC",
    holding_type: "spot",
    side: "long",
    value_usd: 100,
    api_key_id: K1,
    updated_at: "2026-10-27T04:00:00Z",
    ...overrides,
  };
}

const keyRow = (id: string, exchange: string, account: string) => ({
  id,
  exchange,
  venue_account_id: account,
  account_share_kind: null,
  account_shared_with_api_key_id: null,
});

describe("268 DEBT-01 e2e: a pre-fix OKX cash day goes from stored rows to a Withheld band", () => {
  it("draws no point for 2026-10-28, names the day as a withheld gap, and titles the band Withheld", async () => {
    keysResolver.rows = [
      keyRow(K1, "binance", "ACCT-BINANCE"),
      keyRow(K2, "okx", "ACCT-OKX"),
    ];
    holdingsResolver.rows = [
      row({ asof: "2026-10-27" }),
      row({ asof: "2026-10-28" }),
      row({ asof: "2026-10-29" }),
      row({
        asof: "2026-10-28",
        venue: "okx",
        symbol: "USDT",
        api_key_id: K2,
        value_usd: 300,
        updated_at: "2026-10-28T04:09:00Z",
      }),
      row({
        asof: "2026-10-29",
        venue: "okx",
        symbol: "USDT",
        api_key_id: K2,
        value_usd: 300,
        updated_at: "2026-10-29T04:04:00Z",
      }),
    ];

    const series = await getAllocationSeries(USER_ID);

    expect(series.points.map((p) => p.asof)).toEqual(["2026-10-27", "2026-10-29"]);
    expect(series.gaps).toEqual([
      {
        start: "2026-10-28",
        end: "2026-10-28",
        kind: "withheld_okx_cash_open_profit",
        days: 1,
      },
    ]);
    // 2026-10-29 is the first measured OKX cash day: a weight, not a withhold.
    const day29 = series.points.find((p) => p.asof === "2026-10-29")!;
    expect(day29.venues.map((v) => v.venue).sort()).toEqual(["binance", "okx"]);

    const { container } = render(
      <AllocationOverTime points={series.points} gaps={series.gaps} />,
    );
    const titles = Array.from(container.querySelectorAll("title")).map(
      (t) => t.textContent ?? "",
    );
    expect(titles.some((t) => t.startsWith("Withheld 2026-10-28 → 2026-10-28"))).toBe(true);
    expect(titles.some((t) => t.startsWith("No data 2026-10-28"))).toBe(false);
  });
});
