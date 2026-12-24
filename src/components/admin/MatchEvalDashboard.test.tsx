import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { MatchEvalDashboard } from "./MatchEvalDashboard";

/**
 * 140.3-11 / TS-18 + SEAMUX-04 — a 424 renders as the CALLER'S venue failing.
 *
 * WHY THIS FILE IS NEW. `MatchEvalDashboard` had no test file at all before
 * this plan; `140.3-08` READ it, recorded it as a rejected SEAMUX-05 candidate
 * (its `load()` already checks `res.ok` and it renders error-first), and
 * correctly did not add one. TS-18 is a different obligation: the question is
 * not whether the outcome is observed but WHICH outcome it is, and on that
 * question this component and `AllocatorMatchQueue` are the two members of one
 * class. Delivering the render at one of the two and reporting TS-18 closed is
 * the 5-of-7 signature this programme exists to end, and without this file that
 * half-delivery would have been invisible.
 *
 * `STATUS_CONTRACT.md` §1/§6 O-1: a 424 is CALLER'S EXCHANGE — recoverable,
 * never counting, and never OUR fault. Reported to an admin as our 500 it is
 * the theme-2 lie; reported without a retry it is the B-01/B-22 dead end.
 *
 * Every expected string is hand-typed. Nothing is imported from
 * `venueOutageCopy.ts` — a test that read the sentence out of the module that
 * declares it could not detect the sentence changing (C-1).
 *
 * Phase 201 plan 39 (F-11, D-11, UI-SPEC "Wider date cells"): the weekly table's
 * Week column prints `week_start` through `formatDay` ("Oct 5, 2026") in a cell
 * that does not wrap; the row key stays the ISO value. Neuter to redden: print
 * `{w.week_start}` bare again.
 */

const EVAL_URL_PREFIX = "/api/admin/match/eval";

/** The pre-424 answers, hand-typed so a change to either reddens here. */
const BREAKER_SENTENCE =
  "The analytics service is temporarily unavailable. Please try again in a moment.";
const GENERIC_500 = "Match evaluation failed. Please try again.";

/** Minimal EvalMetrics payload that satisfies the success render path. */
function buildMetrics() {
  return {
    window_days: 28,
    intros_shipped: 12,
    hits_top_3: 5,
    hits_top_10: 9,
    hit_rate_top_3: 0.42,
    hit_rate_top_10: 0.75,
    weekly: [],
    missed: [],
  };
}

