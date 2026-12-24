/** @vitest-environment jsdom */
/**
 * Phase 169.3 / SC8: /recommendations makes ONE statement about the mandate.
 *
 * WHY THIS MATTERS. Before this fix the page derived `mandateSet`, rendered
 * "Set your mandate to see recommendations" when it was false, and STILL
 * rendered the candidate list plus a hard-coded header saying the strategies
 * "fit your mandate". The match engine scores an allocator with no mandate on
 * its default preferences, so a batch exists for them and the page asserted a
 * mandate fit it had no mandate to fit. An allocator reading the page could not
 * tell which of the two contradicting statements was true.
 *
 * CHOSEN TREATMENT: WITHHOLD. With no mandate, the candidate list is not
 * rendered at all; only the set-mandate call to action is. That keeps the call
 * to action's own heading ("... to see recommendations") true, and it keeps the
 * card copy (engine reasons such as "Matches the X mandate", and the card's
 * fallback reason) from making a mandate claim on a no-mandate page.
 *
 * The first block pins that the page is self-consistent around its mandate
 * predicate. The MP block (plan 169.3-04, D-03) pins WHICH predicate: the page
 * answers "is a mandate set" with `deriveMandateIsSet`, the rule /allocations
 * uses, which reads `max_weight` and `preferred_strategy_types`, fields the
 * match engine consumes. It used to read `mandate_archetype`, a free-text field
 * the engine never reads, so one allocator could be told "set your mandate"
 * here while /allocations treated the mandate as set, and the reverse.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import React from "react";

vi.mock("server-only", () => ({}));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
}));
vi.mock("next/cache", () => ({ unstable_noStore: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("redirect() called");
  },
}));
vi.mock("@/lib/auth/requireRolePage", () => ({
  requireRolePage: async () => {},
}));
vi.mock("@/components/ui/Disclaimer", () => ({
  Disclaimer: () => React.createElement("div", { "data-testid": "disclaimer" }),
}));
vi.mock("@/components/legal/AccreditedInvestorGate", () => ({
  AccreditedInvestorGate: () =>
    React.createElement("div", { "data-testid": "gate" }),
}));

const seeded = vi.hoisted(() => ({
  prefs: null as unknown,
  prefsError: null as unknown,
  prefsSelect: [] as string[],
  recsError: null as unknown,
  batchMetaError: null as unknown,
  recs: [] as unknown[],
  batchMeta: [] as unknown[],
  statusRows: [] as unknown[],
  statusError: null as unknown,
  analyticsSelect: [] as string[],
  analyticsIn: [] as Array<{ column: string; ids: unknown }>,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: "00000000-0000-4000-8000-0000000000aa" } },
        error: null,
      }),
    },
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      chain.select = (cols: string) => {
        if (table === "strategy_analytics") seeded.analyticsSelect.push(cols);
        if (table === "allocator_preferences") seeded.prefsSelect.push(cols);
        return chain;
      };
      chain.eq = () => chain;
      chain.in = (column: string, ids: unknown) => {
        if (table === "strategy_analytics") seeded.analyticsIn.push({ column, ids });
        return chain;
      };
      chain.maybeSingle = () =>
        Promise.resolve(
          table === "investor_attestations"
            ? { data: { attested_at: "2026-01-01T00:00:00Z" }, error: null }
            : seeded.prefsError
              ? // PostgREST on a failed read: no row, an error.
                { data: null, error: seeded.prefsError }
              : { data: projectPrefs(seeded.prefs), error: null },
        );
      // Like PostgREST, a column comes back only if the select projected it:
      // a row's `series_end` is dropped unless the alias was selected, so a
      // regression that stops projecting it fails AGE1, not only AGE4. The
      // same rule applies to `trades_fetched_at` (167.1.2.2.2 / SC-4), so a
      // regression that stops selecting it fails AGE2, not only AGE4.
      chain.then = (onFulfilled: (v: { data: unknown; error: unknown }) => unknown) => {
        const lastSelect = seeded.analyticsSelect.at(-1) ?? "";
        const seriesProjected = lastSelect.includes("series_end:");
        const tradesProjected = lastSelect.includes("trades_fetched_at");
        const rows = (seeded.statusRows as Array<Record<string, unknown>>).map((r) => {
          const { series_end: _s, trades_fetched_at: _t, ...rest } = r;
          return {
            ...rest,
            ...(seriesProjected && "series_end" in r ? { series_end: r.series_end } : {}),
            ...(tradesProjected && "trades_fetched_at" in r
              ? { trades_fetched_at: r.trades_fetched_at }
              : {}),
          };
        });
        return Promise.resolve(
          table === "strategy_analytics"
            ? { data: rows, error: seeded.statusError }
            // 194.1 plan 07 (B5): the page's bounded, published-only `strategies` read
            // answers `id, asset_class` for the recommended ids.
            : table === "strategies"
              ? {
                  data: (seeded.recs as Array<{ strategy_id: string }>).map((r) => ({
                      id: r.strategy_id,
                      asset_class: "crypto",
                    })),
                  error: null,
                }
              : { data: [], error: null },
        ).then(onFulfilled);
      };
      return chain;
    },
    rpc: async (name: string) =>
      name === "get_allocator_recommendations"
        ? seeded.recsError
          ? { data: null, error: seeded.recsError }
          : { data: seeded.recs, error: null }
        : seeded.batchMetaError
          ? { data: null, error: seeded.batchMetaError }
          : { data: seeded.batchMeta, error: null },
  }),
}));

/**
 * Like PostgREST, the preferences row carries only the columns the page
 * selected. Without this, a page that called the right predicate but never
 * projected `max_weight` / `preferred_strategy_types` would still pass here
 * and read `undefined` for both in production.
 */
