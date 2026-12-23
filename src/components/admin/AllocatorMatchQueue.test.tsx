import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup, within, act } from "@testing-library/react";
import { AllocatorMatchQueue } from "./AllocatorMatchQueue";

/**
 * `AllocatorMatchQueue` backs the admin-only `/admin/match/[allocator_id]`
 * page and reads `/api/admin/match/<allocatorId>`. The cases below mount it
 * as that one admin surface.
 */


/**
 * [140.4-05 / SEAMRIM-10] A failure sentence now appears TWICE in the error
 * render: once in the visible card, and once in the sr-only `<LiveRegion>` that
 * announces it. (This surface renders the SAME error card for a failed initial
 * load and for a failed recompute — `if (error || !data)` returns early for
 * both — so every recompute-failure case below sees the announcement too.)
 *
 * Strictly STRONGER than the `getByText(…)` it replaces: the exact count pins
 * the visible copy AND the announcement together, so it fails if either is
 * dropped. Deleting the announcement is exactly Falsifiability row M96.
 */
function visibleAndAnnounced(text: string): HTMLElement[] {
  const nodes = screen.getAllByText(text);
  expect(
    nodes,
    `"${text}" must appear exactly twice \u2014 the visible card + the sr-only LiveRegion`,
  ).toHaveLength(2);
  return nodes;
}

const ALLOCATOR_ID = "11111111-1111-4111-8111-111111111111";

// jsdom doesn't implement matchMedia. The component uses `useMediaQuery`
// to detect lg+ (>=1024px) viewports; we want lg+ so the keyboard
// shortcuts are active (otherwise they short-circuit on `!isLg` and the
// test would pass for the wrong reason).
beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: true, // pretend we're on lg+
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Minimal QueueData payload that satisfies the render path. */
function buildPayload() {
  return {
    profile: {
      id: "demo-allocator",
      display_name: "Demo Allocator",
      company: "Demo Capital",
      email: "demo@example.com",
      role: "allocator",
      allocator_status: "active",
      preferences_updated_at: null,
    },
    preferences: null,
    batch: {
      id: "batch-1",
      computed_at: new Date().toISOString(),
      mode: "personalized" as const,
      filter_relaxed: false,
      candidate_count: 1,
      excluded_count: 0,
      engine_version: "v1",
      weights_version: "v1",
      effective_preferences: {},
      effective_thresholds: {},
      source_strategy_count: 1,
      latency_ms: 50,
    },
    candidates: [
      {
        id: "cand-1",
        strategy_id: "strat-1",
        score: 0.81,
        score_breakdown: {},
        reasons: ["high sharpe"],
        rank: 1,
        exclusion_reason: null,
        exclusion_provenance: null,
        strategies: {
          id: "strat-1",
          name: "Alpha One",
          codename: "alpha",
          disclosure_tier: "named" as const,
          strategy_types: ["systematic"],
          supported_exchanges: ["binance"],
          aum: 1_000_000,
          max_capacity: 50_000_000,
          user_id: "user-1",
        },
        analytics: {
          sharpe: 1.5,
          sortino: 2.1,
          max_drawdown: -0.1,
          cagr: 0.18,
          volatility: 0.12,
          six_month_return: 0.09,
          cumulative_return: 0.35,
          total_aum: 1_000_000,
          sparkline_returns: [],
        },
      },
    ],
    excluded: [],
    decisions: [],
    existing_contact_requests: [],
  };
}

/**
 * TABLE-01 / T-53-11 — AllocatorMatchQueue @container parent/child STRUCTURAL
 * guard (#551). All THREE raw `<table>`s (left rail, excluded list, decision
 * history) migrated onto `ResponsiveTable className="@container"` hosts with
 * `@max-*` priority-collapse on the CHILD cells. A class-string jsdom check
 * FALSE-PASSES the same-element regression, so this guard asserts the
 * RELATIONSHIP structurally: EVERY `@container` host must be a STRICT ANCESTOR
 * of every `@-`variant cell beneath it (never the same node), and numeric
 * columns keep `tabular-nums`.
 */
function buildRichPayload() {
  const base = buildPayload();
  return {
    ...base,
    excluded: [
      {
        id: "exc-1",
        strategy_id: "strat-x",
        score: 0.2,
        score_breakdown: {},
        reasons: [],
        rank: null,
        exclusion_reason: "AUM below floor",
        exclusion_provenance: "preference_fit < 0.3",
        strategies: {
          id: "strat-x",
          name: "Excluded One",
          codename: "exc",
          disclosure_tier: "named" as const,
          strategy_types: ["systematic"],
          supported_exchanges: ["binance"],
          aum: 100_000,
          max_capacity: 1_000_000,
          user_id: "user-x",
        },
        analytics: null,
      },
    ],
    decisions: [
      {
        id: "dec-1",
        strategy_id: "strat-1",
        decision: "thumbs_up",
        founder_note: "Strong track record, low correlation with the book.",
        contact_request_id: null,
        created_at: new Date().toISOString(),
        strategies: {
          id: "strat-1",
          name: "Alpha One",
          codename: "alpha",
          disclosure_tier: "named" as const,
        },
      },
    ],
  };
}

