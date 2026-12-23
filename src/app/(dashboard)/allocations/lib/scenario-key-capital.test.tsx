import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { ScenarioComparePanel, type ScenarioComparePanelProps } from "../components/ScenarioComparePanel";
import { liveBaselineMetricsFromPerKeyDailies } from "@/lib/queries";
import { capitalByKeyId, type KeyTerminal } from "@/lib/aum-breakdown";
import type { DailyPoint } from "@/lib/portfolio-math-utils";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

/**
 * 293 (multi-key report, D2). A scenario started from the allocation weighs each key by its
 * capital, and so does the live strip beside it.
 *
 * The weights used to come from holdings rows. A Deribit key reports none, so the largest
 * account of three real books weighed 0 while its row stayed switched on.
 *
 * The book here is 84,000 USD on a key with no holdings rows and 16,000 on one with them.
 * Every day the first earns +1% and the second loses 1%, so by hand each day of the blend is
 * 0.84 * 1% - 0.16 * 1% = +0.68%. The holdings weights gave -1%.
 */

const DAYS = Array.from({ length: 20 }, (_, i) => `2026-03-${String(i + 1).padStart(2, "0")}`);
const flat = (value: number, days = DAYS): DailyPoint[] => days.map((date) => ({ date, value }));

const RETURNS = { "key-deribit": flat(0.01), "key-okx": flat(-0.01) };
const HOLDINGS = [
  {
    symbol: "USDT",
    venue: "okx",
    holding_type: "spot",
    value_usd: 16_000,
    unrealized_pnl_usd: null,
    api_key_id: "key-okx",
  },
] as unknown as Parameters<typeof liveBaselineMetricsFromPerKeyDailies>[0];

const terminal = (apiKeyId: string, levelUsd: number): KeyTerminal => ({
  apiKeyId,
  levelUsd,
  pricedThrough: DAYS[19],
  readingDay: DAYS[19],
  basis: "account_equity",
});
const TERMINALS = [terminal("key-deribit", 84_000), terminal("key-okx", 16_000)];

const BLEND_20_DAYS = 1.0068 ** 20 - 1;

describe("capitalByKeyId", () => {
  it("is the level the daily compose stored for each key, never its holdings rows", () => {
    expect(capitalByKeyId(TERMINALS, HOLDINGS)).toEqual({ "key-deribit": 84_000, "key-okx": 16_000 });
  });

  it("knows no key's capital when the compose has no readable levels: nothing is guessed from holdings", () => {
    expect(capitalByKeyId(null, HOLDINGS)).toEqual({});
  });
});

describe("the live strip weighs each key by its capital", () => {
  it("a key with no holdings rows counts at its share", () => {
    const live = liveBaselineMetricsFromPerKeyDailies(
      HOLDINGS,
      RETURNS,
      {},
      {},
      capitalByKeyId(TERMINALS, HOLDINGS),
    );
    expect(live.ytdTwr).toBeCloseTo(BLEND_20_DAYS, 4);
  });

  it("a key does not count before its first return day", () => {
    // The second key starts on day 11: ten days of the first alone (+1%), then the blend.
    const live = liveBaselineMetricsFromPerKeyDailies(
      HOLDINGS,
      { "key-deribit": flat(0.01), "key-okx": flat(-0.01, DAYS.slice(10)) },
      {},
      {},
      capitalByKeyId(TERMINALS, HOLDINGS),
    );
    expect(live.ytdTwr).toBeCloseTo(1.01 ** 10 * 1.0068 ** 10 - 1, 4);
  });

  it("with no known capital it prints no figure", () => {
    const live = liveBaselineMetricsFromPerKeyDailies(HOLDINGS, RETURNS, {}, {}, {});
    expect(live.ytdTwr).toBeNull();
    expect(live.sharpe).toBeNull();
  });
});

describe("the live allocation column of a comparison", () => {
  const payload = (keyTerminals: KeyTerminal[] | null) =>
    ({
      holdingsSummary: HOLDINGS,
      strategies: [],
      perKeyReturnsByApiKeyId: RETURNS,
      eligibleApiKeyIds: ["key-deribit", "key-okx"],
      contributingApiKeyIds: ["key-deribit", "key-okx"],
      perKeyDailiesGateSatisfied: true,
      bookEntryGateSatisfied: true,
      keyTerminals,
    }) as unknown as ScenarioComparePanelProps["payload"];

  // The table needs a second column; a draft in an unreadable format is an empty one.
  const OLD_ROW = { id: "old", name: "Old", draft: null } as unknown as ScenarioComparePanelProps["selectedRows"][number];

  it("blends the keys by their capital", () => {
    render(<ScenarioComparePanel selectedRows={[OLD_ROW]} includeLiveBook payload={payload(TERMINALS)} />);
    // 1.0068^20 - 1 = +14.52%; the holdings weights gave -18.21%.
    expect(screen.getByTestId("cell-Live allocation-twr").textContent).toContain("14.5");
  });

  it("is a dash when no key's capital is known", () => {
    render(<ScenarioComparePanel selectedRows={[OLD_ROW]} includeLiveBook payload={payload(null)} />);
    expect(screen.getByTestId("cell-Live allocation-twr").textContent).toContain("—");
  });
});