function projectPrefs(row: unknown): unknown {
  if (row === null || typeof row !== "object") return row;
  const cols = (seeded.prefsSelect.at(-1) ?? "").split(",").map((c) => c.trim());
  return Object.fromEntries(
    Object.entries(row as Record<string, unknown>).filter(([k]) => cols.includes(k)),
  );
}

import RecommendationsPage from "./page";
import { deriveMandateIsSet } from "@/lib/queries";

// --- Fixtures (synthetic ids and names only) ------------------------------

const IDS = [
  "51a10002-0000-4000-8000-000000000001",
  "51a10002-0000-4000-8000-000000000002",
  "51a10002-0000-4000-8000-000000000003",
] as const;
const NAMES = ["Alpha Test", "Beta Test", "Gamma Test"] as const;

// A mandate the engine can act on (D-03): max_weight set. No archetype, so the
// fixture cannot pass on the old free-text predicate.
const MANDATE = {
  mandate_archetype: null,
  max_weight: 0.2,
  preferred_strategy_types: [],
  target_ticket_size_usd: 1,
};
const BATCH = {
  batch_id: "51a10002-0000-4000-8000-0000000000b0",
  computed_at: "2026-09-25T00:00:00.000Z",
  candidate_count: 3,
};

function rec(i: 0 | 1 | 2) {
  return {
    id: `cand-${IDS[i]}`,
    strategy_id: IDS[i],
    rank: i + 1,
    score: 0.9,
    reasons: ["Matches the trend mandate"],
    strategy_name: NAMES[i],
    strategy_description: null,
    discovery_category_slug: "crypto-sma",
    cagr: 0.1,
    sharpe: 1.1,
    max_drawdown: -0.2,
    analytics_computed_at: hoursAgo(1),
  };
}

/** Relative to the real clock: SyncBadge reads Date.now() with no injection. */
function hoursAgo(h: number): string {
  return new Date(Date.now() - h * 3_600_000).toISOString();
}
function dateDaysAgo(d: number): string {
  return new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
}

function cardFor(name: string): HTMLElement {
  const li = screen.getByText(name).closest("li");
  expect(li, `no card rendered for ${name}`).not.toBeNull();
  return li as HTMLElement;
}

async function renderPage() {
  const ui = await RecommendationsPage();
  return render(ui as React.ReactElement);
}

const CTA = "Set your mandate to see recommendations";
// 311 D-06: the list can hold weak matches, so the header claims "closest", never "fit".
const MANDATE_FIT_HEADER = "The closest matches to your mandate, up to 3. Updated daily.";
// 170.6.2 D-01: the header with NO mandate set. Typed by hand, never read from the page.
const UNSET_HEADER = "Strategies from the daily match engine. Set your mandate to see yours.";
// The unknown-mandate header is a strict PREFIX of UNSET_HEADER, so only an exact match tells them apart.
const UNKNOWN_HEADER = "Strategies from the daily match engine.";