describe("<AllocatorMatchQueue> — @container parent/child structural guard", () => {
  function variantEls(root: HTMLElement): HTMLElement[] {
    return Array.from(
      root.querySelectorAll<HTMLElement>(
        '[class*="@max-"], [class*="@min-"], [class*="@2xl:"], [class*="@3xl:"]',
      ),
    );
  }

  it("EVERY @container host is a STRICT ANCESTOR of its @-variant cells (all three tables)", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify(buildRichPayload()), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const { container } = render(
      <AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />,
    );

    // Left rail renders once candidates load. displayStrategyName returns the
    // codename ("alpha"), which appears in both the shortlist card and the
    // left-rail row, so match all.
    await screen.findAllByText(/alpha/);

    // Open the excluded + history <details> so all three tables are in the DOM.
    fireEvent.click(screen.getByText(/Excluded strategies/));
    fireEvent.click(screen.getByText(/Decision history/));
    // Excluded row renders the AUM-below-floor reason cell.
    await screen.findByText(/AUM below floor/);

    const hosts = Array.from(
      container.querySelectorAll<HTMLElement>('[class*="@container"]'),
    );
    // Three migrated tables → three @container hosts.
    expect(hosts.length).toBe(3);

    for (const host of hosts) {
      // Same-element host is the #551 bug — host must carry NO @-variant.
      expect(host.className).not.toMatch(/@(max|min|2xl|3xl)/);
      // Each host has @-variant descendants and is a strict ancestor of each.
      const variants = variantEls(host);
      expect(variants.length).toBeGreaterThan(0);
      for (const el of variants) {
        expect(host.contains(el)).toBe(true);
        expect(host).not.toBe(el);
      }
    }
  });

  it("preserves tabular-nums on numeric columns across the reshape", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify(buildRichPayload()), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const { container } = render(
      <AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />,
    );
    await screen.findAllByText(/alpha/);

    const tabular = container.querySelectorAll('[class*="tabular-nums"]');
    expect(tabular.length).toBeGreaterThan(0);
  });
});

/**
 * 170.1.2 / D-01 — the decision history reads in words, and a missing allocator
 * name reads "Unknown allocator". The DOM text is what is pinned (CSS
 * `uppercase` may still shout it), and every raw decision value is covered so a
 * value that falls through to a snake_case replace would show.
 */
describe("<AllocatorMatchQueue> — 170.1.2 D-01: decision labels and Unknown allocator", () => {
  function decisionRow(id: string, decision: string) {
    return {
      id,
      strategy_id: "strat-1",
      decision,
      founder_note: null,
      contact_request_id: null,
      created_at: new Date().toISOString(),
      strategies: {
        id: "strat-1",
        name: "Alpha One",
        codename: "alpha",
        disclosure_tier: "named" as const,
      },
    };
  }

  function mountPayload(payload: unknown) {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    return render(
      <AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />,
    );
  }

  it("renders each decision as its sentence-case label, never the raw value", async () => {
    mountPayload({
      ...buildPayload(),
      decisions: [
        decisionRow("d1", "thumbs_up"),
        decisionRow("d2", "thumbs_down"),
        decisionRow("d3", "sent_as_intro"),
        decisionRow("d4", "snoozed"),
        decisionRow("d5", "something_new"),
      ],
    });
    await screen.findAllByText(/alpha/);
    fireEvent.click(screen.getByText(/Decision history/));

    const cells = Array.from(document.querySelectorAll("tbody td")).map(
      (td) => td.firstChild?.textContent ?? "",
    );
    for (const label of ["Kept", "Skipped", "Intro sent", "Snoozed", "Other decision"]) {
      expect(cells, `decision history is missing "${label}"`).toContain(label);
    }
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("sent as intro");
    expect(text).not.toContain("thumbs");
    expect(text).not.toContain("something new");
  });

  it("a profile with no display_name is headed by its company, then its email", async () => {
    const noName = { ...buildPayload().profile, display_name: null };
    const { unmount } = mountPayload({ ...buildPayload(), profile: noName });
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Demo Capital");
    unmount();

    // No name, no company -> the email.
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ ...buildPayload(), profile: { ...noName, company: null } }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "demo@example.com",
    );
  });

  it("a profile with no display_name, company or email heads the queue 'Unknown allocator', not '(unknown)'", async () => {
    mountPayload({
      ...buildPayload(),
      profile: { ...buildPayload().profile, display_name: null, company: null, email: null },
    });
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Unknown allocator",
    );
    expect(document.body.textContent).not.toContain("(unknown)");
  });
});

/**
 * Phase 140.3 plan 08 / SEAMUX-05 (B-05 / B-17) — `handleRecompute` must observe
 * the HTTP outcome before it does anything with the body.
 *
 * The defect: `const body = await res.json();` with **no `res.ok` and no
 * `res.status`**. `/api/admin/match/recompute` answers a breaker trip with
 * `{ error: <the breaker sentence> }` and a 503; that body has no `disabled`
 * field, so it fell to the `else` branch and called `load()`. The queue
 * refetched, re-rendered the SAME batch it already had, and the founder read a
 * tripped breaker as a COMPLETED recompute — with the batch's own "Computed Nh
 * ago" stamp beside it as apparent corroboration.
 *
 * The fix shape was already in this file, twenty lines below the defect:
 * `handleDecision` does `if (!res.ok) throw new Error(await res.text());`.
 *
 * ⚠️ This is the SECOND member of the observe-the-outcome class (ledger row
 * M63). `ApiKeyManager` is the first. Mutating this one is the class test — a
 * green M63 would mean the class had been fixed at the instance.
 *
 * Also pinned here: the `r` shortcut's in-flight guard. `recomputing` is React
 * state, so two presses inside one frame both observe `false` and both POST —
 * duplicate recomputes against a service that is already struggling is exactly
 * the shape an outage produces.
 */
