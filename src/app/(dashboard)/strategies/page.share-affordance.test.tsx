/**
 * Phase 164 (SHARE-04) — /strategies: the share affordance is no longer
 * status-gated.
 *
 * WHY THIS FILE EXISTS, stated as the defect it pins closed:
 *
 * The row used to render `{s.status === "published" && <ShareableLink …>}`. That
 * is the HIDDEN-AFFORDANCE half of the same dishonesty class as the factsheet's
 * 404-producing Copy Link — an owner with an unpublished strategy had no way at
 * all to show it to anyone, so the product's answer to the single most common
 * thing a manager wants to do with a draft was silence. Both halves had to close
 * together or the class survives (feedback: close the whole class across the
 * surface, not point-fixes).
 *
 * The assertions are therefore about the PREDICATE, not about pixels:
 *   1. every row carries the control, whatever its status;
 *   2. each row is told the TRUTH about its own publication state, because that
 *      is what decides whether the URL is a public id or a revocable capability;
 *   3. both sibling surfaces route through the same component, so a fourth
 *      opinion cannot appear without this file noticing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { installFetchMock, restoreFetchMock } from "@/test/helpers/fetch";

vi.mock("server-only", () => ({}));
// Phase 199 plan 10 (D-02, CD-12): the page now ranks the owner's rows and
// attaches the public trust tier. Both reads go through the shared queries
// module, which these suites' Supabase doubles do not model (a published
// universe, the trust-signal RPC), so the two are answered here: no comparison
// set, no signals. Role is manager in every case below, so the allocator-only
// reads never run.
vi.mock("@/lib/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/queries")>()),
  getOwnRowPercentiles: vi.fn(async () => null),
  readPublicVerificationSignals: vi.fn(async () => new Map()),
}));
// Phase 164.6.6.3.1 D-06: the page captures a failed share read; this file
// asserts the fail-closed rows, so it only needs the capture to be inert.
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
}));

vi.mock("@/components/layout/PageHeader", () => ({
  PageHeader: ({ title }: { title: string }) =>
    React.createElement("h1", null, title),
}));

vi.mock("@/components/strategy/StrategyActions", () => ({
  StrategyActions: () => null,
}));
vi.mock("@/components/strategy/PendingIntros", () => ({
  PendingIntros: () => null,
}));

/**
 * ShareableLink is replaced by a PROBE, not by `() => null`: the question this
 * file asks is "what was each row told", and a null stub cannot answer it.
 * `isPublishedStatus` is re-exported REAL — stubbing the predicate would let the
 * page ask the wrong question while this file stayed green.
 */
const shareProps = vi.hoisted(
  () =>
    [] as Array<{
      strategyId: string;
      published: boolean;
      size?: "sm" | "md";
      // Phase 164.6.6.3.1 D-05/D-06 Wave 0: plan 05 hands each row a live-share flag.
      hasActiveShare?: boolean;
    }>,
);
vi.mock("@/components/strategy/ShareableLink", async () => {
  const actual = await vi.importActual<
    typeof import("@/components/strategy/ShareableLink")
  >("@/components/strategy/ShareableLink");
  return {
    ...actual,
    ShareableLink: (props: {
      strategyId: string;
      published: boolean;
      size?: "sm" | "md";
      hasActiveShare?: boolean;
    }) => {
      shareProps.push({
        strategyId: props.strategyId,
        published: props.published,
        size: props.size,
        hasActiveShare: props.hasActiveShare,
      });
      return React.createElement(
        "span",
        { "data-testid": `share-${props.strategyId}` },
        props.published ? "public" : "private",
      );
    },
  };
});