beforeEach(() => {
  seeded.prefs = MANDATE;
  seeded.recs = [rec(0), rec(1), rec(2)];
  seeded.batchMeta = [BATCH];
  seeded.statusRows = IDS.map((id) => ({
    strategy_id: id,
    computation_status: "complete",
    computed_at: hoursAgo(1),
    series_end: dateDaysAgo(1),
    trades_fetched_at: hoursAgo(1),
  }));
  seeded.statusError = null;
  seeded.analyticsSelect = [];
  seeded.analyticsIn = [];
  seeded.prefsSelect = [];
  seeded.prefsError = null;
  seeded.recsError = null;
  seeded.batchMetaError = null;
});

describe("SC8 · /recommendations — one mandate branch drives the header and the list", () => {
  it("MG1: no mandate + a 3-candidate batch — never says 'fit your mandate' and withholds the list", async () => {
    seeded.prefs = null;
    const { container } = await renderPage();
    const text = container.textContent ?? "";

    expect(
      text,
      "the page claimed a mandate fit for an allocator with no mandate",
    ).not.toMatch(/fit your mandate|matches to your mandate/i);
    expect(screen.getByText(CTA)).toBeTruthy();
    // Withheld, not relabelled: no candidate card renders beside the CTA.
    for (const name of NAMES) {
      expect(screen.queryByText(name), `${name} rendered on a no-mandate page`).toBeNull();
    }
    expect(container.querySelector("ol")).toBeNull();
    // The card copy's mandate claims cannot leak through a withheld list.
    expect(text).not.toMatch(/Matches the .* mandate/i);
  });

  it("MG2: mandate set + a 3-candidate batch — the header states the mandate fit and no CTA renders", async () => {
    await renderPage();

    expect(screen.getByText(MANDATE_FIT_HEADER)).toBeTruthy();
    expect(screen.queryByText(CTA)).toBeNull();
    for (const name of NAMES) {
      expect(screen.getByText(name)).toBeTruthy();
    }
  });

  it("MG3: mandate set + no batch — the first-batch state only", async () => {
    seeded.batchMeta = [];
    seeded.recs = [];
    const { container } = await renderPage();

    expect(screen.getByText("Your first batch is computing")).toBeTruthy();
    expect(container.textContent ?? "").toMatch(/Your mandate is set/);
    expect(screen.queryByText(CTA)).toBeNull();
    expect(screen.queryByText("No candidates match today")).toBeNull();
    expect(container.querySelector("ol")).toBeNull();
  });

  it("MG4: no mandate + no candidates — the CTA only, no empty-list copy that implies a mandate", async () => {
    seeded.prefs = null;
    seeded.batchMeta = [];
    seeded.recs = [];
    const { container } = await renderPage();

    expect(screen.getByText(CTA)).toBeTruthy();
    expect(screen.queryByText("Your first batch is computing")).toBeNull();
    expect(screen.queryByText("No candidates match today")).toBeNull();
    expect(container.textContent ?? "").not.toMatch(/fit your mandate|matches to your mandate/i);
  });

  it("D-01: no mandate: the header reads the daily-match-engine sentence and never 'matched to your mandate'", async () => {
    seeded.prefs = null;
    const { container } = await renderPage();

    expect(screen.getByText(UNSET_HEADER)).toBeTruthy();
    expect(
      container.textContent ?? "",
      "the unset header claimed the list is matched to a mandate that is not set",
    ).not.toMatch(/matched to your mandate/i);
  });
});