describe("<AllocatorMatchQueue> — SEAMUX-05: handleRecompute observes the outcome", () => {
  // Hand-typed, never imported: `src/lib/seam-copy.ts` holds the production
  // declaration and a test that read it could not detect it changing (C-1).
  const BREAKER_SENTENCE =
    "The analytics service is temporarily unavailable. Please try again in a moment.";

  const QUEUE_URL = `/api/admin/match/${ALLOCATOR_ID}`;
  const RECOMPUTE_URL = "/api/admin/match/recompute";

  function countCalls(mock: ReturnType<typeof vi.fn>, url: string) {
    return mock.mock.calls.filter((c) => c[0] === url).length;
  }

  /**
   * Mount the WRITE surface (not the demo lane) with the queue loaded, and route
   * the recompute POST to `recomputeResponse`.
   */
  async function mountLoaded(recomputeResponse: () => Promise<Response>) {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === RECOMPUTE_URL) return recomputeResponse();
      return Promise.resolve(
        new Response(JSON.stringify(buildPayload()), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
    // On the WRITE surface the name renders twice (breadcrumb + header h1), so
    // anchor on the heading rather than the ambiguous text.
    await screen.findByRole("heading", { name: /Demo Allocator/i });
    return fetchMock;
  }

  beforeEach(() => {
    vi.stubGlobal("alert", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("a breaker 503 does NOT call load() and DOES render the error state (B-05/B-17)", async () => {
    const fetchMock = await mountLoaded(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: BREAKER_SENTENCE }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    // One GET so far: the mount load.
    expect(countCalls(fetchMock, QUEUE_URL)).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: /Recompute now/i }));

    // The failure surfaces on the component's own error-first card …
    await waitFor(() => {
      expect(visibleAndAnnounced(BREAKER_SENTENCE)[0]).toBeInTheDocument();
    });
    // … and the queue it invalidates nothing about is NOT refetched. A refetch
    // is what made a trip read as a completed recompute.
    expect(countCalls(fetchMock, QUEUE_URL)).toBe(1);
    // The error card replaces the queue (`if (error || !data) return`), so the
    // founder cannot mistake the pre-existing batch for a fresh one.
    expect(
      screen.queryByRole("heading", { name: /Demo Allocator/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
  });

  it("a 500 with no JSON body still reaches the error state, not load()", async () => {
    // A gateway HTML page: `res.json()` on it throws. Before the fix that
    // SyntaxError was the caught value and `alert`ed as "Recompute failed:
    // Unexpected token" — a parse error standing in for the real failure.
    const fetchMock = await mountLoaded(() =>
      Promise.resolve(
        new Response("<html>502</html>", {
          status: 502,
          headers: { "content-type": "text/html" },
        }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /Recompute now/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
    });
    expect(countCalls(fetchMock, QUEUE_URL)).toBe(1);
    // No parse-error text reached the DOM in place of the failure.
    expect(document.body.textContent).not.toMatch(/SyntaxError|Unexpected token/);
  });

  it("ANTI-REGRESSION: a 200 with disabled:true still renders the disabled path", async () => {
    const alertMock = vi.fn();
    vi.stubGlobal("alert", alertMock);
    const fetchMock = await mountLoaded(() =>
      Promise.resolve(
        new Response(JSON.stringify({ disabled: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /Recompute now/i }));

    await waitFor(() => {
      expect(alertMock).toHaveBeenCalledWith(
        expect.stringContaining("Engine is disabled"),
      );
    });
    // The disabled reply is a SUCCESS, not a failure — no refetch, no error card.
    expect(countCalls(fetchMock, QUEUE_URL)).toBe(1);
    expect(
      screen.getByRole("heading", { name: /Demo Allocator/i }),
    ).toBeInTheDocument();
  });

  it("ANTI-REGRESSION: a plain 200 still calls load()", async () => {
    const fetchMock = await mountLoaded(() =>
      Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /Recompute now/i }));

    await waitFor(() => {
      expect(countCalls(fetchMock, QUEUE_URL)).toBe(2);
    });
    expect(
      screen.getByRole("heading", { name: /Demo Allocator/i }),
    ).toBeInTheDocument();
  });

  it("the `r` shortcut pressed twice in flight issues ONE request", async () => {
    // A recompute that never settles, so both presses land inside the in-flight
    // window. `recomputing` is state and does not update between two synchronous
    // keydowns — only a synchronously-written ref can hold here.
    const fetchMock = await mountLoaded(() => new Promise<Response>(() => {}));

    (document.body as HTMLElement).focus();
    fireEvent.keyDown(window, { key: "r" });
    fireEvent.keyDown(window, { key: "r" });

    await Promise.resolve();
    await Promise.resolve();

    expect(countCalls(fetchMock, RECOMPUTE_URL)).toBe(1);
  });
});

/**
 * 140.3-11 / TS-18 + SEAMUX-04 — a 424 renders as the CALLER'S venue failing.
 *
 * `STATUS_CONTRACT.md` §1/§6 O-1: a 424 is CALLER'S EXCHANGE — the third party
 * the caller named is at fault, it is recoverable, and it never counts against
 * our own health. Reported to an admin as OUR failure it is the theme-2 lie
 * (copy that asserts something false); reported as an un-retryable dead end it
 * is the B-01/B-22 shape O-1 exists to forbid.
 *
 * A SEPARATE describe from the SEAMUX-05 block above, with its own mount
 * helper, on purpose. That block asserts the OUTCOME IS OBSERVED; this one
 * asserts WHICH outcome it is. Sharing a helper across two obligations is how a
 * green run stops telling you which one it was green for.
 *
 * Every expected string is hand-typed. Nothing is imported from
 * `venueOutageCopy.ts` — a test that read the sentence out of the module that
 * declares it could not detect the sentence changing (C-1).
 */
describe("<AllocatorMatchQueue> — TS-18: a 424 is the caller's venue, named", () => {
  const QUEUE_URL = `/api/admin/match/${ALLOCATOR_ID}`;
  const RECOMPUTE_URL = "/api/admin/match/recompute";

  /** The pre-424 answers, hand-typed so a change to either reddens here. */
  const BREAKER_SENTENCE =
    "The analytics service is temporarily unavailable. Please try again in a moment.";
  const GENERIC_500 = "Match recompute failed. Please try again.";

  async function mountLoaded(recomputeResponse: () => Promise<Response>) {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === RECOMPUTE_URL) return recomputeResponse();
      return Promise.resolve(
        new Response(JSON.stringify(buildPayload()), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
    await screen.findByRole("heading", { name: /Demo Allocator/i });
    return fetchMock;
  }

  /** The body shape `/api/admin/match/recompute` forwards on a typed 4xx. */
  function routeBody(error: string, dependency: string | null) {
    return new Response(JSON.stringify({ error, dependency }), {
      status: 424,
      headers: { "content-type": "application/json" },
    });
  }

  beforeEach(() => {
    vi.stubGlobal("alert", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("a 424 naming a venue renders THAT venue and a retry control", async () => {
    const fetchMock = await mountLoaded(() =>
      Promise.resolve(routeBody("Binance is not responding.", "binance")),
    );

    fireEvent.click(screen.getByRole("button", { name: /Recompute now/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
    });
    // The venue the WIRE named, not one this component knows about.
    expect(document.body.textContent).toContain("Binance isn't responding");
    // A 424 is recoverable and non-counting, so a retry is honest here.
    expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
    // The stale queue is gone — the error-first guard still holds.
    expect(countCalls(fetchMock, QUEUE_URL)).toBe(1);
  });

  it("a SECOND venue renders too — no exchange is special-cased", async () => {
    // A component that recognised one venue and not another would render a real
    // outage as no outage for every exchange its author did not think of.
    await mountLoaded(() =>
      Promise.resolve(routeBody("Bybit is not responding.", "bybit")),
    );
    fireEvent.click(screen.getByRole("button", { name: /Recompute now/i }));
    await waitFor(() => {
      expect(document.body.textContent).toContain("Bybit isn't responding");
    });
  });

  it("a 424 with a MISSING dependency degrades truthfully and renders no `undefined`", async () => {
    // This is the COMMON case, not the corner: the flat
    // `VenueTransientHTTPException` 424 that 140.3-06 put on the wire carries no
    // `dependency` key at all.
    await mountLoaded(() =>
      Promise.resolve(routeBody("A venue is not responding.", null)),
    );

    fireEvent.click(screen.getByRole("button", { name: /Recompute now/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
    });
    expect(document.body.textContent).toContain("An exchange isn't responding");
    // The literal, which is what an interpolated absent value renders as.
    expect(document.body.textContent).not.toContain("undefined");
    expect(document.body.textContent).not.toContain("null");
  });

  it("the 424 copy never says OUR service is degraded (SEAMUX-04)", async () => {
    await mountLoaded(() =>
      Promise.resolve(routeBody("Binance is not responding.", "binance")),
    );
    fireEvent.click(screen.getByRole("button", { name: /Recompute now/i }));
    await waitFor(() => {
      expect(document.body.textContent).toContain("Binance isn't responding");
    });
    // The two sentences this surface answers with when the fault IS ours.
    expect(document.body.textContent).not.toContain(BREAKER_SENTENCE);
    expect(document.body.textContent).not.toContain(GENERIC_500);
    expect(document.body.textContent).not.toMatch(
      /analytics service is (temporarily )?(unavailable|degraded|down)/i,
    );
  });

  it("ANTI-REGRESSION: a 500 still renders the route's own generic copy, unchanged", async () => {
    await mountLoaded(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: GENERIC_500 }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /Recompute now/i }));

    await waitFor(() => {
      expect(visibleAndAnnounced(GENERIC_500)[0]).toBeInTheDocument();
    });
    // The 424 arm did not swallow every failure into a venue state.
    expect(document.body.textContent).not.toContain("isn't responding");
  });

  it("ANTI-REGRESSION: a breaker 503 still renders the breaker sentence", async () => {
    await mountLoaded(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: BREAKER_SENTENCE }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /Recompute now/i }));
    await waitFor(() => {
      expect(visibleAndAnnounced(BREAKER_SENTENCE)[0]).toBeInTheDocument();
    });
  });

  function countCalls(mock: ReturnType<typeof vi.fn>, url: string) {
    return mock.mock.calls.filter((c) => c[0] === url).length;
  }
});

/**
 * [140.4-05 / SEAMRIM-10] The load failure is ANNOUNCED, not only drawn.
 *
 * This surface is the SECOND member of the converted class (the first is
 * `PortfolioOptimizer`), and it is the member the Falsifiability Ledger row
 * M96 mutates — mutating the second member is what distinguishes a class fix
 * from an instance fix.
 *
 * Why the announcement is the only channel here: the queue's primary action is
 * bound to the `r` keyboard shortcut, and this surface regressed from a modal
 * `alert()` (which assistive tech always announces) to a silent inline card.
 * The error branch is an early `return` — the loaded tree never mounts — so
 * there is no focus event either.
 */
describe("<AllocatorMatchQueue> — [140.4-05] the load failure is announced", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  /** The message the route hands back, hand-typed so a copy change reddens here. */
  const ROUTE_MESSAGE = "Match queue is unavailable.";

  it("ANNOUNCES the load failure through role=alert, carrying the card's own message", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: ROUTE_MESSAGE }), {
        status: 500,
        headers: { "content-type": "application/json" },
      }),
    );

    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ROUTE_MESSAGE);

    // The visible card is unchanged — the announcement is purely additive.
    expect(visibleAndAnnounced(ROUTE_MESSAGE)[0]).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
  });

  it("ANNOUNCES the static fallback when the route sends no message", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response("not json", { status: 500 }),
    );

    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);

    // `error || "Failed to load"` — the announcement carries whichever of the
    // two the card is showing, never a third string invented for the region.
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Failed to load match queue");
  });

  it("NEGATIVE CONTROL: the loaded queue exposes NO role=alert", async () => {
    // Without this the assertions above are satisfied by a component that
    // announces unconditionally, which would fire on every successful load.
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify(buildPayload()), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);

    // `findByRole("heading", …)` not `findByText` — the allocator name appears
    // in BOTH the breadcrumb span and the h1, so a bare text query is ambiguous.
    expect(
      await screen.findByRole("heading", { name: /Demo Allocator/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

/**
 * N-MATCH (170-06, AD-07). Below md the queue is read-only in the handlers,
 * not only in the banner: Recompute, KEEP/SKIP, Send intro and the
 * preferences-panel recompute request must not leave the browser, and every
 * write control carries `hidden` plus an `md:` display class. The server
 * snapshot of useMediaQuery is false, so visibility is CSS — these cases
 * drive the JS guard by stubbing matchMedia.
 *
 * A real viewport below 768 is also below 1024, so both queries are false.
 * `!/min-width: 768px/.test(query)` alone would report lg as matching.
 */
function installMatchMedia(initial: { md: boolean; lg: boolean }) {
  const state = { ...initial };
  const listeners = new Set<() => void>();
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      get matches() {
        if (/min-width:\s*768px/.test(query)) return state.md;
        if (/min-width:\s*1024px/.test(query)) return state.lg;
        return false;
      },
      media: query,
      onchange: null,
      addEventListener: (_event: string, cb: () => void) => {
        listeners.add(cb);
      },
      removeEventListener: (_event: string, cb: () => void) => {
        listeners.delete(cb);
      },
      addListener: (cb: () => void) => {
        listeners.add(cb);
      },
      removeListener: (cb: () => void) => {
        listeners.delete(cb);
      },
      dispatchEvent: () => false,
    }),
  });
  return {
    set(next: Partial<{ md: boolean; lg: boolean }>) {
      if (next.md !== undefined) state.md = next.md;
      if (next.lg !== undefined) state.lg = next.lg;
      for (const cb of listeners) cb();
    },
  };
}