// Phase 167.2.1 (D-08): the page now asks `probeFactsheetBuildable` about
// every row the analytics embed calls computed, on the service-role client.
// This double answers every strategies read with a computed row holding a
// 30-point series, so a computed row is BUILDABLE and shows no note, exactly as
// before the list probed; no assertion in this file depends on the probe.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const b: Record<string, unknown> = {};
      const self = () => b;
      b.select = self;
      b.eq = self;
      b.or = self;
      b.order = self;
      b.limit = self;
      // Phase 305: the review notes (`.select().eq("user_id").not(...)`), from the same fixtures.
      b.not = async () => ({
        data: (state.strategies ?? [] as Array<{ review_note?: string | null } | null>).filter((r) => r?.review_note),
        error: null,
      });
      b.maybeSingle = async () =>
        table === "strategies"
          ? {
              data: {
                id: "s-probe",
                name: "Synthetic probe row",
                status: "draft",
                asset_class: "crypto",
                returns_denominator_config: null,
                strategy_analytics: {
                  daily_returns: Array.from({ length: 30 }, (_, i) => ({
                    date: new Date(Date.UTC(2024, 0, 2) + i * 86_400_000)
                      .toISOString()
                      .slice(0, 10),
                    value: ((i % 7) - 3) / 1000,
                  })),
                  returns_series: null,
                  computed_at: "2024-03-01T00:00:00Z",
                  data_quality_flags: null,
                  metrics_json_by_basis: null,
                  computation_status: "complete",
                },
              },
              error: null,
            }
          : { data: null, error: null };
      b.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });
      return b;
    },
  }),
}));

const redirectMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    redirectMock(path);
    throw new Error(`__REDIRECT__:${path}`);
  },
  // Phase 199 plan 09: the page now renders StrategiesSection (a client host that
  // calls useRouter for its post-wizard refresh), so the mock must carry one.
  useRouter: () => ({ refresh: () => {} }),
}));

interface MockStrategyRow {
  id: string;
  name: string;
  status: string;
  source: string;
  strategy_types: string[];
  review_note: string | null;
  created_at: string;
  api_key_id: string | null;
  // 2026-10-09 Phase 170.7: the rest of the `Strategy` field set the shared
  // table reads (subtypes, markets, supported_exchanges, aum, start_date,
  // is_example, ...), so the page swap changes the page and not these inputs.
  user_id: string;
  category_id: string | null;
  description: string | null;
  subtypes: string[];
  markets: string[];
  supported_exchanges: string[];
  leverage_range: string | null;
  avg_daily_turnover: number | null;
  aum: number | null;
  max_capacity: number | null;
  start_date: string | null;
  is_example: boolean;
  benchmark: string;
  // Phase 167.2 (KCS-12): the list reads the analytics status to decide the
  // share note. Computed by default, so these cases see no note.
  strategy_analytics: { computation_status: string | null } | null;
}

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  strategies: [] as MockStrategyRow[],
  // Phase 164.6.6.3.1 D-05/D-06 Wave 0: the `strategy_shares` read plan 05 adds to the page.
  shares: [] as { strategy_id: string; revoked_at: string | null }[],
  sharesError: null as { message: string } | null,
}));