describe("SC8 / D-03 · /recommendations decides 'mandate set' with the /allocations rule", () => {
  // Archetype and NOTHING else. The ticket size is null because the engine
  // reads it (D-73): a saved ticket size would make this a scored mandate.
  const ARCHETYPE_ONLY = {
    mandate_archetype: "systematic trend, low turnover",
    max_weight: null,
    preferred_strategy_types: [],
    target_ticket_size_usd: null,
  };
  const MAX_WEIGHT_ONLY = {
    mandate_archetype: null,
    max_weight: 0.2,
    preferred_strategy_types: [],
    target_ticket_size_usd: 1,
  };
  const TYPES_ONLY = {
    mandate_archetype: null,
    max_weight: null,
    preferred_strategy_types: ["trend"],
    target_ticket_size_usd: 1,
  };

  // A real mandate outside D-03's two fields: MandateForm autosaves each field
  // on its own, so an allocator can hold exactly this row.
  const DRAWDOWN_ONLY = {
    mandate_archetype: null,
    max_weight: null,
    preferred_strategy_types: [],
    target_ticket_size_usd: null,
    max_drawdown_tolerance: 0.15,
  };

  async function expectNotSet() {
    const { container } = await renderPage();
    expect(screen.getByText(CTA)).toBeTruthy();
    expect(container.textContent ?? "").not.toMatch(/fit your mandate|matches to your mandate/i);
    expect(container.querySelector("ol")).toBeNull();
  }
  async function expectSet() {
    await renderPage();
    expect(screen.getByText(MANDATE_FIT_HEADER)).toBeTruthy();
    expect(screen.queryByText(CTA)).toBeNull();
    for (const name of NAMES) expect(screen.getByText(name)).toBeTruthy();
  }

  it("MP1: only a free-text archetype (the engine never reads it) is NOT a mandate: the CTA renders", async () => {
    seeded.prefs = ARCHETYPE_ONLY;
    await expectNotSet();
  });

  it("MP2: max_weight set with no archetype IS a mandate: the fit header and the list render", async () => {
    seeded.prefs = MAX_WEIGHT_ONLY;
    await expectSet();
  });

  it("MP3: a non-empty preferred-types list with no archetype IS a mandate", async () => {
    seeded.prefs = TYPES_ONLY;
    await expectSet();
  });

  it("MP4: no preferences row is NOT a mandate", async () => {
    seeded.prefs = null;
    await expectNotSet();
  });

  it("MP5: for every case the page's mandate WORDING agrees with deriveMandateIsSet, the rule /allocations reads", async () => {
    // D-73 split the two questions: the header wording is D-03's rule, the
    // withhold is a wider one. So this compares the header, not the CTA.
    for (const row of [null, ARCHETYPE_ONLY, MAX_WEIGHT_ONLY, TYPES_ONLY, DRAWDOWN_ONLY]) {
      seeded.prefs = row;
      seeded.prefsSelect = [];
      const { unmount } = await renderPage();
      const pageSaysSet = screen.queryByText(MANDATE_FIT_HEADER) !== null;
      expect(pageSaysSet, `page and /allocations disagree for ${JSON.stringify(row)}`).toBe(
        deriveMandateIsSet(row as Parameters<typeof deriveMandateIsSet>[0]),
      );
      unmount();
    }
  });
});

describe("D-73 · the list is withheld only when NO engine-read preference is saved", () => {
  // WHY (founder ruling 2026-09-30, WR-01): the engine scored this allocator's
  // batch against their saved drawdown tolerance. Withholding it behind "set
  // your mandate" hid a list built from the mandate they did set. The header
  // still says no mandate is set (D-01 wording).
  it("EP1: only a drawdown tolerance — the list renders under the D-01 unset header, no CTA", async () => {
    seeded.prefs = {
      mandate_archetype: null,
      max_weight: null,
      preferred_strategy_types: [],
      target_ticket_size_usd: null,
      max_drawdown_tolerance: 0.15,
    };
    const { container } = await renderPage();

    for (const name of NAMES) {
      expect(screen.getByText(name), `${name} withheld from a scored mandate`).toBeTruthy();
    }
    expect(screen.queryByText(CTA)).toBeNull();
    expect(container.textContent ?? "").toContain(UNSET_HEADER);
    expect(screen.queryByText(MANDATE_FIT_HEADER)).toBeNull();
  });

  it("EP3: only a drawdown tolerance + no batch — the first-batch card makes no 'mandate is set' claim under the D-01 unset header", async () => {
    // Review round 2 WR-01 / R2-SFH-01: D-73 opened the no-batch card to an
    // UNSET mandate. Its hard-coded "Your mandate is set" then contradicted
    // the header directly above it.
    seeded.prefs = {
      mandate_archetype: null,
      max_weight: null,
      preferred_strategy_types: [],
      target_ticket_size_usd: null,
      max_drawdown_tolerance: 0.15,
    };
    seeded.batchMeta = [];
    seeded.recs = [];
    const { container } = await renderPage();
    const text = container.textContent ?? "";

    expect(screen.getByText("Your first batch is computing")).toBeTruthy();
    expect(text).toContain(UNSET_HEADER);
    expect(text, "the card said the mandate is set under a header saying it is not").not.toMatch(
      /Your mandate is set/,
    );
  });

  it("EP2: only empty lists (no exclusions, no styles) is no engine preference — the list is withheld", async () => {
    seeded.prefs = {
      mandate_archetype: null,
      max_weight: null,
      preferred_strategy_types: [],
      excluded_exchanges: [],
      style_exclusions: [],
      target_ticket_size_usd: null,
    };
    const { container } = await renderPage();
    expect(screen.getByText(CTA)).toBeTruthy();
    expect(container.querySelector("ol")).toBeNull();
  });
});

