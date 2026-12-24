import { describe, it, expect } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { AllocationDashboardV2 } from "./AllocationDashboardV2";
import { DEGRADE_WARNINGS } from "@/lib/degrade-warnings";
import type { MyAllocationDashboardPayload } from "@/lib/queries";

// ---------------------------------------------------------------------------
// Phase 164.6.6.2.1 plan 17 (D-09, D-20). When a native-unit account is left
// out of the dollar total because the BTC close for one of its days is not
// stored, the Overview names it: a drop in the total is never silent. The day
// is the one the writer recorded, the labels are the owner's own.
//
// Phase 289 plan 08 (G7): the WHOLE kind (the writer could not date the account) moved into
// S3 "Not in AUM", one line per key, so a fact prints once. The whole-kind arms below assert
// it in S3 and nowhere else. Phase 291 plan 13 (G8) moved the DATED kind into the AUM headline
// (S1), so this note keeps the history kind alone.
// ---------------------------------------------------------------------------

import { vi } from "vitest";

vi.mock("@/components/portfolio/InsightStrip", () => ({
  InsightStrip: () => <div data-testid="mock-insight-strip" />,
}));
vi.mock("./components/AlertBanner", () => ({
  AlertBanner: () => <div data-testid="mock-alert-banner" />,
}));
vi.mock("./widgets/performance/EquityChart", () => ({
  default: () => <div data-testid="mock-equity-chart" />,
}));
vi.mock("@/app/factsheet/[id]/v2/factsheet-context", () => ({
  FactsheetProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/app/factsheet/[id]/v2/FactsheetView", () => ({
  FactsheetBody: () => <div data-testid="mock-factsheet-body" />,
}));
vi.mock("@/lib/factsheet/allocator-portfolio-payload", () => ({
  buildAllocatorPortfolioFactsheetPayload: () => null,
}));

const baseProps = {
  portfolio: {
    id: "p1",
    user_id: "u1",
    name: "Test Portfolio",
    description: null,
    created_at: "2023-01-01T00:00:00Z",
    is_test: false,
  },
  strategies: [],
  analytics: {
    total_aum: 100_000,
    return_ytd: 0.1,
    return_mtd: 0.01,
    portfolio_sharpe: 1.2,
    portfolio_max_drawdown: -0.05,
    portfolio_volatility: 0.15,
    avg_pairwise_correlation: 0.25,
    attribution_breakdown: null,
  } as never,
  apiKeys: [
    {
      id: "k1",
      exchange: "okx",
      is_active: true,
      sync_status: "complete",
      last_sync_at: "2026-05-28T11:00:00Z",
      sync_error: null,
      disconnected_at: null,
      label: "OKX Key",
    },
  ] as never,
  holdingsSummary: [
    {
      symbol: "BTC",
      quantity: 1,
      mark_price_usd: 50_000,
      value_usd: 50_000,
      venue: "okx",
      holding_type: "spot",
      api_key_id: "k1",
      side: null,
      entry_price: null,
      unrealized_pnl_usd: null,
    },
  ] as never,
  flaggedHoldings: [],
  // An accepted curve, so the AUM is a figure and its headline can say what it leaves out.
  equityDailyPoints: [
    { date: "2026-10-07", value: 99_000 },
    { date: "2026-10-08", value: 100_000 },
  ],
  activeVenues: [],
  snapshotCount: 0,
  allocator_id: "alloc-1",
  alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
  allKeysStale: false,
  lastSyncAt: "2026-05-28T11:00:00Z",
  hasSyncing: false,
} as unknown as MyAllocationDashboardPayload;

type Account = NonNullable<MyAllocationDashboardPayload["unpricedNativeAccounts"]>[number];
/** dated (the default), or a whole-out / history account when a kind is named. A BTC account: its input is btc_close. */
const A = (label: string, day: string | null = "2026-10-08"): Account =>
  day === null
    ? { apiKeyId: `id-${label}`, label, day: null, kind: "whole" }
    : { apiKeyId: `id-${label}`, label, day, kind: "dated", input: "btc_close" };
const W = (label: string): Account => A(label, null);
const H = (label: string, holeDays: number): Account => ({
  apiKeyId: `id-${label}`,
  label,
  day: null,
  kind: "history",
  holeDays,
  input: "btc_close",
});

/** The same account facts for a euro key (291 FX-06), or a token outside the closed set (null). */
const inputAs = (account: Account, input: "eur_rate" | null): Account =>
  account.kind === "whole" ? account : { ...account, input };