/** The body shape `/api/admin/match/eval` forwards on a typed 4xx. */
function routeBody(error: string, dependency: string | null, status = 424) {
  return new Response(JSON.stringify({ error, dependency }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mountWith(response: () => Promise<Response>) {
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (typeof url === "string" && url.startsWith(EVAL_URL_PREFIX)) {
      return response();
    }
    return Promise.reject(new Error(`unexpected fetch: ${String(url)}`));
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<MatchEvalDashboard />);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("<MatchEvalDashboard> — TS-18: a 424 is the caller's venue, named", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("a 424 naming a venue renders THAT venue and a retry control", async () => {
    mountWith(() =>
      Promise.resolve(routeBody("Binance is not responding.", "binance")),
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
    });
    // The venue the WIRE named, not one this component knows about.
    expect(document.body.textContent).toContain("Binance isn't responding");
    // A 424 is recoverable and non-counting, so a retry is honest here.
    expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
  });

  it("a SECOND venue renders too — no exchange is special-cased", async () => {
    mountWith(() =>
      Promise.resolve(routeBody("Bybit is not responding.", "bybit")),
    );
    await waitFor(() => {
      expect(document.body.textContent).toContain("Bybit isn't responding");
    });
  });

  it("a 424 with a MISSING dependency degrades truthfully and renders no `undefined`", async () => {
    // The COMMON case: the flat `VenueTransientHTTPException` 424 that 140.3-06
    // put on the wire carries no `dependency` key at all.
    mountWith(() =>
      Promise.resolve(routeBody("A venue is not responding.", null)),
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
    });
    expect(document.body.textContent).toContain("An exchange isn't responding");
    expect(document.body.textContent).not.toContain("undefined");
    expect(document.body.textContent).not.toContain("null");
  });

  it("the 424 copy never says OUR service is degraded (SEAMUX-04)", async () => {
    mountWith(() =>
      Promise.resolve(routeBody("Binance is not responding.", "binance")),
    );
    await waitFor(() => {
      expect(document.body.textContent).toContain("Binance isn't responding");
    });
    expect(document.body.textContent).not.toContain(BREAKER_SENTENCE);
    expect(document.body.textContent).not.toContain(GENERIC_500);
    expect(document.body.textContent).not.toMatch(
      /analytics service is (temporarily )?(unavailable|degraded|down)/i,
    );
  });

  it("ANTI-REGRESSION: a 500 still renders the route's own generic copy, unchanged", async () => {
    mountWith(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: GENERIC_500 }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    await waitFor(() => {
      expect(screen.getByText(GENERIC_500)).toBeInTheDocument();
    });
    // The 424 arm did not swallow every failure into a venue state.
    expect(document.body.textContent).not.toContain("isn't responding");
  });

  it("ANTI-REGRESSION: a breaker 503 still renders the breaker sentence", async () => {
    mountWith(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: BREAKER_SENTENCE }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    await waitFor(() => {
      expect(screen.getByText(BREAKER_SENTENCE)).toBeInTheDocument();
    });
  });

  it("ANTI-REGRESSION: a 200 still renders the metrics, not an error", async () => {
    mountWith(() =>
      Promise.resolve(
        new Response(JSON.stringify(buildMetrics()), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    await waitFor(() => {
      expect(screen.getByText(/Intros shipped/i)).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: /Retry/i }),
    ).not.toBeInTheDocument();
  });
});

describe("<MatchEvalDashboard> — 170.1.2 D-01: missed intros name their allocator and strategy", () => {
  const ALLOCATOR_ID = "a1b2c3d4-0000-4000-8000-000000000001";
  const STRATEGY_ID = "e5f6a7b8-0000-4000-8000-000000000002";

  function missedPayload(allocator_name: string, strategy_name: string) {
    return {
      ...buildMetrics(),
      missed: [
        {
          allocator_id: ALLOCATOR_ID,
          strategy_id: STRATEGY_ID,
          allocator_name,
          strategy_name,
          created_at: "2026-10-01T00:00:00Z",
          rank_if_any: 7,
          reason: "not_in_top_3",
        },
      ],
    };
  }

  function mountMissed(payload: unknown) {
    mountWith(() =>
      Promise.resolve(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  }

  it("renders the allocator and strategy names the route returned", async () => {
    mountMissed(missedPayload("Jane Allocator", "Alpha"));
    await waitFor(() => {
      expect(screen.getByText("Jane Allocator")).toBeInTheDocument();
    });
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  // Phase 201 plan 20 (D-06, D-11, U-13): the staff-facing hint says "mandate" and the date
  // prints as the helper's `Oct 1, 2026` in a cell that cannot wrap.
  it("names the mandate in the hint and prints the date as 'Oct 1, 2026' in a nowrap cell", async () => {
    mountMissed(missedPayload("Jane Allocator", "Alpha"));
    const stamp = await screen.findByText("Oct 1, 2026");
    expect(stamp.className).toContain("whitespace-nowrap");
    expect(document.body.textContent).toContain("Use this list to tune the mandate or retrain the engine");
    expect(document.body.textContent).not.toMatch(/tune preferences/i);
  });

  it("reads the miss reason as a sentence, never the raw code", async () => {
    mountMissed(missedPayload("Jane Allocator", "Alpha"));
    await waitFor(() => {
      expect(screen.getByText("Ranked below top 3")).toBeInTheDocument();
    });
    expect(document.body.textContent).not.toContain("not_in_top_3");
  });

  it("shows the locked fallbacks as given and never an id fragment", async () => {
    mountMissed(missedPayload("Unknown allocator", "Unnamed strategy"));
    await waitFor(() => {
      expect(screen.getByText("Unknown allocator")).toBeInTheDocument();
    });
    expect(screen.getByText("Unnamed strategy")).toBeInTheDocument();
    // The 8-character id slices this table used to print.
    expect(document.body.textContent).not.toContain(ALLOCATOR_ID.slice(0, 8));
    expect(document.body.textContent).not.toContain(STRATEGY_ID.slice(0, 8));
  });
});

describe("<MatchEvalDashboard> — 201-39 F-11: the weekly table's Week column is a formatted day", () => {
  it("prints the week as 'Oct 5, 2026' in a nowrap cell, never the raw ISO day", async () => {
    mountWith(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            ...buildMetrics(),
            weekly: [
              {
                week_start: "2026-10-05",
                intros: 4,
                hits_top_3: 2,
                hits_top_10: 3,
                hit_rate_top_3: 0.5,
                hit_rate_top_10: 0.75,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    const cell = await screen.findByText("Oct 5, 2026");
    expect(cell.className).toContain("whitespace-nowrap");
    for (const td of Array.from(document.querySelectorAll("td"))) {
      expect(td.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });
});

// Phase 315: the gate read YES on the hit rate alone, so one intro with one hit passed it.
describe("<MatchEvalDashboard> — the graduation gate claims only what it measured", () => {
  async function gateFor(over: Partial<ReturnType<typeof buildMetrics>>) {
    mountWith(() =>
      Promise.resolve(new Response(JSON.stringify({ ...buildMetrics(), ...over }), { status: 200 })),
    );
    return (await screen.findByText("Graduation gate")).parentElement as HTMLElement;
  }

  it("one intro with one hit is not a pass, and the tile shows the progress", async () => {
    const gate = await gateFor({ intros_shipped: 1, hits_top_3: 1, hit_rate_top_3: 1 });
    expect(gate.textContent).toContain("Not yet");
    expect(gate.textContent).toContain("1 of 20 intros");
  });

  it("enough intros below the hit rate is not a pass", async () => {
    const gate = await gateFor({ intros_shipped: 20, hits_top_3: 7, hit_rate_top_3: 0.35 });
    expect(gate.textContent).toContain("Not yet");
  });

  it("20 intros at 40% leaves the conversions to check, which this page cannot count", async () => {
    const gate = await gateFor({ intros_shipped: 20, hits_top_3: 8, hit_rate_top_3: 0.4 });
    expect(gate.textContent).toContain("Check conversions");
    expect(gate.textContent).toContain("5 conversions, not counted here");
  });
});