describe("CR-01 · a failed preferences read is UNKNOWN, never 'no mandate'", () => {
  // WHY: `data` is null both when no row exists and when the read fails. On
  // HEAD before this fix the page ignored `error`, so a transient PostgREST /
  // RLS / grant fault told an allocator WITH a mandate that none was set,
  // withheld their scored list and logged nothing.
  it("ER1: prefs read fails + a 3-candidate batch — the list renders, no CTA, no 'no mandate' claim, and the fault is logged", async () => {
    seeded.prefsError = { code: "42501", message: "permission denied" };
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { container } = await renderPage();
      const text = container.textContent ?? "";

      expect(screen.queryByText(CTA), "a failed read rendered the set-mandate CTA").toBeNull();
      expect(text).not.toContain(UNSET_HEADER);
      // The unknown header is a strict prefix of UNSET_HEADER: the exact-match
      // positive is what proves THIS header rendered, not the unset one.
      expect(screen.getByText(UNKNOWN_HEADER)).toBeTruthy();
      // Unknown is not "set" either: the page makes no mandate-fit claim.
      expect(screen.queryByText(MANDATE_FIT_HEADER)).toBeNull();
      expect(screen.getByText("We couldn't load your mandate")).toBeTruthy();
      for (const name of NAMES) {
        expect(screen.getByText(name), `${name} withheld on a failed read`).toBeTruthy();
      }
      expect(
        errSpy.mock.calls.some((c) => String(c[0]).includes("allocator_preferences read failed")),
        "the failed read left no breadcrumb",
      ).toBe(true);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("ER3: prefs read fails + no batch — the first-batch card makes no 'mandate is set' claim under the unknown notice", async () => {
    // Review round 2 WR-01 / R2-SFH-01: the notice says the mandate could not
    // be read, so the card beneath it must not assert that it is set.
    seeded.prefsError = { code: "42501", message: "permission denied" };
    seeded.batchMeta = [];
    seeded.recs = [];
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { container } = await renderPage();
      const text = container.textContent ?? "";

      expect(screen.getByText("We couldn't load your mandate")).toBeTruthy();
      expect(screen.getByText("Your first batch is computing")).toBeTruthy();
      expect(text, "the card asserted a mandate the page could not read").not.toMatch(
        /Your mandate is set/,
      );
    } finally {
      errSpy.mockRestore();
    }
  });

  it("ER2: a missing row (no error) is still 'unset', not unknown", async () => {
    seeded.prefs = null;
    await renderPage();
    expect(screen.getByText(CTA)).toBeTruthy();
    expect(screen.queryByText("We couldn't load your mandate")).toBeNull();
  });
});

describe("SFH-02 · a failed recommendations RPC renders a load error, never an affirmative empty state", () => {
  // WHY: each empty state tells the allocator something they may act on.
  // "None matched, try relaxing your filters" sends them to loosen a mandate
  // that did match; "your first batch is computing" is false for anyone who
  // has had batches. Neither may be said when the read itself failed.
  const LOAD_ERROR = "Recommendations could not be loaded";

  async function renderQuiet() {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      return await renderPage();
    } finally {
      errSpy.mockRestore();
    }
  }

  it("RE1: recs RPC fails, batch meta succeeds — the load error, not 'No candidates match today'", async () => {
    seeded.recsError = { code: "57014", message: "statement timeout" };
    await renderQuiet();
    expect(screen.queryByText("No candidates match today")).toBeNull();
    expect(screen.getByText(LOAD_ERROR)).toBeTruthy();
  });

  it("RE2: both RPCs fail — the load error, not 'Your first batch is computing'", async () => {
    seeded.recsError = { code: "57014", message: "statement timeout" };
    seeded.batchMetaError = { code: "57014", message: "statement timeout" };
    await renderQuiet();
    expect(screen.queryByText("Your first batch is computing")).toBeNull();
    expect(screen.getByText(LOAD_ERROR)).toBeTruthy();
  });

  it("RE3: batch meta fails but the recs RPC returned rows — the list still renders", async () => {
    seeded.batchMetaError = { code: "57014", message: "statement timeout" };
    await renderQuiet();
    for (const name of NAMES) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.queryByText(LOAD_ERROR)).toBeNull();
  });
});

