/** @vitest-environment jsdom */
/**
 * Phase 252 gap G252-SMOOTHED-SEGMENT (plan 252-12) — an option-active composite whose stored
 * smoothed series failed promotion does not offer that series, on any surface.
 *
 * THE FOUNDER DECISION (2026-12-01, "Fix in 252 (Recommended)", quoted from 252-CONTEXT.md):
 * "When the stored smoothed series fails P4 (or any promotion criterion), the smoothed segment is
 * disabled and carries the withheld sentence, like the Mark-to-market segment, on every surface:
 * factsheet, share page and Compare. Prove it RED-then-GREEN."
 *
 * THE PROD MEASUREMENT IT ANSWERS (2026-12-01, flag ON): on the unpromoted Quantum Drift composite
 * (`mtm_gated_reason = "unsmoothed_options_book"`, a `smoothed_mtm` object stored) the "Smoothed
 * mark-to-market" segment was ENABLED and printed the chain-broken smoothed figures, and the
 * strategy has a live private share link.
 *
 * THE TRIGGER (no numeric bound, Phase 194 D-05): the options-book reason is present AND a smoothed
 * headline is stored. The producer stamps exactly one of the reason (not promoted) or the
 * `headline_basis` marker (promoted) on an option-active stitch, so "reason AND a stored smoothed
 * headline" means the smoothed series failed a promotion criterion.
 *
 * ORACLE INDEPENDENCE: the sentence, the reason literal and the distinctive figures are TYPED here,
 * never imported from the production copy or the read path, so a change to either has to be made
 * twice to stay green. The flag is forced ON by the hoisted idiom below and cleaned up afterAll.
 *
 * Cases: S1 the share route (recipient lane), F1 the owner lane, C1 to C5 the controls that pin what
 * does NOT change (promoted, not computed, reason plus marker, untrusted reason) and the degenerate
 * stored object (C5, SF-01).
 */
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";

// SMOOTHED_MTM_UI_ENABLED is a build-time module-load const read at import time, so the flag must
// be set BEFORE closed-sets loads. vi.hoisted runs before every static import.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SMOOTHED_MTM_ENABLED = "true";
});
afterAll(() => {
  delete process.env.NEXT_PUBLIC_SMOOTHED_MTM_ENABLED;
});

import { render, fireEvent, within, cleanup } from "@testing-library/react";
import type { ReactElement } from "react";

import { deriveShareToken } from "@/lib/strategy-share-token";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import { byBasisAliasRow } from "@/lib/test-helpers/by-basis-alias-row";
import { withPublishedOrOwner } from "@/lib/visibility";
import { compute } from "@/lib/factsheet/compute";
import { FactsheetProvider } from "@/app/factsheet/[id]/v2/factsheet-context";
import { FactsheetBody } from "@/app/factsheet/[id]/v2/FactsheetView";
import { mtmDisabledReasonCopy } from "@/app/factsheet/[id]/v2/basis-context";
import { fetchAndBuildPayloadWithReason } from "@/lib/factsheet/fetch-and-build-payload";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

// --- The share route's collaborators (the route itself and the builder are REAL) ------------------

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`__REDIRECT__ ${path}`);
  },
  notFound: () => {
    throw new Error("__NOT_FOUND__");
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }),
}));
vi.mock("@/lib/ratelimit", () => ({
  publicIpLimiter: {},
  checkLimit: async () => ({ success: true }),
  getClientIp: () => "203.0.113.7",
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
}));

// --- One hoisted admin fake: it throws on any table it does not know -------------------------------

type Row = Record<string, unknown>;

const SMOOTHED_KIND = "smoothed_mtm_daily_returns";