const E = (account: Account): Account => inputAs(account, "eur_rate");

const TID = "dashboard-unpriced-account-note";
// Phase 199 plan 03 (CD-05): BTC history and latest-day sentences end with A-WAIT-CLOSE, whole ones with A-CONTACT-CHECK.
const WAIT_CLOSE = " It is priced once that day's BTC close is stored.";
const CONTACT_CHECK = " Use the contact form to have it checked.";

function renderWith(
  accounts: Account[] | undefined,
  state: "ready" | "rebuilding" = "ready",
  extra: Record<string, unknown> = {},
) {
  return render(
    <AllocationDashboardV2
      {...baseProps}
      equityHistoryState={state}
      unpricedNativeAccounts={accounts}
      {...extra}
    />,
  );
}

/** 291 G8: the latest-day fact is the AUM headline's S1 line; this note keeps the history kind. */
const S1 = "glance-aum-incomplete";
const s1 = (labels: string, day = "Oct\u00a08,\u00a02026") =>
  `${day} is incomplete: the AUM leaves out ${labels} for that day, because no BTC close is stored for that day.${WAIT_CLOSE}`;

describe("AllocationDashboardV2: the account left out of the total is named (164.6.6.2.1 D-20)", () => {
  it("G8: an account left out of the latest day is named once, in the AUM headline, and the old note is gone", () => {
    renderWith([A("BTC desk")]);
    expect(screen.getByTestId(S1).textContent).toBe(`\u26a0 ${s1("BTC desk")}`);
    expect(document.body.textContent!.split("BTC desk")).toHaveLength(2);
    expect(document.body.textContent).not.toContain("The total leaves out");
    expect(screen.queryByTestId(TID)).toBeNull();
    expect(DEGRADE_WARNINGS.map((e) => e.id)).not.toContain("allocation.unpriced-dated");
  });

  it("two accounts: joined by ' and '", () => {
    renderWith([A("Alpha"), A("BTC desk")]);
    expect(screen.getByTestId(S1).textContent).toBe(`\u26a0 ${s1("Alpha and BTC desk")}`);
  });

  it("three or more: commas with ' and ' before the last, no serial comma", () => {
    renderWith([A("A"), A("B"), A("C"), A("D")]);
    expect(screen.getByTestId(S1).textContent).toBe(`\u26a0 ${s1("A, B, C and D")}`);
  });

  it("sorts ascending by label whatever order the payload carries", () => {
    renderWith([A("Zed"), A("Alpha"), A("Mid")]);
    expect(screen.getByTestId(S1).textContent).toBe(`\u26a0 ${s1("Alpha, Mid and Zed")}`);
  });

  it("accounts on different days get one sentence per day, each day stated", () => {
    renderWith([A("Alpha", "2026-10-06"), A("Mid", "2026-10-08"), A("Zed", "2026-10-08")]);
    expect(screen.getByTestId(S1).textContent).toBe(
      `\u26a0 ${s1("Alpha", "Oct\u00a06,\u00a02026")} ${s1("Mid and Zed")}`,
    );
  });

  // R2-WR-02: three kinds, three sentences. Each states only what its kind guarantees. The whole
  // kind is S3's now (289-08 G7): one line per key, the shipped sentence, no `also`.
  describe("a whole-out account (the writer could not date it): the total leaves it out entirely, in S3", () => {
    const WHOLE = (label: string) =>
      `The total leaves out ${label} entirely: it cannot be priced in USD right now.` + CONTACT_CHECK;
    const s3Lines = () =>
      Array.from(screen.getByTestId("aum-not-in-aum").querySelectorAll("p[data-degrade-id]")).map(
        (n) => n.textContent,
      );

    it("one account: says it is out of the total, right now, with no date and no 'yet'; the old note does not render", () => {
      renderWith([W("BTC desk")]);
      expect(s3Lines()).toEqual([WHOLE("BTC desk")]);
      expect(screen.queryByTestId(TID)).toBeNull();
    });

    it("several: one line per key, sorted by label", () => {
      renderWith([W("Zed"), W("Alpha"), W("Mid")]);
      expect(s3Lines()).toEqual([WHOLE("Alpha"), WHOLE("Mid"), WHOLE("Zed")]);
    });

    it("beside a dated account: S1 names the dated ones only, S3 prints the whole line without 'also'", () => {
      renderWith([W("Alpha"), A("Mid"), A("Zed")]);
      expect(screen.getByTestId(S1).textContent).toBe(`\u26a0 ${s1("Mid and Zed")}`);
      expect(s3Lines()).toEqual([WHOLE("Alpha")]);
    });

    // Rule 9 (N8-D): one fact, one sentence.
    it("once: the whole id renders only inside S3, never in the note", () => {
      const { container } = renderWith([W("Alpha"), A("Mid"), H("Zed", 2)]);
      const els = Array.from(container.querySelectorAll('[data-degrade-id="allocation.unpriced-whole"]'));
      expect(els).toHaveLength(1);
      expect(screen.getByTestId("aum-not-in-aum").contains(els[0])).toBe(true);
      expect(screen.getByTestId(TID).querySelector('[data-degrade-id="allocation.unpriced-whole"]')).toBeNull();
    });
  });

  describe("a history account (interior gaps only): the note is about the curve, never the total", () => {
    it("one account, several days: names the count against the equity history", () => {
      renderWith([H("BTC desk", 2)]);
      const note = screen.getByTestId(TID);
      expect(note.getAttribute("role")).toBe("status");
      expect(note.tagName).toBe("P");
      expect(note.className).toBe("mb-3 px-1 text-sm text-text-secondary");
      const text = note.textContent;
      expect(text).toBe(
        "The equity history leaves out BTC desk on 2 days: no BTC close is stored for those days, so it could not be priced in USD." + WAIT_CLOSE,
      );
      // The account IS in the headline total: the sentence must not say otherwise.
      expect(text).not.toMatch(/The total/);
      expect(text).not.toMatch(/right now|yet/);
    });

    it("one day: singular", () => {
      renderWith([H("BTC desk", 1)]);
      expect(screen.getByTestId(TID).textContent).toBe(
        "The equity history leaves out BTC desk on 1 day: no BTC close is stored for that day, so it could not be priced in USD." + WAIT_CLOSE,
      );
    });

    it("several accounts: each with its own count, plural tail", () => {
      renderWith([H("Zed", 3), H("Alpha", 1)]);
      expect(screen.getByTestId(TID).textContent).toBe(
        "The equity history leaves out Alpha on 1 day and Zed on 3 days: no BTC close is stored for those days, so they could not be priced in USD." + WAIT_CLOSE,
      );
    });

    it("prints alone when a dated account is present too, which S1 names", () => {
      renderWith([H("Alpha", 2), A("Mid"), W("Zed")]);
      expect(screen.getByTestId(S1).textContent).toBe(`\u26a0 ${s1("Mid")}`);
      expect(screen.getByTestId(TID).textContent).toBe(
        "The equity history leaves out Alpha on 2 days: no BTC close is stored for those days, so it could not be priced in USD." + WAIT_CLOSE,
      );
    });
  });

  describe("per price input (291 FX-06, UI-SPEC § History line)", () => {
    const EUR_TAIL = " It is priced once an ECB fixing for that day is stored.";
    const ids = () =>
      Array.from(screen.getByTestId(TID).querySelectorAll("[data-degrade-id]")).map((n) =>
        n.getAttribute("data-degrade-id"),
      );

    it("a euro and a bitcoin history render two sentences in one note, the euro one first", () => {
      // Labels are chosen so that label order would put the BTC account first.
      renderWith([H("Alpha BTC", 2), E(H("Zed EUR", 1))]);
      expect(screen.getByTestId(TID).textContent).toBe(
        "The equity history leaves out Zed EUR on 1 day: no ECB fixing is stored for that day, so it could not be priced in USD." +
          EUR_TAIL +
          " The equity history leaves out Alpha BTC on 2 days: no BTC close is stored for those days, so it could not be priced in USD." +
          WAIT_CLOSE,
      );
      expect(ids()).toEqual(["allocation.unpriced-history-eur", "allocation.unpriced-history"]);
      expect(screen.getAllByRole("status").filter((n) => n.getAttribute("data-testid") === TID)).toHaveLength(1);
    });

    it("a euro history alone names the ECB fixing and never BTC", () => {
      renderWith([E(H("MT5 EUR", 3))]);
      const text = screen.getByTestId(TID).textContent;
      expect(text).toBe(
        "The equity history leaves out MT5 EUR on 3 days: no ECB fixing is stored for those days, so it could not be priced in USD." + EUR_TAIL,
      );
      expect(text).not.toContain("BTC");
      expect(ids()).toEqual(["allocation.unpriced-history-eur"]);
    });

    it("a euro dated entry is named in S1 with the ECB fixing, and nothing says 'BTC close' about it", () => {
      renderWith([E(A("MT5 EUR"))]);
      expect(screen.getByTestId(S1).textContent).toContain("the AUM leaves out MT5 EUR for that day, because no ECB fixing");
      expect(screen.queryByTestId(TID)).toBeNull();
      expect(document.body.textContent).not.toContain("BTC close");
    });

    it("beside a euro dated entry the bitcoin sentence never names the euro account", () => {
      renderWith([E(A("Alpha EUR")), A("BTC desk")]);
      expect(
        document.querySelector('[data-degrade-id="allocation.aum.incomplete-btc"]')?.textContent,
      ).toBe(s1("BTC desk"));
    });

    it("a whole account beside only a euro dated entry prints in S3 alone, and the note stays absent", () => {
      renderWith([E(A("Alpha EUR")), W("Zed")]);
      expect(screen.queryByTestId(TID)).toBeNull();
      expect(screen.getByTestId("aum-not-in-aum").textContent).toContain(
        "The total leaves out Zed entirely: it cannot be priced in USD right now." + CONTACT_CHECK,
      );
    });

    it("an unknown input prints no cause: no history sentence and no dated sentence, in either unit's words", () => {
      renderWith([inputAs(H("Alpha", 2), null), inputAs(A("Mid"), null)]);
      expect(screen.queryByTestId(TID)).toBeNull();
      expect(screen.queryByTestId(S1)).toBeNull();
      cleanup();
      renderWith([inputAs(H("Alpha", 2), null), H("BTC desk", 1)]);
      expect(screen.getByTestId(TID).textContent).toBe(
        "The equity history leaves out BTC desk on 1 day: no BTC close is stored for that day, so it could not be priced in USD." + WAIT_CLOSE,
      );
    });
  });

  it("each sentence kind carries its own registry id; the whole line (in S3) links the contact form", () => {
    renderWith([H("Alpha", 2), A("Mid"), W("Zed")]);
    const idsIn = (testId: string) =>
      Array.from(screen.getByTestId(testId).querySelectorAll("[data-degrade-id]")).map((n) =>
        n.getAttribute("data-degrade-id"),
      );
    expect(idsIn(S1)).toEqual(["allocation.aum.incomplete-btc"]);
    expect(idsIn(TID)).toEqual(["allocation.unpriced-history"]);
    const whole = screen.getByTestId("aum-not-in-aum").querySelector('[data-degrade-id="allocation.unpriced-whole"]');
    const link = whole?.querySelector("a");
    expect(link?.textContent).toBe("contact form");
    expect(link?.getAttribute("href")).toContain("topic=support");
  });

  it("a list holding only whole accounts renders no note (no empty status paragraph), only S3", () => {
    renderWith([W("Alpha")]);
    expect(screen.queryByTestId(TID)).toBeNull();
    expect(screen.getByTestId("aum-not-in-aum")).toBeTruthy();
  });

  it("is absent when nothing is omitted, when the prop is absent, and while the history is rebuilding", () => {
    renderWith([]);
    expect(screen.queryByTestId(TID)).toBeNull();
    cleanup();
    renderWith(undefined);
    expect(screen.queryByTestId(TID)).toBeNull();
    cleanup();
    renderWith([A("Alpha"), H("BTC desk", 1)], "rebuilding");
    expect(screen.queryByTestId(TID)).toBeNull();
    expect(screen.queryByTestId(S1)).toBeNull();
  });

  it("sits directly after the departed-history note and before the InsightStrip", () => {
    renderWith([H("BTC desk", 1)], "ready", { departedHistoryUnavailable: true });
    const departed = screen.getByTestId("dashboard-departed-history-note");
    const note = screen.getByTestId(TID);
    const strip = screen.getByTestId("mock-insight-strip");
    expect(departed.nextElementSibling).toBe(note);
    expect(note.nextElementSibling).toBe(strip);
  });

  it("sits before the InsightStrip when there is no departed-history note", () => {
    renderWith([H("BTC desk", 1)]);
    expect(screen.getByTestId(TID).nextElementSibling).toBe(screen.getByTestId("mock-insight-strip"));
  });

  it("prints a label as text, never as markup", () => {
    renderWith([A("<img src=x onerror=alert(1)>")]);
    const note = screen.getByTestId(S1);
    expect(note.querySelector("img")).toBeNull();
    expect(note.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});