describe("SC8 · /recommendations — every recommended record states where its track record ends", () => {
  it("AGE1: a series that ended 200 days ago renders the track-record-ended state, not a fresh sync", async () => {
    seeded.statusRows = [
      {
        strategy_id: IDS[0],
        computation_status: "complete",
        computed_at: hoursAgo(1),
        series_end: dateDaysAgo(200),
        trades_fetched_at: hoursAgo(1),
      },
    ];
    await renderPage();
    const card = within(cardFor(NAMES[0]));

    expect(
      card.queryByText(/^Track record ends 200d ago$/),
      "a record that ended 200 days ago read as current",
    ).not.toBeNull();
    // A current fetch is on the row, yet the dead track record outranks it.
    expect(card.queryByText(/^Trades fetched /)).toBeNull();
  });

  it("AGE1b: a series that ended 200 days ago is current when the finished run states a day measured yesterday (Phase 302)", async () => {
    const row = {
      strategy_id: IDS[0],
      computation_status: "complete",
      computed_at: hoursAgo(1),
      series_end: dateDaysAgo(200),
      trades_fetched_at: hoursAgo(1),
    };
    seeded.statusRows = [
      { ...row, data_quality_flags: { cumulative_method: "geometric", tiny_base_days: [dateDaysAgo(2), dateDaysAgo(1)] } },
    ];
    await renderPage();
    const card = within(cardFor(NAMES[0]));
    expect(card.queryByText(/(Track record|Data) ends/)).toBeNull();
    expect(card.queryByText(/^Trades fetched 1h ago$/)).not.toBeNull();
    cleanup();

    // Once the stated days stop, the badge dates the last covered day and does not call it the record's end.
    seeded.statusRows = [
      { ...row, data_quality_flags: { cumulative_method: "geometric", tiny_base_days: [dateDaysAgo(9)] } },
    ];
    await renderPage();
    expect(within(cardFor(NAMES[0])).queryByText(/^Data ends 9d ago$/)).not.toBeNull();
  });

  it("AGE2: a series that ended yesterday renders the fresh trade-fetch state (the cron's record, not the compute time)", async () => {
    await renderPage();
    const card = within(cardFor(NAMES[1]));

    expect(card.queryByText(/^Trades fetched 1h ago$/)).not.toBeNull();
    expect(card.queryByText(/Track record ends/)).toBeNull();
    expect(card.queryByText(/Synced/)).toBeNull();
  });

  it("AGE2b: a fetch older than two days reads stale beside a FRESH computed_at (D-06/D-07)", async () => {
    seeded.statusRows = IDS.map((id) => ({
      strategy_id: id,
      computation_status: "complete",
      computed_at: hoursAgo(1),
      series_end: dateDaysAgo(1),
      trades_fetched_at: hoursAgo(5 * 24),
    }));
    await renderPage();
    const card = within(cardFor(NAMES[1]));

    // `rec()` carries `analytics_computed_at: 1h ago` too: the compute time is
    // fresh, the fetch is five days old, and the badge must say the latter.
    expect(card.queryByText(/^Trades fetched 5d ago/)).not.toBeNull();
    expect(card.queryByText("stale")).not.toBeNull();
  });

  it("AGE2c: a row whose analytics run did not complete still states its trade fetch — the cron's record is independent of the run", async () => {
    seeded.statusRows = [
      {
        strategy_id: IDS[1],
        computation_status: "failed",
        computed_at: hoursAgo(1),
        series_end: dateDaysAgo(1),
        trades_fetched_at: hoursAgo(3),
      },
    ];
    await renderPage();
    const card = within(cardFor(NAMES[1]));

    // The figures stay withheld (em-dashes), but the fetch claim is the one
    // fact that does not come from the failed run.
    expect(card.queryByText(/^Trades fetched 3h ago$/)).not.toBeNull();
  });

  it("AGE3: a failed status read renders no age claim at all (fail-closed)", async () => {
    seeded.statusError = { message: "boom" };
    seeded.statusRows = [];
    await renderPage();

    for (const name of NAMES) {
      const card = within(cardFor(name));
      expect(card.queryByText(/^Trades fetched /)).toBeNull();
      expect(card.queryByText(/Track record ends/)).toBeNull();
    }
  });

  it("AGE4: the status read stays bounded to the RPC's own ids and projects one date, never the series", async () => {
    await renderPage();

    expect(seeded.analyticsIn).toEqual([{ column: "strategy_id", ids: [...IDS] }]);
    expect(seeded.analyticsSelect).toHaveLength(1);
    const cols = seeded.analyticsSelect[0];
    expect(cols).toContain("series_end:returns_series->-1->>date");
    // 167.1.2.2.2 / SC-4 — the cron's trade-fetch record rides the same read.
    expect(cols).toContain("trades_fetched_at");
    // The whole returns_series blob is never projected; only the arrow alias.
    // 194.1 plan 07 (B5): the record scalar aliases add `->0->>date`, the same shape.
    expect(cols.replace(/returns_series->-?\d+->>date/g, "")).not.toContain("returns_series");
  });
});