function mutationCalls(mock: { mock: { calls: unknown[][] } }, needle: string) {
  return mock.mock.calls.filter((call) => String(call[0]).includes(needle));
}

describe("<AllocatorMatchQueue> — N-MATCH read-only below md", () => {
  function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  it("below md, action-bar and empty-state Recompute now issue no request and Edit mandate opens no panel", async () => {
    installMatchMedia({ md: false, lg: false });
    const payload = { ...buildPayload(), batch: null, candidates: [] };
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue(jsonResponse(payload));

    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
    await screen.findByRole("heading", { name: /Demo Allocator/i });

    const recomputes = screen.getAllByRole("button", { name: /Recompute now/i });
    expect(recomputes).toHaveLength(2);
    for (const button of recomputes) fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: /Edit mandate/i }));

    expect(mutationCalls(fetchMock, "/api/admin/match/recompute")).toHaveLength(0);
    expect(screen.queryByRole("heading", { name: /CRM-style editor/i })).toBeNull();
  });

  it("below md, shortlist Send intro and detail KEEP / SKIP / Send intro issue no request and open no panel", async () => {
    installMatchMedia({ md: false, lg: false });
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue(jsonResponse(buildPayload()));

    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
    await screen.findByRole("heading", { name: /Demo Allocator/i });

    fireEvent.click(screen.getByRole("button", { name: "KEEP" }));
    fireEvent.click(screen.getByRole("button", { name: "SKIP" }));
    for (const button of screen.getAllByRole("button", { name: /Send intro/i })) {
      if (button.tagName === "BUTTON") fireEvent.click(button);
    }

    expect(mutationCalls(fetchMock, "/api/admin/match/decisions")).toHaveLength(0);
    expect(mutationCalls(fetchMock, "/api/admin/match/send-intro")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();

    // s/u/d/r. Below md is also below lg, and the handlers must still not fetch.
    (document.body as HTMLElement).focus();
    for (const key of ["s", "u", "d", "r"]) {
      fireEvent.keyDown(window, { key });
    }
    expect(mutationCalls(fetchMock, "/api/admin/match/recompute")).toHaveLength(0);
    expect(mutationCalls(fetchMock, "/api/admin/match/decisions")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // SFH-170-05 replaced the case that stood here. It submitted the form below
  // md and waited for the post-save confirm, which only fires after a
  // successful PUT, so it asserted the defect (Save still wrote below md) as
  // the expected path. The two cases below split what it was reaching for.
  function prefsFetch() {
    return vi.spyOn(global, "fetch").mockImplementation((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/preferences/")) return Promise.resolve(jsonResponse({ ok: true }));
      return Promise.resolve(jsonResponse(buildPayload()));
    });
  }

  it("SFH-170-05: preferences opened at md then narrowed below md disable Save, say why, and write nothing", async () => {
    const media = installMatchMedia({ md: true, lg: false });
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetchMock = prefsFetch();

    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
    await screen.findByRole("heading", { name: /Demo Allocator/i });
    fireEvent.click(screen.getByRole("button", { name: /Edit mandate/i }));
    const editor = screen.getByRole("heading", { name: /CRM-style editor/i });
    const save = screen.getByRole("button", { name: "Save mandate" });
    expect(save).not.toBeDisabled();

    act(() => {
      media.set({ md: false });
    });

    expect(save).toBeDisabled();
    const panel = editor.closest("dialog") as HTMLElement;
    expect(within(panel).getByRole("status").textContent).toMatch(
      /Read-only on mobile\..*768px or wider.*save the mandate/,
    );

    // A disabled button does not stop a scripted or implicit submit.
    fireEvent.submit((save as HTMLButtonElement).form!);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    expect(mutationCalls(fetchMock, "/preferences/")).toHaveLength(0);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(mutationCalls(fetchMock, "/api/admin/match/recompute")).toHaveLength(0);
  });

  it("SFH-170-05: a confirmed recompute after narrowing below md mid-save is refused visibly, not dropped", async () => {
    const media = installMatchMedia({ md: true, lg: false });
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetchMock = prefsFetch();

    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
    await screen.findByRole("heading", { name: /Demo Allocator/i });
    fireEvent.click(screen.getByRole("button", { name: /Edit mandate/i }));

    // Save at md: the PUT goes out and its success arms the 100 ms confirm.
    fireEvent.submit(screen.getByRole<HTMLButtonElement>("button", { name: "Save mandate" }).form!);
    await waitFor(() => {
      expect(mutationCalls(fetchMock, "/preferences/")).toHaveLength(1);
    });

    // The viewport crosses below md before the confirm runs.
    act(() => {
      media.set({ md: false });
    });

    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalled();
    });
    const notice = await screen.findByText(
      "Recompute did not run. Open on a tablet or desktop (768px or wider) to recompute the match queue.",
    );
    expect(notice.closest('[role="status"]')).not.toBeNull();
    // Visible at every width: no `hidden` / `md:hidden` on the notice.
    expect(notice.closest('[role="status"]')!.className).not.toMatch(/(^|\s)(md:)?hidden(\s|$)/);
    expect(mutationCalls(fetchMock, "/api/admin/match/recompute")).toHaveLength(0);
  });

  it("hides every write control with hidden plus an md display class, and the banner names 768px or wider", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(jsonResponse(buildPayload()));
    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
    await screen.findByRole("heading", { name: /Demo Allocator/i });

    for (const name of [/Recompute now/i, /Edit mandate/i]) {
      const classes = screen.getByRole("button", { name }).className.split(/\s+/);
      expect(classes, String(name)).toContain("hidden");
      expect(classes, String(name)).toContain("md:inline-flex");
      // Button's base `inline-flex` is emitted after `.hidden` in Tailwind v4
      // and would keep the control visible. The unprefixed display must be gone.
      expect(classes, String(name)).not.toContain("inline-flex");
    }

    const shortlist = screen.getByText("Shortlist").parentElement;
    expect(shortlist).not.toBeNull();
    // The card itself is role="button" and its name includes "Send intro".
    // The write control is the nested <button>.
    const nestedSend = within(shortlist!)
      .getAllByRole("button", { name: /Send intro/i })
      .find((el) => el.tagName === "BUTTON");
    if (!nestedSend) throw new Error("shortlist Send intro button missing");
    const sendClasses = nestedSend.className.split(/\s+/);
    expect(sendClasses).toContain("hidden");
    expect(sendClasses).toContain("md:inline-flex");

    const bar = screen.getByRole("button", { name: "KEEP" }).parentElement;
    expect(bar).not.toBeNull();
    const barClasses = bar!.className.split(/\s+/);
    expect(barClasses).toContain("hidden");
    expect(barClasses).toContain("md:flex");
    expect(barClasses).not.toContain("flex");

    const banner = screen.getByText(/768px or wider/);
    expect(banner.textContent).not.toContain("1024px");
    expect(banner.closest("div")?.className).toContain("md:hidden");
    expect(banner.closest("div")?.className).toContain("border-accent/30");
    expect(banner.closest("div")?.className).toContain("bg-accent/5");
  });
});