const fake = vi.hoisted(() => ({
  /** The `strategies` row the builder's query answers. */
  strategy: null as unknown,
  /** The matched share row (the share route's candidate set). */
  share: null as unknown,
  /** The stored smoothed series payload; null serves no row. */
  smoothedPayload: null as unknown,
  /** Every `strategy_analytics_series.kind` a build asked for (conventions reads are not series). */
  seriesKinds: [] as string[],
  csv: [] as { date: string; daily_return: number }[],
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "strategy_shares") {
        return { select: () => ({ is: async () => ({ data: [fake.share], error: null }) }) };
      }
      if (table === "strategy_keys") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          then: (resolve: (v: unknown) => unknown) => resolve({ count: 1, error: null }),
        };
        return chain;
      }
      if (table === "strategies") {
        const b: Record<string, unknown> = {};
        for (const m of ["select", "eq", "or", "abortSignal"]) b[m] = () => b;
        b.maybeSingle = async () => ({ data: fake.strategy, error: null });
        return b;
      }
      if (table === "csv_daily_returns") {
        let after: string | null = null;
        const b: Record<string, unknown> = {};
        for (const m of ["select", "eq", "order", "limit"]) b[m] = () => b;
        b.gt = (_c: string, v: string) => {
          after = v;
          return b;
        };
        b.then = (resolve: (v: unknown) => unknown) =>
          resolve({ data: fake.csv.filter((r) => after === null || r.date > after), error: null });
        return b;
      }
      if (table === "strategy_analytics_series") {
        let selected = "";
        let kind: string | undefined;
        const b: Record<string, unknown> = {};
        b.select = (s?: string) => {
          selected = String(s);
          return b;
        };
        b.eq = (col: string, v: string) => {
          if (col === "kind") kind = v;
          return b;
        };
        b.maybeSingle = async () => {
          // The cash conventions echo is a JSON-path projection, not a series: no row, not recorded.
          if (selected === "conventions:payload->conventions") return { data: null, error: null };
          if (kind) fake.seriesKinds.push(kind);
          if (kind === "smoothed_mtm_daily_returns" && fake.smoothedPayload !== null) {
            return { data: { payload: fake.smoothedPayload }, error: null };
          }
          return { data: null, error: null };
        };
        return b;
      }
      if (table === "benchmark_prices") {
        const b: Record<string, unknown> = {};
        for (const m of ["select", "eq", "gte", "lte", "lt", "order", "limit", "gt"]) b[m] = () => b;
        b.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });
        return b;
      }
      throw new Error(`smoothed-segment-withheld harness read an unexpected table: ${table}`);
    },
  }),
}));

// --- Fixtures ---------------------------------------------------------------------------------------

const STRATEGY_ID = "11111111-2222-4333-8444-555555555555";
const OWNER_ID = "00000000-0000-4000-8000-0000000000a1";
const NONCE = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const GENERATION = 3;
const VALID_TOKEN = deriveShareToken(STRATEGY_ID, NONCE, GENERATION);

/** The reason literal and the sentence, TYPED (never imported). */
const OPTIONS_REASON = "unsmoothed_options_book";
const WITHHELD_REASON = "smoothed_basis_withheld";
const WITHHELD_SENTENCE =
  "Smoothed mark-to-market unavailable: the smoothed valuation of this strategy's open option positions could not be confirmed across its whole record, so its figures are withheld.";
const SEGMENT = "Smoothed mark-to-market";

/** Distinctive figures that occur nowhere else in the fixture. */
const SM_SHARPE = 8.7613;
const SM_CUM = 12713.7381;
const CASH = {
  cumulative_return: 0.4123,
  volatility: 0.2234,
  max_drawdown: -0.1345,
  cagr: 0.3456,
  sharpe: 1.4567,
  sortino: 2.1678,
  calmar: 3.0789,
};
const SMOOTHED = {
  cumulative_return: SM_CUM,
  volatility: 3.9041,
  max_drawdown: -0.5512,
  cagr: 24030457.2341,
  sharpe: SM_SHARPE,
  sortino: 9.1127,
  calmar: 5886537.8164,
};
const SMOOTHED_SERIES_PAYLOAD = {
  schema: 1,
  basis: "smoothed_mtm",
  rows: [
    { date: "2025-12-20", return: 0.0113 },
    { date: "2025-12-21", return: -0.0127 },
    { date: "2025-12-23", return: 0.0191 },
  ],
  gap_spans: [{ start: "2025-12-22", end: "2025-12-22" }],
  conventions: { periods_per_year: 365, cumulative_method: "geometric", day_basis: "calendar" },
};