describe("164.6.6.3.1 / D-07 · /recommendations footer and batch chip", () => {
  it("D-07: /recommendations renders no page-level disclaimer (DashboardChrome owns the one footer)", async () => {
    await renderPage();
    expect(screen.queryAllByTestId("disclaimer")).toHaveLength(0);
  });

  it("D-07: the batch chip carries the batch date", async () => {
    await renderPage();
    // The label span is "Batch:"; its parent is the pill. The freshness word
    // is not asserted: the fixture is stale against a real clock.
    const pill = screen.getByText("Batch:").parentElement as HTMLElement;
    const text = pill.textContent ?? "";
    expect(text).toContain("Sep\u00a025");
    expect(text).toContain("\u00b7");
  });
});

describe("Phase 201 plan 17 (D-06, T-201-23) · /recommendations names the criteria a mandate, and every link keeps /preferences", () => {
  // WHY: the allocator's investment criteria were "preferences" here and "mandate" on
  // /allocations and in the Profile tab. One concept, one name: the CTA, its body and the
  // relax sentence say mandate. The RENAME must not move the route (`/preferences` is an
  // identifier), or the allocator who follows the call to action lands nowhere.
  it("PW1: no mandate renders 'Set your mandate →' linking to /preferences and the plain body sentence", async () => {
    seeded.prefs = null;
    const { container } = await renderPage();

    const cta = screen.getByText("Set your mandate →");
    expect(cta.closest("a")?.getAttribute("href"), "the CTA moved off /preferences").toBe(
      "/preferences",
    );
    const text = container.textContent ?? "";
    expect(text).toContain(
      "Tell us your strategy type, ticket size, and exchanges. The match engine uses this to compute personalized recommendations every day at 01:00 UTC.",
    );
    expect(text, "the retired 'preferences' word survived on the CTA card").not.toMatch(
      /Set preferences|exchange preferences/,
    );
  });

  it("PW2: a batch with no matches says 'relaxing your mandate', with 'your mandate' as the /preferences link", async () => {
    seeded.recs = [];
    const { container } = await renderPage();

    const link = screen.getByRole("link", { name: "your mandate" });
    expect(link.getAttribute("href"), "the relax link moved off /preferences").toBe(
      "/preferences",
    );
    const text = container.textContent ?? "";
    expect(text).toContain(
      "Try relaxing your mandate — the match engine will pick up the change on the next daily run.",
    );
    expect(text, "the relax sentence still points at 'preferences'").not.toMatch(
      /relaxing your filters|in\s*preferences/,
    );
  });

  it("PW3: the page's mandate wording is a registered term (data-term=mandate) and its metric labels render through Term", async () => {
    seeded.recs = [];
    seeded.batchMeta = [];
    const noBatch = await renderPage();
    expect(
      noBatch.container.querySelector('[data-term="mandate"]'),
      "the mandate wording is plain text, with no definition",
    ).not.toBeNull();
    noBatch.unmount();

    seeded.recs = [rec(0), rec(1), rec(2)];
    seeded.batchMeta = [BATCH];
    const list = await renderPage();
    for (const k of ["cagr", "sharpe", "max_drawdown"]) {
      expect(
        list.container.querySelector(`[data-term="${k}"]`),
        `the ${k} metric label is not a Term`,
      ).not.toBeNull();
    }
  });
});