/**
 * Phase 201 / D-17 - the admin queue names a strategy only when it is published.
 * An admin is a viewer like any other: discovery shows an admin only published
 * strategies, so the strategy's `status` decides the name, not the admin gate
 * (`isAdminUser` on `/api/admin/match/[allocator_id]`). Every other status keeps
 * the codename, and a row that arrives with no `status` at all keeps it too.
 */
describe("<AllocatorMatchQueue> - D-17: a name only for a published strategy", () => {
  function payloadWithStatus(status: string | undefined) {
    const base = buildRichPayload();
    const st = status === undefined ? {} : { status };
    return {
      ...base,
      candidates: base.candidates.map((c) => ({
        ...c,
        strategies: { ...c.strategies, name: "Fibonacci Ghost", codename: "ghost-cand", ...st },
      })),
      excluded: base.excluded.map((c) => ({
        ...c,
        strategies: { ...c.strategies, name: "Excluded Ghost", codename: "ghost-exc", ...st },
      })),
      decisions: base.decisions.map((d) => ({
        ...d,
        strategies: { ...d.strategies, name: "History Ghost", codename: "ghost-dec", ...st },
      })),
    };
  }

  async function mountOpen(status: string | undefined) {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify(payloadWithStatus(status)), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
    await screen.findAllByText(/Fibonacci Ghost|ghost-cand/);
    fireEvent.click(screen.getByText(/Excluded strategies/));
    fireEvent.click(screen.getByText(/Decision history/));
    await screen.findByText(/AUM below floor/);
    return document.body.textContent ?? "";
  }

  // The Send intro panel is its own resolver call site, opened from the detail's action.
  for (const [status, shown, hidden] of [
    ["published", "Fibonacci Ghost", "ghost-cand"],
    ["draft", "ghost-cand", "Fibonacci Ghost"],
  ] as const) {
    it(`the Send intro panel heads a ${status} strategy with ${shown}`, async () => {
      await mountOpen(status);
      // The exact name skips the shortlist card itself (role=button, name = its whole text).
      fireEvent.click(screen.getAllByRole("button", { name: "Send intro \u2192" })[0]);
      const eyebrow = await screen.findByText("Send intro", { selector: "p" });
      const header = eyebrow.parentElement as HTMLElement;
      expect(header.textContent).toContain(shown);
      expect(header.textContent).not.toContain(hidden);
    });
  }

  it("a published strategy prints its name in the candidate, excluded and history rows", async () => {
    const text = await mountOpen("published");
    for (const name of ["Fibonacci Ghost", "Excluded Ghost", "History Ghost"]) {
      expect(text).toContain(name);
    }
    for (const codename of ["ghost-cand", "ghost-exc", "ghost-dec"]) {
      expect(text).not.toContain(codename);
    }
  });

  for (const status of ["draft", "private", "pending_review", "archived", undefined]) {
    it(`a ${status ?? "status-less"} strategy keeps its codename and never prints its name`, async () => {
      const text = await mountOpen(status);
      for (const codename of ["ghost-cand", "ghost-exc", "ghost-dec"]) {
        expect(text).toContain(codename);
      }
      for (const name of ["Fibonacci Ghost", "Excluded Ghost", "History Ghost"]) {
        expect(text).not.toContain(name);
      }
    });
  }
});