/** The PROD-shape flags: an unpromoted option-active composite. */
const PROD_FLAGS = {
  composite: true,
  twr_chain_broken: true,
  headline_since: "2025-12-16",
  dust_nav_guard: true,
  tiny_base_guard: true,
  mtm_gated_reason: OPTIONS_REASON,
};

function csvRows(n: number): { date: string; daily_return: number }[] {
  const start = Date.parse("2025-12-01T00:00:00Z");
  return Array.from({ length: n }, (_, i) => ({
    date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
    daily_return: ((i % 7) - 3) / 1000,
  }));
}

function compositeRow(flags: Row, byBasis: unknown): Row {
  return {
    id: STRATEGY_ID,
    name: "Synthetic Smoothed Withheld Fixture",
    codename: null,
    disclosure_tier: null,
    status: "published",
    markets: [],
    strategy_types: [],
    description: null,
    subtypes: [],
    supported_exchanges: [],
    leverage_range: null,
    aum: null,
    max_capacity: null,
    avg_daily_turnover: null,
    start_date: null,
    benchmark: null,
    asset_class: "crypto",
    returns_denominator_config: null,
    strategy_analytics: {
      daily_returns: null,
      returns_series: null,
      computed_at: "2026-03-01T00:00:00Z",
      data_quality_flags: flags,
      computation_status: "complete",
      ...byBasisAliasRow(byBasis),
    },
  };
}

function seed(flags: Row, byBasis: unknown, opts: { smoothedSeries?: boolean } = {}) {
  fake.strategy = compositeRow(flags, byBasis);
  fake.share = { strategy_id: STRATEGY_ID, generation: GENERATION, nonce: NONCE };
  fake.csv = csvRows(40);
  fake.smoothedPayload = opts.smoothedSeries === false ? null : SMOOTHED_SERIES_PAYLOAD;
  fake.seriesKinds = [];
}