// Supabase double cloned from page.wizard-draft-banner.test.tsx (same page,
// same query shapes) — the draft arm resolves null here because this file has
// no interest in the Resume banner.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
    // Phase 167.2 (KCS-06 / KCS-12): the page also reads the owner's key
    // statuses (api_keys, strategy_keys) and, per uncomputed row, the compute-job RPC. Both are allowed
    // DELIBERATELY, answering empty; any other table still throws.
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
      // Phase 199 plan 09 (D-02): the page reads the viewer's role from `profiles`.
      // This suite is the manager's page, so the branch answers manager.
      if (table === "profiles") {
        const p = {
          select: () => p,
          eq: () => p,
          maybeSingle: async () => ({ data: { role: "manager" }, error: null }),
        };
        return p;
      }
      if (
        table !== "strategies" &&
        table !== "contact_requests" &&
        table !== "api_keys" &&
        table !== "strategy_keys" &&
        // Phase 164.6.6.3.1 D-05/D-06 Wave 0: plan 05's page read.
        table !== "strategy_shares"
      ) {
        throw new Error(`Unexpected table: ${table}`);
      }
      // Phase 164.6.6.3.1 D-05/D-06 Wave 0. The `strategy_shares` arm is POISONED
      // on purpose: with an error seeded it answers the seeded rows TOGETHER WITH
      // the error, `{ data: shares, error }`, never `data: null`. A page that used
      // the rows despite the error would then mark a row live, so plan 05's
      // fail-closed test can catch it; with `data: null` it could not.
      const listResult =
        table === "strategies"
          ? { data: state.strategies, error: null }
          : table === "strategy_shares"
            ? { data: state.shares, error: state.sharesError }
            : { data: [], error: null };
      const builder = {
        select: () => builder,
        eq: () => builder,
        or: () => builder,
        in: () => builder,
        neq: () => builder,
        limit: () =>
          // Phase 315: the draft banner reads a list, and it is the one bounded read of strategies.
          table === "strategies"
            ? {
                then: (onF: (v: { data: unknown; error: unknown }) => unknown) =>
                  Promise.resolve({ data: [], error: null }).then(onF),
              }
            : builder,
        order: () => builder,
        maybeSingle: async () => ({ data: null, error: null }),
        then: (
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          onF: (v: { data: unknown; error: unknown }) => any,
        ) => Promise.resolve(listResult).then(onF),
      };
      return builder;
    },
  }),
}));

function row(id: string, status: string): MockStrategyRow {
  return {
    id,
    name: `Strategy ${id}`,
    status,
    source: "legacy",
    strategy_types: ["options"],
    review_note: null,
    created_at: "2026-01-01T00:00:00.000Z",
    api_key_id: null,
    user_id: "u-1",
    category_id: "cat-1",
    description: null,
    subtypes: ["Trend Following"],
    markets: ["Spot"],
    supported_exchanges: ["Binance"],
    leverage_range: null,
    avg_daily_turnover: null,
    aum: 1_000_000,
    max_capacity: 10_000_000,
    start_date: "2024-01-01",
    is_example: false,
    benchmark: "BTC",
    strategy_analytics: { computation_status: "complete" },
  };
}

async function renderPage(): Promise<HTMLElement> {
  const { default: StrategiesPage } = await import("./page");
  // 170.1 D-07: the page reads `searchParams` (a Promise in Next 16), so every
  // render passes the empty query a plain /strategies visit carries.
  const jsx = await (
    StrategiesPage as unknown as (props: {
      searchParams: Promise<Record<string, string | string[] | undefined>>;
    }) => Promise<React.ReactElement>
  )({ searchParams: Promise.resolve({}) });
  const { container } = render(jsx);
  return container;
}

beforeEach(() => {
  // 2026-10-09 Phase 170.7: the shared table mounts client hooks that touch
  // `fetch` and `localStorage`; install the same doubles my-strategies/page.test.tsx does.
  installFetchMock();
  try {
    window.localStorage.clear();
  } catch {
    // jsdom may not implement clear in some configurations; non-fatal.
  }
  redirectMock.mockReset();
  shareProps.length = 0;
  // Phase 167.2.1 (D-08): UUID-shaped, because the page's probe runs under
  // `withPublishedOrOwner(q, user.id)`, which fails closed (and logs) on a
  // non-UUID id. Synthetic.
  state.user = { id: "00000000-0000-4000-8000-0000000000a1" };
  state.strategies = [];
  // Phase 164.6.6.3.1 D-05/D-06 Wave 0.
  state.shares = [];
  state.sharesError = null;
});

afterEach(() => {
  restoreFetchMock();
});