/**
 * Phase 201 plan 20 (D-06, D-11, U-13) - the queue's button and empty state say "mandate", and a
 * decision's date reads the helper's `Oct 9, 2026` in a cell that cannot wrap.
 * WHY: the same instant must read the same on every machine (UTC, not the browser locale), and a
 * wrapped date column is unreadable in a 4-column table.
 */
describe("<AllocatorMatchQueue> - mandate copy and decision dates (D-06, D-11)", () => {
  function mount(payload: unknown) {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    return render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
  }

  it("the action bar button reads 'Edit mandate', never 'Edit preferences'", async () => {
    mount(buildPayload());
    expect(await screen.findByRole("button", { name: "Edit mandate" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit preferences/i })).toBeNull();
  });

  it("an empty batch points at the mandate", async () => {
    mount({ ...buildPayload(), candidates: [] });
    expect(
      await screen.findByText(
        "No eligible candidates for this batch. Try editing the mandate or relaxing criteria.",
      ),
    ).toBeInTheDocument();
  });

  it("prints a decision's date as Oct 9, 2026 (UTC) in nowrap cells, both layouts", async () => {
    const payload = buildPayload();
    mount({
      ...payload,
      decisions: [
        {
          id: "dec-date",
          strategy_id: "strat-1",
          decision: "thumbs_up",
          founder_note: null,
          contact_request_id: null,
          created_at: "2026-10-09T23:30:00Z",
          strategies: {
            id: "strat-1",
            name: "Alpha One",
            codename: "alpha",
            disclosure_tier: "named" as const,
          },
        },
      ],
    });
    await screen.findAllByText(/alpha/);
    fireEvent.click(screen.getByText(/Decision history/));
    const stamps = screen.getAllByText("Oct 9, 2026");
    expect(stamps).toHaveLength(2);
    for (const el of stamps) expect(el.className).toContain("whitespace-nowrap");
  });
});