/** Depth-first search of an RSC element tree for the element carrying the FactsheetView props. */
function findViewProps(node: unknown): { payload: FactsheetPayload; recipientShare?: boolean } | null {
  if (node == null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findViewProps(child);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as { props?: { payload?: unknown; recipientShare?: boolean; children?: unknown } };
  if (el.props?.payload != null) {
    return { payload: el.props.payload as FactsheetPayload, recipientShare: el.props.recipientShare };
  }
  return findViewProps(el.props?.children ?? null);
}

async function shareRoutePayload(): Promise<{ payload: FactsheetPayload; recipientShare: boolean | undefined }> {
  const { default: Page } = await import("@/app/factsheet-share/[token]/page");
  const el = (await Page({ params: Promise.resolve({ token: VALID_TOKEN }) })) as ReactElement;
  const hit = findViewProps(el);
  expect(hit, "the share route renders a FactsheetView with a payload").not.toBeNull();
  return { payload: hit!.payload, recipientShare: hit!.recipientShare };
}

async function ownerPayload(): Promise<FactsheetPayload> {
  const out = await fetchAndBuildPayloadWithReason(STRATEGY_ID, (q) => withPublishedOrOwner(q, OWNER_ID));
  expect(out.reason, "the owner-lane build produced a payload").toBeNull();
  return out.payload!;
}

function renderBody(payload: FactsheetPayload, recipientShare: boolean) {
  return render(
    <FactsheetProvider payload={payload} persist={false}>
      <FactsheetBody payload={payload} hideHeader hideFooter={false} {...(recipientShare ? { recipientShare: true } : {})} />
    </FactsheetProvider>,
  );
}

const lsStore = new Map<string, string>();
const localStorageMock = {
  getItem: vi.fn((k: string) => lsStore.get(k) ?? null),
  setItem: vi.fn((k: string, v: string) => void lsStore.set(k, v)),
  removeItem: vi.fn((k: string) => void lsStore.delete(k)),
  clear: vi.fn(() => lsStore.clear()),
  key: vi.fn(() => null),
  length: 0,
};
beforeEach(() => {
  vi.stubGlobal("localStorage", localStorageMock);
  lsStore.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

/** The segment element, queried inside its own container. */
function segment(container: HTMLElement, label: string): HTMLElement {
  const group = container.querySelector('[role="group"][aria-label="Metrics basis"]');
  expect(group, "the Metrics basis group renders").not.toBeNull();
  return within(group as HTMLElement).getByText(label);
}

/**
 * The shared assertions of a WITHHELD smoothed segment. Rule 9: each group is a different way a
 * reader could still be handed figures from a smoothed series that failed promotion.
 */
function expectPayloadWithheld(payload: FactsheetPayload) {
  // The gate itself. If this were open, the control would offer the segment (the PROD defect).
  expect(payload.smoothedGate).toEqual({ available: false, reason: WITHHELD_REASON });
  // The stored object must not ride in the payload: it is serialized to every share-link
  // recipient's browser even when the segment is disabled.
  expect(payload.metricsByBasis?.smoothed_mtm).toBeUndefined();
  expect(payload.seriesByBasis?.smoothed_mtm).toBeUndefined();
  const wire = JSON.stringify(payload);
  expect(wire).not.toContain(String(SM_SHARPE));
  expect(wire).not.toContain(String(SM_CUM));
  // Founder 2026-12-30: the CHARTS are drawn from the stored market-value series; its figures stay out.
  expect(fake.seriesKinds).toContain(SMOOTHED_KIND);
}

function expectDomWithheld(container: HTMLElement) {
  const smoothed = segment(container, SEGMENT);
  // Disabled by the same aria-disabled idiom as the Mark-to-market sibling, with the sentence as
  // its tooltip. If it were enabled, a click would switch the figures to the failed series.
  expect(smoothed.getAttribute("aria-disabled")).toBe("true");
  expect(smoothed.getAttribute("title")).toBe(WITHHELD_SENTENCE);
  // The muted paragraph carries the sentence too, steady and never amber: it does not heal itself.
  const para = within(container).getAllByText(WITHHELD_SENTENCE).find((el) => el.tagName === "P");
  expect(para, "the muted withheld paragraph under the control").toBeDefined();
  expect(para!.className).toContain("text-text-muted");
  expect(para!.className).not.toContain("text-warning");
  expect(para!.getAttribute("style")).toBeNull();
  // Cash settlement stays the active basis, and a click on the disabled segment does not move it.
  const cash = segment(container, "Cash settlement");
  expect(cash.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(smoothed);
  expect(cash.getAttribute("aria-pressed")).toBe("true");
  // No smoothed Sharpe is printed anywhere (8.7613 formats to 8.76).
  expect(container.textContent ?? "").not.toContain("8.76");
  // The Mark-to-market sibling still carries its own options-book sentence.
  const mtm = segment(container, "Mark-to-market");
  expect(mtm.getAttribute("title")).toBe(mtmDisabledReasonCopy(OPTIONS_REASON));
}

describe("G252-SMOOTHED-SEGMENT S1 — the share route (recipient lane), through the real builder and the real body", () => {
  it("an unpromoted options composite's smoothed segment is disabled with the withheld sentence, and no smoothed figure is in the payload", async () => {
    seed(PROD_FLAGS, { cash_settlement: CASH, smoothed_mtm: SMOOTHED });
    const { payload, recipientShare } = await shareRoutePayload();
    expect(recipientShare).toBe(true);
    expectPayloadWithheld(payload);
    const { container } = renderBody(payload, true);
    expectDomWithheld(container);
    cleanup();
  });

  it("the sentence's vocabulary names no flag, job, promotion or chain break (T-252-04)", () => {
    expect(WITHHELD_SENTENCE).not.toMatch(/_|promot|chain|flag|job/i);
  });
});

describe("G252-SMOOTHED-SEGMENT F1 — the owner lane's own builder call, no recipientShare", () => {
  it("the owner factsheet withholds the smoothed segment exactly as the share page does", async () => {
    seed(PROD_FLAGS, { cash_settlement: CASH, smoothed_mtm: SMOOTHED });
    const payload = await ownerPayload();
    expectPayloadWithheld(payload);
    const { container } = renderBody(payload, false);
    expectDomWithheld(container);
    cleanup();
  });
});

describe("G252-SMOOTHED-SEGMENT C1-C4 — the controls that pin what does NOT change", () => {
  it("C1 promoted: the marker with no reason still opens on the smoothed basis, segment enabled and active", async () => {
    // Anti-vacuity as well: the harness CAN render an enabled smoothed segment, and the trigger
    // does not fire on a promoted row (Phase 133's intent survives where the series passed).
    seed({ composite: true, headline_basis: "smoothed_mtm" }, { cash_settlement: CASH, smoothed_mtm: SMOOTHED });
    const payload = await ownerPayload();
    expect(payload.smoothedGate?.available).toBe(true);
    expect(payload.headlineBasis).toBe("smoothed_mtm");
    expect(payload.metricsByBasis?.smoothed_mtm).toEqual(SMOOTHED);
    expect(fake.seriesKinds).toContain(SMOOTHED_KIND);
    const { container } = renderBody(payload, false);
    const smoothed = segment(container, SEGMENT);
    expect(smoothed.getAttribute("aria-disabled")).toBeNull();
    expect(smoothed.getAttribute("aria-pressed")).toBe("true");
    cleanup();
  });

  it("C2 not computed: with no stored market values there is nothing to draw, and the cash curve is no stand-in", async () => {
    // Founder 2026-12-30: an options composite's charts are market values or nothing.
    seed(PROD_FLAGS, { cash_settlement: CASH }, { smoothedSeries: false });
    const out = await fetchAndBuildPayloadWithReason(STRATEGY_ID, (q) => withPublishedOrOwner(q, OWNER_ID));
    expect(out.payload).toBeNull();
    expect(out.reason).toBe("composite_unbuildable");
  });

  it("C3 fail-safe: the reason AND the marker AND a stored smoothed object is withheld, with no headline basis", async () => {
    // The reason always wins over the marker (isSmoothedHeadlineRow). A row carrying both is not a
    // promoted row, so withholding is the safe direction.
    seed({ ...PROD_FLAGS, headline_basis: "smoothed_mtm" }, { cash_settlement: CASH, smoothed_mtm: SMOOTHED });
    const payload = await ownerPayload();
    expectPayloadWithheld(payload);
    expect(payload.headlineBasis).toBeUndefined();
  });

  it("C5 degenerate object: the reason AND a stored smoothed object with no usable headline is withheld, not 'not computed'", async () => {
    // Rule 9, SF-01: the withhold keys on the stored OBJECT, not on a usable headline. A blown-up
    // smoothed series can store a null cumulative_return beside a finite sharpe or cagr
    // (rebuildMetricsJsonByBasis keeps a basis while any one value is finite). Keyed on the headline,
    // that row stayed in the payload, was serialized to every share-link recipient, and read
    // "has not been computed", which is false. The founder decision (2026-12-01) is that no withheld
    // smoothed figure reaches a browser, so this must read withheld and ship no smoothed key.
    seed(PROD_FLAGS, { cash_settlement: CASH, smoothed_mtm: { ...SMOOTHED, cumulative_return: null } });
    const payload = await ownerPayload();
    expectPayloadWithheld(payload);
    const { container } = renderBody(payload, false);
    expectDomWithheld(container);
    cleanup();
  });

  it.each(["Unsmoothed_Options_Book", " unsmoothed_options_book"])(
    "C4 strictness: the untrusted reason %j is not the book, so the gate stays open as at HEAD",
    async (reason) => {
      // The same strict predicate the wave-1 cash withhold uses (T-252-01): no trim, no case fold.
      seed({ composite: true, mtm_gated_reason: reason }, { cash_settlement: CASH, smoothed_mtm: SMOOTHED });
      const payload = await ownerPayload();
      expect(payload.smoothedGate?.available).toBe(true);
      expect(payload.metricsByBasis?.smoothed_mtm).toEqual(SMOOTHED);
    },
  );
});

/**
 * Founder 2026-12-30: "May the charts use market values?" "Yes". The charts of an options composite
 * whose headline is withheld are drawn from the stored market-value series. The numbers are typed by
 * hand from the fixture: +1.13%, -1.27%, (22 Dec has no value), +1.91%.
 */
describe("market-value charts of a withheld options composite", () => {
  const CAPTION = "Charts show market values, including open option positions.";

  it("the shared link draws the market days, and the cash days never appear", async () => {
    seed(PROD_FLAGS, { cash_settlement: CASH, smoothed_mtm: SMOOTHED });
    const { payload } = await shareRoutePayload();
    expect(payload.dates).toEqual(["2025-12-20", "2025-12-21", "2025-12-23"]);
    expect(payload.strategyReturns).toEqual([0.0113, -0.0127, 0.0191]);
    // 1.0113 x 0.9873 x 1.0191
    expect(payload.strategyEquity.at(-1)).toBeCloseTo(1.017527, 6);
    // The headline is as withheld as before.
    expect(payload.metricsByBasis?.cash_settlement?.cumulative_return).toBeNull();
    expect(payload.dataQuality?.headlineWithheldCause).toBe("options_cash_wallet");
  });

  it("every day the market values do not cover is named: inside, before and after the series", async () => {
    // The cash record runs 1 Dec 2025 to 9 Jan 2026 (40 days); market values cover 20 to 23 Dec.
    seed(PROD_FLAGS, { cash_settlement: CASH, smoothed_mtm: SMOOTHED });
    const { payload } = await shareRoutePayload();
    expect(payload.chartGaps).toEqual([
      { start: "2025-12-01", end: "2025-12-19", kind: "gap", days: 19 },
      { start: "2025-12-22", end: "2025-12-22", kind: "gap", days: 1 },
      { start: "2025-12-24", end: "2026-01-09", kind: "gap", days: 17 },
    ]);
    const { container } = renderBody(payload, true);
    const titles = [...container.querySelectorAll("title")].map((t) => t.textContent);
    expect(titles).toContain("No data 2025-12-01 \u2192 2025-12-19 (19 days)");
    expect(titles).toContain("No data 2025-12-22 \u2192 2025-12-22 (1 days)");
    expect(titles).toContain("No data 2025-12-24 \u2192 2026-01-09 (17 days)");
    expect(container.textContent).toContain(CAPTION);
    cleanup();
  });

  it("a day missing from the stored rows is named even when the stored gap list does not have it", async () => {
    seed(PROD_FLAGS, { cash_settlement: CASH, smoothed_mtm: SMOOTHED });
    fake.smoothedPayload = { ...SMOOTHED_SERIES_PAYLOAD, gap_spans: [] };
    const { payload } = await shareRoutePayload();
    expect(payload.chartGaps).toContainEqual({ start: "2025-12-22", end: "2025-12-22", kind: "gap", days: 1 });
  });

  it("a promoted row whose market figures are unusable draws the market days, never the cash ones", async () => {
    seed(
      { composite: true, headline_basis: "smoothed_mtm" },
      { cash_settlement: CASH, smoothed_mtm: { ...SMOOTHED, cumulative_return: null } },
    );
    const payload = await ownerPayload();
    expect(payload.dates).toEqual(["2025-12-20", "2025-12-21", "2025-12-23"]);
    expect(payload.dataQuality?.headlineWithheld).toBe(true);
  });

  it("a promoted row with no market series is refused, not drawn from cash", async () => {
    seed(
      { composite: true, headline_basis: "smoothed_mtm" },
      { cash_settlement: CASH, smoothed_mtm: SMOOTHED },
      { smoothedSeries: false },
    );
    const out = await fetchAndBuildPayloadWithReason(STRATEGY_ID, (q) => withPublishedOrOwner(q, OWNER_ID));
    expect(out.reason).toBe("composite_unbuildable");
  });

  it("only the days between two keys enter a figure; near-empty and guard days are named, never counted", async () => {
    // 1 Dec +2%, then -1% on 2, 4, 7 and 9 Dec. 3 Dec is a guard day, 8 Dec a near-empty account,
    // 5 and 6 Dec lie between two keys.
    const days: [string, number][] = [
      ["2025-12-01", 0.02], ["2025-12-02", -0.01], ["2025-12-04", -0.01], ["2025-12-07", -0.01], ["2025-12-09", -0.01],
    ];
    const between = { start: "2025-12-05", end: "2025-12-06" };
    seed(
      { ...PROD_FLAGS, cumulative_method: "simple", gap_spans: [between], tiny_base_days: ["2025-12-08"] },
      { cash_settlement: CASH, smoothed_mtm: SMOOTHED },
    );
    fake.csv = days.map(([date]) => ({ date, daily_return: 0.5 }));
    fake.smoothedPayload = {
      ...SMOOTHED_SERIES_PAYLOAD,
      rows: days.map(([date, value]) => ({ date, return: value })),
      gap_spans: [{ start: "2025-12-03", end: "2025-12-03" }, between, { start: "2025-12-08", end: "2025-12-08" }],
      nan_dates: ["2025-12-03", "2025-12-08"],
    };
    const { payload } = await shareRoutePayload();
    // Under water on 4 rows plus the 2 days between the keys.
    expect(payload.strategyMetrics.longest_dd).toBe(6);
    // The CAGR is withheld on the page. Its calculation reads the same list: the returns sum to -2%
    // over 5 rows plus those 2 days, times 365.
    const { cagr } = compute(payload.strategyReturns, payload.dates, 0, 365, {
      cumulativeMethod: "arithmetic",
      missingSegments: payload.missingSegments,
    });
    expect(cagr).toBeCloseTo((-0.02 / 7) * 365, 9);
    expect(payload.missingSegments).toEqual([{ ...between, kind: "gap", days: 2 }]);
    // The page names every one of the four days.
    const { container } = renderBody(payload, true);
    const titles = [...container.querySelectorAll("title")].map((t) => t.textContent);
    expect(titles).toContain("No data 2025-12-03 \u2192 2025-12-03 (1 days)");
    expect(titles).toContain("No data 2025-12-05 \u2192 2025-12-06 (2 days)");
    expect(titles).toContain("No data 2025-12-08 \u2192 2025-12-08 (1 days)");
    expect(container.textContent).toContain("3 gaps shown as breaks");
    cleanup();
  });

  it("CONTROL: a composite without the options reason keeps its cash days, its own gaps and no caption", async () => {
    seed(
      { composite: true, gap_spans: [{ start: "2025-12-05", end: "2025-12-05" }] },
      { cash_settlement: CASH },
    );
    const payload = await ownerPayload();
    expect(payload.dates).toHaveLength(40);
    expect(payload.strategyReturns[0]).toBe(-0.003);
    expect(payload.missingSegments).toEqual([{ start: "2025-12-05", end: "2025-12-05", kind: "gap", days: 1 }]);
    expect(payload.dataQuality).not.toHaveProperty("chartsAtMarketValue");
    expect(payload.chartGaps).toBeUndefined();
    expect(fake.seriesKinds).not.toContain(SMOOTHED_KIND);
    const { container } = renderBody(payload, false);
    expect(container.textContent).not.toContain(CAPTION);
    cleanup();
  });
});