describe("StrategiesPage — the share control is always present (SHARE-04)", () => {
  it("renders the affordance for EVERY status, not just published", async () => {
    state.strategies = [
      row("s-published", "published"),
      row("s-draft", "draft"),
      row("s-pending", "pending_review"),
      row("s-archived", "archived"),
    ];

    const container = await renderPage();

    // The regression this replaces: three of these four rows rendered no share
    // control at all.
    for (const id of ["s-published", "s-draft", "s-pending", "s-archived"]) {
      expect(
        container.querySelector(`[data-testid="share-${id}"]`),
        `row ${id} must carry a share control — hiding it is the affordance half of the dishonesty class`,
      ).not.toBeNull();
    }
    expect(shareProps).toHaveLength(4);
  });

  it("tells each row the TRUTH about its own publication state", async () => {
    state.strategies = [row("s-published", "published"), row("s-draft", "draft")];

    await renderPage();

    const byId = new Map(shareProps.map((p) => [p.strategyId, p.published]));
    // published → the public id URL, unchanged (D-09).
    expect(byId.get("s-published")).toBe(true);
    // unpublished → mint a revocable capability. A `true` here would hand the
    // owner the exact 404-producing link this phase exists to eliminate.
    expect(byId.get("s-draft")).toBe(false);
  });

  it("an UNRECOGNISED status fails CLOSED to the private lane", async () => {
    // `status` is `text` in the database. A value this build has never heard of
    // must not be treated as published: the worst case of guessing "private" is
    // a token link that works; the worst case of guessing "public" is a link
    // that 404s for the recipient with a success badge on screen.
    state.strategies = [row("s-weird", "some_future_status")];

    await renderPage();

    expect(shareProps[0].published).toBe(false);
  });
});

describe("StrategiesPage — hasActiveShare comes from one read (164.6.6.3.1 D-05)", () => {
  it("D-05: hasActiveShare reaches each row from one read", async () => {
    state.strategies = [
      row("s-a", "draft"),
      row("s-b", "draft"),
      row("s-c", "draft"),
      row("s-p", "published"),
    ];
    state.shares = [
      { strategy_id: "s-a", revoked_at: null },
      { strategy_id: "s-b", revoked_at: "2026-10-01T00:00:00.000Z" },
    ];

    await renderPage();

    const byId = new Map(shareProps.map((p) => [p.strategyId, p.hasActiveShare]));
    expect(byId.get("s-a"), "a non-revoked share is live").toBe(true);
    // The derivation is in code (`revoked_at === null`), the factsheet's rule:
    // a revoked row the double hands back must NOT read as live.
    expect(byId.get("s-b"), "a revoked share is not live").toBe(false);
    expect(byId.get("s-c"), "no share row is not live").toBe(false);
    expect(byId.get("s-p"), "a published row is never asked").toBe(false);
  });
});

describe("StrategiesPage — a failed share read fails closed (164.6.6.3.1 D-06)", () => {
  it("D-06: a failed share read leaves every row on Get private link, even when rows came back with the error", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      state.strategies = [row("s-a", "draft"), row("s-b", "draft")];
      // POISONED on purpose (Wave 0 double): the rows come back TOGETHER with
      // the error. A page that used them despite the error would mark s-a live.
      state.shares = [{ strategy_id: "s-a", revoked_at: null }];
      state.sharesError = { message: "synthetic share read failure" };

      await renderPage();

      expect(shareProps).toHaveLength(2);
      for (const p of shareProps) {
        expect(
          p.hasActiveShare,
          `row ${p.strategyId} must not claim a live link nobody confirmed`,
        ).toBe(false);
      }
      expect(consoleError).toHaveBeenCalledWith(
        "[strategies/page] active-share read failed",
        "synthetic share read failure",
      );
    } finally {
      consoleError.mockRestore();
    }
  });
});

// 2026-10-09 Phase 170.7: the card list is gone; this case's CR-01 and WR-02 reasons (a name painting over the controls, an overlong hyphenated name) are now asserted as table geometry in the e2e/layout-narrow.spec.ts describes "/strategies — MYSTRATTABLE phones" and "/strategies — MYSTRATTABLE wide"