// Phase 311 D-09: the note outlives the panel, so the queue carries it.
describe("<AllocatorMatchQueue> - an intro that sent no mail says so", () => {
  function mount(email_configured: boolean) {
    const base = buildPayload();
    const [first] = base.candidates;
    const second = {
      ...first,
      id: "cand-2",
      strategy_id: "strat-2",
      rank: 2,
      strategies: { ...first.strategies, id: "strat-2", name: "Beta Two", codename: "beta" },
    };
    const payload = { ...base, candidates: [first, second] };
    vi.spyOn(global, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const body = url.includes("/send-intro")
        ? { success: true, was_already_sent: false, email_configured }
        : url.includes("/holdings")
          ? { holdings: [{ id: "h1", name: "Old Strat" }] }
          : payload;
      return new Response(JSON.stringify(body), { status: 200 });
    });
    render(<AllocatorMatchQueue allocatorId={ALLOCATOR_ID} />);
  }

  const queueReads = () =>
    vi.mocked(fetch).mock.calls.filter(([, init]) => (init?.method ?? "GET") === "GET")
      .filter(([url]) => !String(url).includes("/holdings")).length;

  /** Sends the intro of the nth shortlist card and waits for the reload. */
  async function sendIntro(nth: number, noEmail: boolean) {
    await screen.findAllByRole("button", { name: "Send intro \u2192" });
    const before = queueReads();
    fireEvent.click((await screen.findAllByRole("button", { name: "Send intro \u2192" }))[nth]);
    await screen.findByRole("combobox", { name: /Underperformer/ });
    fireEvent.click(screen.getByRole("button", { name: "Send intro" }));
    if (noEmail) fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(screen.queryByRole("combobox", { name: /Underperformer/ })).toBeNull(),
    );
    await screen.findAllByRole("button", { name: "Send intro \u2192" });
    expect(queueReads()).toBe(before + 1);
  }

  it("a reload behind an open intro panel keeps the panel and its note", async () => {
    mount(true);
    fireEvent.click((await screen.findAllByRole("button", { name: "Send intro \u2192" }))[0]);
    await screen.findByRole("combobox", { name: /Underperformer/ });
    fireEvent.change(screen.getByLabelText(/Your note/), { target: { value: "Typed by hand" } });
    // Held open, so the reload's loading state is really drawn.
    const answer = vi.mocked(fetch).getMockImplementation()!;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method !== "POST") await held;
      return answer(input, init);
    });
    const before = queueReads();
    fireEvent.click(screen.getAllByRole("button", { name: "Recompute now" })[0]);
    await waitFor(() => expect(queueReads()).toBe(before + 1));
    expect(screen.getByLabelText(/Your note/)).toHaveValue("Typed by hand");
    await act(async () => release());
    expect(screen.getByLabelText(/Your note/)).toHaveValue("Typed by hand");
  });

  it("a recompute that failed behind the panel is shown once the panel closes", async () => {
    mount(true);
    const answer = vi.mocked(fetch).getMockImplementation()!;
    // Both answers are held: the failure arrives while the intro is on its way.
    let failRecompute = () => {};
    let storeIntro = () => {};
    const recompute = new Promise<void>((resolve) => (failRecompute = resolve));
    const intro = new Promise<void>((resolve) => (storeIntro = resolve));
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).endsWith("/recompute")) {
        await recompute;
        return new Response("{}", { status: 503 });
      }
      if (String(input).includes("/send-intro")) await intro;
      return answer(input, init);
    });
    fireEvent.click((await screen.findAllByRole("button", { name: "Recompute now" }))[0]);
    fireEvent.click(screen.getAllByRole("button", { name: "Send intro \u2192" })[0]);
    await screen.findByRole("combobox", { name: /Underperformer/ });
    fireEvent.click(screen.getByRole("button", { name: "Send intro" }));
    await act(async () => failRecompute());
    const before = queueReads();
    await act(async () => storeIntro());
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findAllByRole("button", { name: "Send intro \u2192" });
    expect(queueReads()).toBe(before + 1);
  });

  it("two intros in a row leave two notes, each naming its strategy", async () => {
    mount(false);
    await sendIntro(0, true);
    await sendIntro(1, true);
    expect(screen.getAllByText(/No email went out/).map((n) => n.textContent)).toEqual([
      "Intro for alpha recorded. No email went out, so tell Demo Allocator and the manager yourself.",
      "Intro for beta recorded. No email went out, so tell Demo Allocator and the manager yourself.",
    ]);
  });

  it("CONTROL: no note when a mail sender is configured", async () => {
    mount(true);
    await sendIntro(0, false);
    expect(screen.queryByText(/No email went out/)).toBeNull();
  });
});