describe("StrategiesPage — private-link control is a small secondary peer (170-05)", () => {
  it("passes size=sm through to ShareableLink", async () => {
    // WHY: at V390 the md private-link button overlapped the strategy name.
    // /strategies asks for the sm peer; the discovery page must not, so this
    // is the only call site that may pass the prop.
    state.strategies = [row("s-sm", "draft")];

    await renderPage();

    expect(shareProps).toHaveLength(1);
    expect(shareProps[0].size).toBe("sm");
  });
});

describe("one predicate, two sites — the drift pin (196 D-03 retired the discovery detail site)", () => {
  const ROOT = join(__dirname, "..", "..", "..", "..");
  const readSrc = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

  const SITES = [
    "src/app/(dashboard)/strategies/page.tsx",
  ];

  it.each(SITES)(
    "%s renders ShareableLink from the canonical module, not a bespoke copy control",
    (rel) => {
      const src = readSrc(rel);
      expect(
        src.includes(`from "@/components/strategy/ShareableLink"`),
        `${rel} must import the shared component — a local copy control is how the three surfaces drifted apart in the first place`,
      ).toBe(true);
      expect(src).toContain("<ShareableLink");
    },
  );

  it("the factsheet's own Copy Link imports the SAME predicate", () => {
    // The third site. It cannot reuse `ShareableLink` itself (it is a
    // ControlBar pill, not a Button, and its published arm must stay
    // byte-identical per D-09), so what it shares is the DECISION —
    // `shareAffordanceMode` — and the mint call. If that import disappears,
    // the factsheet has grown a fourth opinion about what a share link is.
    const src = readSrc("src/app/factsheet/[id]/v2/FactsheetView.tsx");
    expect(src).toContain(`from "@/components/strategy/ShareableLink"`);
    expect(src).toContain("shareAffordanceMode");
    expect(src).toContain("mintShareUrl");
  });

  it("the predicate itself is declared EXACTLY once in production sources", () => {
    // Anti-vacuity for the three assertions above: they check that consumers
    // NAME the identifier. If a second file could DECLARE it, every one of them
    // could pass while two incompatible predicates shipped.
    // ⛔ THE CANONICAL FILE MOVED, and the move is load-bearing. The predicate
    // was declared in ShareableLink.tsx, which carries `"use client"`. The
    // strategies page is a SERVER component and calls `isPublishedStatus`, so
    // every GET /strategies threw "Attempted to call isPublishedStatus() from
    // the server" — measured in the dev server 2026-08-28, found by browser UAT,
    // invisible to this suite because jsdom does not enforce the RSC boundary.
    // The declarations now live in a module with no directive; ShareableLink
    // re-exports them, so all three consumers still name one identifier.
    const canonical = readSrc("src/lib/share-affordance.ts");
    expect(canonical).toContain("export function shareAffordanceMode(");
    // ⛔ A DIRECTIVE, NOT A SUBSTRING. `expect(canonical).not.toContain('"use
    // client"')` was written first and failed immediately — the file's own
    // docblock EXPLAINS why it carries no directive, and the explanation
    // contains the string. A prose mention is not a directive; only a bare
    // statement is. Same shape as every other text-oracle defect this phase
    // turned up, arriving here as a false POSITIVE instead of a false negative.
    expect(
      canonical.split("\n").some((l) => l.trim().replace(/;$/, "") === '"use client"'),
      "src/lib/share-affordance.ts must carry no \"use client\" directive — a server component calls it",
    ).toBe(false);
    // The re-export site must NOT re-declare — it forwards only.
    expect(
      readSrc("src/components/strategy/ShareableLink.tsx"),
      "ShareableLink must re-export the predicate, never re-declare it",
    ).not.toContain("function shareAffordanceMode(");
    for (const rel of [
      ...SITES,
      "src/app/factsheet/[id]/v2/FactsheetView.tsx",
    ]) {
      expect(
        readSrc(rel),
        `${rel} must CONSUME the predicate, never re-declare it`,
      ).not.toContain("function shareAffordanceMode(");
    }
  });
});
