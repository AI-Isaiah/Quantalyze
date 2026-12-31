/** @vitest-environment jsdom */
/**
 * Phase 89 Plan 03 — composite branch render pins (SIBLING file).
 *
 * The 874-line `SyncPreviewStep.render.test.tsx` + `SyncPreviewStep.test.ts`
 * are the SC-4 neutrality pins and stay FROZEN/untouched. This sibling adds the
 * composite-only pins:
 *   1. DISCRIMINATOR — composite-ness is a `strategy_keys` membership-count
 *      probe (compositeMemberCount > 0), NEVER `apiKeyId === null` (Pitfall 1).
 *      A REAL UUID `apiKeyId` + memberCount 2 must render the composite waiting
 *      heading, not the single-key one.
 *   2. FAILED BLOCKS + NAMES MEMBER — `computation_status==='failed'` reaches
 *      the composite gate heading, names the offending member from the
 *      server-scrubbed `computation_error`, and offers no primary submit CTA.
 *   3. WARNED PASSES — `complete_with_warnings` is terminal SUCCESS (Pitfall 3):
 *      the composite reaches `passed`, submit is allowed, and onComplete carries
 *      the additive `composite` snapshot payload.
 *   4. NO TRADES ROUTING — the composite terminal path never queries `trades`
 *      and never renders INSUFFICIENT_TRADES copy (Pitfall 1/4).
 *   5. SPARKLINE FALLBACK — a null `sparkline_returns` falls back to the served
 *      `csv_daily_returns` daily_return values (A1; served data, never
 *      recomputed).
 *
 * Mock idioms (chainable pure-stub, column-string discrimination, fake-timer
 * act-flush) mirror the frozen render test verbatim.
 */
import { render, screen, act, fireEvent, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SyncPreviewStep } from "./SyncPreviewStep";
import { trackForQuantsEventClient } from "@/lib/for-quants-analytics";

// Mutable module-level client factory (mirrors the frozen render test).
let currentClientFactory: () => unknown = () => ({
  from: () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      }),
    }),
  }),
});

// Phase 305: the poll reads through the sync-status route; its row still comes from the client double.
vi.mock("@/lib/sync-status", () => import("@/test/helpers/sync-status-double"));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => currentClientFactory(),
}));

vi.mock("@/lib/for-quants-analytics", () => ({
  trackForQuantsEventClient: vi.fn(),
}));

vi.mock("@/components/connect/KeyPermissionBadge", () => ({
  KeyPermissionBadge: () => null,
}));

// --- Fixtures ---------------------------------------------------------------

type PollOutcome =
  | { kind: "row"; status: string | null; error?: string | null }
  | { kind: "supabaseError" }
  | { kind: "throw" };

interface MemberRow {
  api_key_id: string;
  window_start: string;
  window_end: string | null;
  seq: number;
  api_keys: { exchange: string | null; label: string | null } | null;
}

interface CompositeMockOpts {
  memberCount: number;
  members: MemberRow[];
  analyticsRow: Record<string, unknown>;
  series: { date: string; daily_return: number }[];
  config: Record<string, unknown> | null;
  pollOutcome: () => PollOutcome;
  // R2-2 (freshness-skip resume): the freshness probe's computed_at (default a
  // stale year-2000 → NOT fresh → kickoff POST fires) and the SEPARATE
  // data_quality_flags read the freshness-skip path issues to learn composite-
  // ness deterministically (default null → freshness-skip fails CLOSED).
  freshnessComputedAt: string;
  freshnessDqRow: { data_quality_flags: unknown } | null;
}

// 2 members (seq 1-2, deribit); per_key windows with a 2-day interior gap
// (2025-01-06 → 2025-01-07); a ~10-day stitched series.
const DEFAULT_MEMBERS: MemberRow[] = [
  {
    api_key_id: "11111111-1111-4111-8111-111111111111",
    window_start: "2025-01-01",
    window_end: "2025-01-06",
    seq: 1,
    api_keys: { exchange: "deribit", label: "Key A" },
  },
  {
    api_key_id: "22222222-2222-4222-8222-222222222222",
    window_start: "2025-01-08",
    window_end: "2025-01-13",
    seq: 2,
    api_keys: { exchange: "deribit", label: "Key B" },
  },
];

const DEFAULT_SERIES = [
  { date: "2025-01-01", daily_return: 0.01 },
  { date: "2025-01-02", daily_return: -0.02 },
  { date: "2025-01-03", daily_return: 0.015 },
  { date: "2025-01-04", daily_return: 0.005 },
  { date: "2025-01-05", daily_return: -0.01 },
  { date: "2025-01-08", daily_return: 0.02 },
  { date: "2025-01-09", daily_return: -0.005 },
  { date: "2025-01-10", daily_return: 0.03 },
  { date: "2025-01-11", daily_return: -0.015 },
  { date: "2025-01-12", daily_return: 0.01 },
];

const DEFAULT_DQ = {
  per_key: [
    { seq: 1, first_day: "2025-01-01", last_day: "2025-01-05", n_days: 5 },
    { seq: 2, first_day: "2025-01-08", last_day: "2025-01-12", n_days: 5 },
  ],
  gap_spans: [{ start: "2025-01-06", end: "2025-01-07" }],
  gap_day_count: 2,
  overlap_days: [],
  composite: true,
};

function defaultAnalyticsRow(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    cagr: 0.15,
    sharpe: 1.2,
    sortino: 1.5,
    max_drawdown: -0.09,
    volatility: 0.22,
    cumulative_return: 0.34,
    sparkline_returns: [0.01, -0.02, 0.03, 0.01],
    metrics_json_by_basis: { cash_settlement: {} },
    data_quality_flags: DEFAULT_DQ,
    computed_at: "2026-07-01T00:00:00.000Z",
    // 142.2 review FIX 3 — the TRUTHFUL post-phase fixture for a COMPLETED
    // composite stitch. `run_stitch_composite_job` stamps a verdict on its
    // headline write, so a row that reached this arm at all carries one; a
    // fixture without it would model a state the successful path cannot
    // produce. Every case in this file is a completed stitch, which is why it
    // belongs in the shared default rather than in each test.
    //
    // ⚠️ Do NOT "simplify" by removing it. The composite arm now evaluates the
    // same admissibility the admin approve path applies, so dropping this key
    // sends all 23 completed-composite cases down the
    // GATE_SERIES_PROVENANCE_UNVERIFIED arm and they stop testing the passed
    // render at all — they would go green again only by weakening the
    // assertions. The unstamped case has its own dedicated test at the bottom
    // of this file, where the null is the SUBJECT rather than an accident.
    series_completeness: "composite_stitched",
    ...overrides,
  };
}

/**
 * 167.1.2 C3 fix F (SFH-C3R2-X1 sweep) — the composite series read is an id
 * keyset drain now (`drainById`). This fake serves it the way PostgREST does:
 * ids assigned by seed position, the `id > cursor` filter honoured, rows cut
 * to `.limit()` AND to a 1000-row server cap (`max_rows`), whatever the
 * client asked for.
 */
const SERVER_MAX_ROWS = 1000;
function pagedSeries(
  rows: ReadonlyArray<{ date: string; daily_return: number }>,
) {
  const table = rows.map((r, i) => ({ id: i + 1, ...r }));
  let afterId: number | null = null;
  let limitN = Number.POSITIVE_INFINITY;
  const self = {
    eq: () => self,
    gt: (_column: string, value: number) => {
      afterId = value;
      return self;
    },
    order: () => self,
    limit: (n: number) => {
      limitN = n;
      return self;
    },
    then: (resolve: (v: { data: unknown[]; error: null }) => void) =>
      resolve({
        data: table
          .filter((r) => afterId === null || r.id > afterId)
          .slice(0, Math.min(limitN, SERVER_MAX_ROWS)),
        error: null,
      }),
  };
  return self;
}

/**
 * Chainable pure-stub composite client. Discriminates on (table, select-cols):
 *   - freshness probe (`computation_status, computed_at`) → stale complete
 *   - strategy_keys head-count (`select("*", {head})`) → { count: memberCount }
 *   - status poll (`computation_status, computation_error`) → pollOutcome()
 *   - strategy_keys member rows (cols include `api_keys(`) → members
 *   - strategy_analytics heavy (cols include `sparkline_returns`) → analyticsRow
 *   - csv_daily_returns (`date, daily_return`) → series
 *   - strategies (`returns_denominator_config`) → config
 *   - trades → tradesSpy + empty
 *   - unknown → empty
 */
function installCompositeSupabaseMock(opts: Partial<CompositeMockOpts> = {}) {
  const o: CompositeMockOpts = {
    memberCount: 2,
    members: DEFAULT_MEMBERS,
    analyticsRow: defaultAnalyticsRow(),
    series: DEFAULT_SERIES,
    config: { returns_denominator_config: null },
    pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
    freshnessComputedAt: "2000-01-01T00:00:00.000Z",
    freshnessDqRow: null,
    ...opts,
  };

  const tradesSpy = vi.fn();

  const result = (data: unknown, count = 0) => ({
    eq: () => result(data, count),
    neq: () => result(data, count),
    order: () => result(data, count),
    limit: () => result(data, count),
    maybeSingle: () => Promise.resolve({ data, error: null }),
    then: (
      resolve: (v: { data: unknown; count: number; error: null }) => void,
    ) => resolve({ data, count, error: null }),
  });

  const client = {
    from: (table: string) => {
      if (table === "trades") tradesSpy(table);
      return {
        select: (cols: string, selectOpts?: { head?: boolean }) => {
          if (cols === "computation_status, computed_at") {
            // Freshness probe. Default computed_at is stale → NOT fresh →
            // kickoff POST fires; R2-2 tests set a fresh timestamp to exercise
            // the freshness-skip resume path.
            return {
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: {
                      computation_status: "complete",
                      computed_at: o.freshnessComputedAt,
                    },
                    error: null,
                  }),
              }),
            };
          }

          // R2-2: the freshness-skip path's SEPARATE composite-marker read.
          if (cols === "data_quality_flags") {
            return {
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({ data: o.freshnessDqRow, error: null }),
              }),
            };
          }

          if (cols === "computation_status, computation_error") {
            return {
              eq: () => ({
                maybeSingle: () => {
                  const outcome = o.pollOutcome();
                  if (outcome.kind === "throw") {
                    return Promise.reject(new Error("poll exploded"));
                  }
                  if (outcome.kind === "supabaseError") {
                    return Promise.resolve({
                      data: null,
                      error: { message: "permission denied" },
                    });
                  }
                  return Promise.resolve({
                    data: {
                      computation_status: outcome.status,
                      computation_error: outcome.error ?? null,
                    },
                    error: null,
                  });
                },
              }),
            };
          }

          // Membership-count probe: strategy_keys select("*", {head:true}).
          if (table === "strategy_keys" && selectOpts?.head) {
            return result(null, o.memberCount);
          }

          // Member row list (embeds the api_keys metadata).
          if (table === "strategy_keys" && cols.includes("api_keys(")) {
            return result(o.members, 0);
          }

          if (table === "csv_daily_returns" && cols === "id, date, daily_return") {
            return pagedSeries(o.series);
          }

          if (table === "strategies" && cols.includes("returns_denominator_config")) {
            return result(o.config, 0);
          }

          if (table === "strategy_analytics" && cols.includes("sparkline_returns")) {
            return result(o.analyticsRow, 0);
          }

          // trades / anything else — empty/zero.
          return result(null, 0);
        },
      };
    },
  };

  currentClientFactory = () => client;
  return { tradesSpy };
}

const baseProps = {
  strategyId: "composite-strat-1",
  // Pitfall 1: a REAL first-member UUID, NOT null — the composite must still be
  // discriminated by the membership probe.
  apiKeyId: "11111111-1111-4111-8111-111111111111",
  wizardSessionId: "session-1",
  onComplete: vi.fn(),
  onTryAnotherKey: vi.fn(),
};

describe("[89-03] SyncPreviewStep — composite branch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    baseProps.onComplete = vi.fn();
    baseProps.onTryAnotherKey = vi.fn();
    // The composite discriminator is now threaded from the /api/keys/sync
    // kickoff response's `composite` field (server truth), NOT a client
    // strategy_keys count probe. Default the kickoff to a composite 202.
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, accepted: true, status: "syncing", composite: true }),
        { status: 200 },
      ),
    );
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    currentClientFactory = () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      }),
    });
  });

  // Pin 1 — DISCRIMINATOR (Finding-H / Pitfall 1). A UUID apiKeyId + a
  // composite:true kickoff must render the composite waiting heading. An
  // `apiKeyId === null` implementation would render the single-key heading.
  it("discriminates a composite by the server kickoff flag, not the apiKeyId prop", async () => {
    installCompositeSupabaseMock({
      pollOutcome: () => ({ kind: "row", status: "computing" }),
    });

    render(<SyncPreviewStep {...baseProps} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    expect(
      screen.getByRole("heading", {
        name: /stitching your composite track record/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/computing your verified factsheet/i),
    ).not.toBeInTheDocument();
  });

  // Finding-H (HIGH) regression — the discriminator is the SERVER kickoff flag,
  // NOT the fail-open client strategy_keys probe. A composite whose kickoff
  // returned composite:true renders the composite arm EVEN WHEN the client
  // head-count probe would report 0/null (single-key). Against the old
  // probe-based code (memberCount 0 → isComposite false) this renders the
  // single-key heading and FAILS.
  it("[Finding-H] renders the composite arm from the kickoff flag even when the client probe would say single-key", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, accepted: true, status: "syncing", composite: true }),
        { status: 200 },
      ),
    );
    installCompositeSupabaseMock({
      // The (removed) client head-count probe would resolve 0 → single-key.
      memberCount: 0,
      pollOutcome: () => ({ kind: "row", status: "computing" }),
    });

    render(<SyncPreviewStep {...baseProps} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    expect(
      screen.getByRole("heading", {
        name: /stitching your composite track record/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/computing your verified factsheet/i),
    ).not.toBeInTheDocument();
  });

  // Finding-H (sibling) — a composite:false kickoff renders the SINGLE-KEY arm
  // EVEN WHEN member rows exist (the old probe with memberCount 2 → isComposite
  // true → composite heading, which FAILS this assertion). Proves the flag,
  // not the probe, is authoritative in BOTH directions.
  it("[Finding-H] renders the single-key arm from a composite:false kickoff even when member rows exist", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, accepted: true, status: "syncing", composite: false }),
        { status: 200 },
      ),
    );
    installCompositeSupabaseMock({
      // The (removed) client head-count probe would resolve 2 → composite.
      memberCount: 2,
      pollOutcome: () => ({ kind: "row", status: "computing" }),
    });

    render(<SyncPreviewStep {...baseProps} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    expect(
      screen.getByRole("heading", {
        name: /computing your verified factsheet/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/stitching your composite track record/i),
    ).not.toBeInTheDocument();
  });

  // Pin 2 — FAILED BLOCKS SUBMIT AND ROUTES TO THE COMPOSITE GATE.
  //
  // ⚠️ REWRITTEN 2026-08-26 (Phase 162 / HONEST-01, UI-SPEC C-2). This pin used
  // to be "FAILED BLOCKS + NAMES MEMBER", asserting that the envelope named the
  // offending member "from the scrubbed computation_error" — which it did, via
  // the `Details: {computation_error}.` appendix that phase removes.
  //
  // ⛔ THE AFFORDANCE IT PINNED WAS LARGELY FICTIONAL, and that is the reason
  // this rewrite is a correction rather than a loss being waved through. The
  // fixture supplied `"Key 2 (deribit) failed to reconstruct: geo-blocked"` — a
  // friendly, member-naming sentence that NO WRITER PRODUCES. Measured at HEAD,
  // what the composite path actually puts on that column is the operator string
  // from `DispatchResult.error_message`, e.g.
  // `run_stitch_composite_job: ccxt member crawl geo-blocked — <scrubbed ccxt
  // exception>` (analytics-service/services/job_worker.py, the per-member arms).
  // So the slot this pin protected rendered a function name and an exception
  // tail to the user, not a member label. An unrepresentative fixture made a
  // defect read as a feature.
  //
  // ⚠️ Naming the failing MEMBER is still worth doing — it is the one thing a
  // composite failure should say — but it has to come through a structured
  // channel (a member id the envelope can format), not by piping a free-text
  // operator column into user copy. Recorded in deferred-items.md.
  it("blocks submit and routes to the composite gate on computation_status='failed'", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    installCompositeSupabaseMock({
      pollOutcome: () => ({
        kind: "row",
        status: "failed",
        // The REAL shape of this column's value on the composite failure path,
        // post-migration-20261125212222_computation_error_copy_contact_form:
        // curated copy derived from the job's error_kind. Not a member label,
        // and not an exception either.
        error:
          "Analytics could not complete for this strategy, and retrying alone " +
          "will not resolve it. Use the contact form if you need this strategy computed.",
      }),
    });

    // ⚠️ 140.4-11 — THE FIXTURE WAS UNREPRESENTATIVE AND THE ASSERTION WAS
    // WEAKER THAN IT READ. `baseProps` omits `onReviewKeys`, which WizardClient
    // ALWAYS supplies at this call site. Without it the button labelled "Review
    // your keys" actually fired `onTryAnotherKey` → `handleDeleteDraft()`, so
    // this case was pinning a DESTRUCTIVE click wearing a non-destructive
    // label. Supplying the prop makes the fixture match production; the click
    // assertion below makes the case say what its name claims.
    const onReviewKeys = vi.fn();
    render(<SyncPreviewStep {...baseProps} onReviewKeys={onReviewKeys} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    expect(
      screen.getByRole("heading", { name: /we could not verify this composite/i }),
    ).toBeInTheDocument();
    // The envelope is the scripted composite-gate one, and the column value it
    // was handed does NOT appear in it — the C-2 rule, asserted on the branch
    // where the appendix was most load-bearing.
    const envelope = screen.getByTestId("error-envelope");
    expect(envelope.getAttribute("data-error-code")).toBe("GATE_ANALYTICS_FAILED");
    expect(envelope.textContent ?? "").not.toContain("Use the contact form if you need");
    expect(envelope.textContent ?? "").not.toContain("Details:");
    // …and it still gives the user its own account of the state.
    expect(envelope.textContent ?? "").toContain("Analytics computation failed.");
    expect(screen.queryByTestId("wizard-use-this-key")).not.toBeInTheDocument();

    const reviewBtn = screen.getByTestId("wizard-try-another-key");
    expect(reviewBtn).toHaveAccessibleName(/review your keys/i);
    fireEvent.click(reviewBtn);
    expect(onReviewKeys).toHaveBeenCalledTimes(1);
    expect(
      baseProps.onTryAnotherKey,
      "WIZ-03: 'Review your keys' is a pure step transition. If it reaches " +
        "onTryAnotherKey it cascades away every strategy_keys member.",
    ).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  // Pin 3 — WARNED PASSES (Pitfall 3). complete_with_warnings is terminal
  // success: the composite reaches passed, submit is allowed, and onComplete
  // carries the additive composite payload.
  it("reaches passed on complete_with_warnings and emits the composite snapshot", async () => {
    installCompositeSupabaseMock({
      pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
    });

    render(<SyncPreviewStep {...baseProps} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    const primary = screen.getByRole("button", {
      name: /use this composite and continue/i,
    });
    expect(primary).toBeEnabled();

    await act(async () => {
      fireEvent.click(primary);
    });

    expect(baseProps.onComplete).toHaveBeenCalledTimes(1);
    const snap = baseProps.onComplete.mock.calls[0][0];
    expect(snap.composite).toBeTruthy();
    expect(snap.composite.members.length).toBe(2);
    expect(snap.composite.gapDayCount).toBe(2);
    expect(snap.composite.series.length).toBe(DEFAULT_SERIES.length);
    expect(snap.tradeCount).toBe(0);
  });

  // 167.1.2 C3 fix F (SFH-C3R2-X1 sweep). WHY: PostgREST cuts every response
  // to max_rows (1000) whatever `.limit()` asked for, with HTTP 200. The
  // composite series used to be ONE `.limit(20000)` request, so a stitched
  // composite past 1000 days reached the preview with 1000 of them: a wrong
  // csvRowCount and an attribution series missing its newest days. 2500 days,
  // stored newest-first so id order and date order disagree, under the cap.
  it("reads a stitched series past the 1000-row server cap in full, date-ascending", async () => {
    const DAYS = 2500;
    const day = (i: number) =>
      new Date(Date.UTC(2019, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
    const longSeries = Array.from({ length: DAYS }, (_, i) => ({
      date: day(DAYS - 1 - i),
      daily_return: 0.0005 * ((i % 5) - 2),
    }));
    installCompositeSupabaseMock({
      series: longSeries,
      pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
    });

    render(<SyncPreviewStep {...baseProps} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    const primary = screen.getByRole("button", {
      name: /use this composite and continue/i,
    });
    await act(async () => {
      fireEvent.click(primary);
    });

    const snap = baseProps.onComplete.mock.calls[0][0];
    expect(snap.csvRowCount).toBe(DAYS);
    expect(snap.composite.series).toHaveLength(DAYS);
    expect(snap.composite.series[0].date).toBe(day(0));
    expect(snap.composite.series[DAYS - 1].date).toBe(day(DAYS - 1));
    // The drain's cursor column does not leak into the snapshot.
    expect(Object.keys(snap.composite.series[0]).sort()).toEqual([
      "daily_return",
      "date",
    ]);
  });

  // Pin 4 — NO TRADES ROUTING (Pitfall 1/4). Across the full passed lifecycle
  // the trades table is never queried and no INSUFFICIENT_TRADES copy renders.
  it("never queries trades and never renders INSUFFICIENT_TRADES on the composite path", async () => {
    const { tradesSpy } = installCompositeSupabaseMock({
      pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
    });

    render(<SyncPreviewStep {...baseProps} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    expect(
      screen.getByRole("heading", {
        name: /your verified composite factsheet is ready/i,
      }),
    ).toBeInTheDocument();
    expect(tradesSpy).not.toHaveBeenCalled();
    expect(screen.queryByText(/enough trades|trades to verify|INSUFFICIENT_TRADES/i)).not.toBeInTheDocument();
  });

  // Pin 5 — SPARKLINE FALLBACK (A1). A null sparkline_returns falls back to the
  // served csv_daily_returns daily_return values — served data, never recomputed.
  it("falls back to the served series daily_return values when sparkline_returns is null", async () => {
    installCompositeSupabaseMock({
      analyticsRow: defaultAnalyticsRow({ sparkline_returns: null }),
      pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
    });

    render(<SyncPreviewStep {...baseProps} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    const primary = screen.getByRole("button", {
      name: /use this composite and continue/i,
    });
    await act(async () => {
      fireEvent.click(primary);
    });

    const snap = baseProps.onComplete.mock.calls[0][0];
    expect(snap.sparkline).toEqual(DEFAULT_SERIES.map((d) => d.daily_return));
  });

  it("an options composite without stored market values shows no chart and withholds its figures, never the cash ones", async () => {
    const row = defaultAnalyticsRow({ sparkline_returns: null });
    installCompositeSupabaseMock({
      analyticsRow: {
        ...row,
        data_quality_flags: {
          ...(row.data_quality_flags as Record<string, unknown>),
          mtm_gated_reason: "unsmoothed_options_book",
        },
      },
      pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
    });
    render(<SyncPreviewStep {...baseProps} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /use this composite and continue/i }));
    });
    const snap = baseProps.onComplete.mock.calls[0][0];
    expect(snap.sparkline).toBeNull();
    const value = (label: string) => snap.metrics.find((m: { label: string }) => m.label === label).value;
    expect(["CAGR", "Sharpe", "Sortino", "Volatility"].map(value)).toEqual(["\u2014", "\u2014", "\u2014", "\u2014"]);
    expect(snap.figureNote).toContain("stored figures are measured on the cash wallet");
  });

  // R2-2 (freshness-skip resume) — a FRESH (complete <5min) composite resume
  // skips the kickoff POST, so the discriminator comes from the persisted
  // data_quality_flags.composite marker via a SEPARATE read (NOT a re-derive).
  // The composite arm renders and NO /api/keys/sync POST fires.
  it("[R2-2] a fresh composite resume renders the composite arm without re-enqueuing", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, composite: true }), { status: 200 }),
    );
    vi.setSystemTime(new Date("2026-07-10T00:00:00.000Z"));
    installCompositeSupabaseMock({
      // Fresh (0ms old) → freshness-skip path taken.
      freshnessComputedAt: "2026-07-10T00:00:00.000Z",
      freshnessDqRow: { data_quality_flags: { composite: true } },
      pollOutcome: () => ({ kind: "row", status: "computing" }),
    });

    render(<SyncPreviewStep {...baseProps} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(
      screen.getByRole("heading", {
        name: /stitching your composite track record/i,
      }),
    ).toBeInTheDocument();
    // The fresh row is reused — never re-enqueued.
    const syncPosts = fetchSpy.mock.calls.filter((c) =>
      String(c[0]).includes("/api/keys/sync"),
    );
    expect(syncPosts).toHaveLength(0);
  });

  // R2-2 (sibling) — a FRESH single-key resume stays byte-neutral: a present
  // analytics row WITHOUT the composite marker is definitively single-key
  // (NOT fail-closed), the single-key arm renders, and no POST fires.
  it("[R2-2] a fresh single-key resume stays byte-neutral (single-key arm, no POST)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, composite: false }), { status: 200 }),
    );
    vi.setSystemTime(new Date("2026-07-10T00:00:00.000Z"));
    installCompositeSupabaseMock({
      freshnessComputedAt: "2026-07-10T00:00:00.000Z",
      // Present row, NO composite marker → single-key (not fail-closed).
      freshnessDqRow: { data_quality_flags: {} },
      pollOutcome: () => ({ kind: "row", status: "computing" }),
    });

    render(<SyncPreviewStep {...baseProps} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(
      screen.getByRole("heading", {
        name: /computing your verified factsheet/i,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/we could not verify/i)).not.toBeInTheDocument();
    const syncPosts = fetchSpy.mock.calls.filter((c) =>
      String(c[0]).includes("/api/keys/sync"),
    );
    expect(syncPosts).toHaveLength(0);
  });

  // R2-5 (stale-complete race) — a 'complete' status with an EMPTY series (the
  // worker's delete→re-upsert window) must stay in the WAITING state, NOT render
  // an empty attribution table beside stale metrics. Old code passed straight
  // through to the passed render; the guard keeps polling.
  it("[R2-5] renders the waiting state (not an empty table) when complete but series is empty", async () => {
    installCompositeSupabaseMock({
      series: [],
      pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
    });

    render(<SyncPreviewStep {...baseProps} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    expect(
      screen.getByRole("heading", {
        name: /stitching your composite track record/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        name: /your verified composite factsheet is ready/i,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("PER-KEY ATTRIBUTION")).not.toBeInTheDocument();
  });
});

/**
 * Phase 89 Plan 04 — passed-render additions (attribution table, coverage
 * gantt, pre-submit warnings). Same sibling file, new describe. These pins are
 * RED against the 89-03 shell (the placeholder comment, no table/gantt/
 * warnings) and GREEN once 89-04's render lands. The 89-03 pins above stay
 * untouched and green.
 */

// Gantt members supplied DELIBERATELY out of seq order (seq 2 first) so a
// forgotten sort at the render layer is falsifiable. seq 2 has NO label →
// exercises the `Key {seq} · {venue display name}` fallback; seq 1 has a label.
const GANTT_MEMBERS: MemberRow[] = [
  {
    api_key_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    window_start: "2025-01-08",
    window_end: "2025-01-13",
    seq: 2,
    api_keys: { exchange: "deribit", label: null },
  },
  {
    api_key_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    window_start: "2025-01-01",
    window_end: "2025-01-06",
    seq: 1,
    api_keys: { exchange: "bybit", label: "Alpha Key" },
  },
];

// Attribution fixture: two disjoint members whose signed contributions differ
// by basis. Arithmetic Σr: +20.0% / −20.0%. Geometric Π(1+r)−1: +21.0% / −19.0%.
// ⚠️ SEVEN DAYS, NOT FOUR, SINCE 161-07 / WIZERR-09 — and the three added days
// carry a return of EXACTLY ZERO on purpose. The composite arm now applies the
// same 7-day floor the admin approve path applies, so a 4-day composite can no
// longer reach the passed render at all: at four days these fixtures modelled a
// state the product cannot produce, and every assertion below them would have
// been testing a refusal card.
//
// Zero is the return that is neutral in BOTH bases — `+0` under the arithmetic
// Σ and `×1` under the geometric Π — so the member contributions this file
// pins (+20.0% / −20.0% and +21.0% / −19.0%) are byte-identical at 7 days and
// at 4. The lengthening changes reachability and nothing arithmetic.
//
// ⛔ Do NOT "simplify" back to four. The whole describe would go green on a
// refusal envelope while asserting nothing about the attribution table.
const ATTR_SERIES = [
  { date: "2025-01-01", daily_return: 0.1 },
  { date: "2025-01-02", daily_return: 0.1 },
  { date: "2025-01-03", daily_return: -0.1 },
  { date: "2025-01-04", daily_return: -0.1 },
  { date: "2025-01-05", daily_return: 0 },
  { date: "2025-01-06", daily_return: 0 },
  { date: "2025-01-07", daily_return: 0 },
];
// Full-coverage per_key: Σ days == series.length (2 + 5 == 7), which is the
// COUNT half of the reconciliation gate. Member 2 owns the three zero-return
// days appended above, so its contribution is unchanged in both bases.
const ATTR_PERKEY = [
  { seq: 1, first_day: "2025-01-01", last_day: "2025-01-02", n_days: 2 },
  { seq: 2, first_day: "2025-01-03", last_day: "2025-01-07", n_days: 5 },
];
const ATTR_MEMBERS: MemberRow[] = [
  {
    api_key_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    window_start: "2025-01-01",
    window_end: "2025-01-02",
    seq: 1,
    api_keys: { exchange: "deribit", label: "Key A" },
  },
  {
    api_key_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    window_start: "2025-01-03",
    // Half-open, and extended with ATTR_SERIES: member 2 owns 01-03 through
    // 01-07 inclusive.
    window_end: "2025-01-08",
    seq: 2,
    api_keys: { exchange: "deribit", label: "Key B" },
  },
];

describe("[89-04] SyncPreviewStep — composite passed render", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    baseProps.onComplete = vi.fn();
    baseProps.onTryAnotherKey = vi.fn();
    // The composite discriminator is now threaded from the /api/keys/sync
    // kickoff response's `composite` field (server truth), NOT a client
    // strategy_keys count probe. Default the kickoff to a composite 202.
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, accepted: true, status: "syncing", composite: true }),
        { status: 200 },
      ),
    );
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    currentClientFactory = () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      }),
    });
  });

  async function renderPassed(opts: Partial<CompositeMockOpts>) {
    installCompositeSupabaseMock({
      pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
      ...opts,
    });
    render(<SyncPreviewStep {...baseProps} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
  }

  // Pin 1 — GANTT ROWS BY SEQ. The reused CoverageTimeline renders one row per
  // member; rows follow ascending seq even when the mock supplies them out of
  // order (falsifies a forgotten sort). The label / `Key {seq} · {venue display name}`
  // fallback both render.
  it("renders the coverage gantt with one row per member ordered by seq", async () => {
    await renderPassed({ members: GANTT_MEMBERS });

    const body = screen.getByTestId("scenario-coverage-timeline-body");
    const seq1 = within(body).getByText("Alpha Key");
    const seq2 = within(body).getByText("Key 2 · Deribit");
    // seq 1 (Alpha Key) must precede seq 2 in DOM despite the out-of-order mock.
    expect(
      seq1.compareDocumentPosition(seq2) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Exactly one bar per member.
    expect(
      within(body).getAllByTestId(/^coverage-bar-/).length,
    ).toBe(2);
  });

  // D-01 (170.1.2) — a member with no label and no exchange reads
  // "Key {seq} · Other venue", never the lowercase word "unknown".
  it("names a member with no label and no exchange 'Key 1 · Other venue'", async () => {
    await renderPassed({
      members: [
        {
          api_key_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          window_start: "2025-01-01",
          window_end: "2025-01-06",
          seq: 1,
          api_keys: { exchange: null, label: null },
        },
      ],
    });

    const body = screen.getByTestId("scenario-coverage-timeline-body");
    expect(within(body).getByText("Key 1 · Other venue")).toBeInTheDocument();
    expect(within(body).queryByText(/unknown/)).toBeNull();
  });

  // Pin 2 — GAP FROM SERVER (falsifiable). The gaps block renders the server
  // gap_spans VERBATIM; mutating the mock changes the text (the client never
  // recomputes gaps from windows); an empty gap_spans renders no block.
  it("renders coverage gaps verbatim from the server gap_spans (fixture A)", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          ...DEFAULT_DQ,
          gap_spans: [{ start: "2025-09-25", end: "2025-09-26" }],
          gap_day_count: 2,
        },
      }),
    });

    expect(screen.getByText(/Coverage gaps \(2 days total\)/)).toBeInTheDocument();
    expect(
      screen.getByText(/Sep 25, 2025 → Sep 26, 2025 \(2 days\)/),
    ).toBeInTheDocument();
    // Non-blocking: submit stays enabled.
    expect(
      screen.getByRole("button", { name: /use this composite and continue/i }),
    ).toBeEnabled();
  });

  it("tracks the mutated gap_spans mock, proving no client-side gap recompute (fixture B)", async () => {
    // SAME series/windows as fixture A — only the server mask changes. If the
    // client recomputed gaps from member windows, the text could not follow.
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          ...DEFAULT_DQ,
          gap_spans: [{ start: "2025-10-01", end: "2025-10-03" }],
          gap_day_count: 3,
        },
      }),
    });

    expect(screen.getByText(/Coverage gaps \(3 days total\)/)).toBeInTheDocument();
    expect(
      screen.getByText(/Oct 1, 2025 → Oct 3, 2025 \(3 days\)/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/2025-09-25/)).not.toBeInTheDocument();
  });

  it("renders no gaps block when gap_spans is empty (fixture C)", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          ...DEFAULT_DQ,
          gap_spans: [],
          gap_day_count: 0,
        },
      }),
    });

    expect(
      screen.getByRole("heading", {
        name: /your verified composite factsheet is ready/i,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Coverage gaps/)).not.toBeInTheDocument();
  });

  // Pin 3 — DQ CAVEATS (amber). mtm_gated_reason and benchmark_unavailable each
  // render their caveat line; neither flag → no caveat block. Submit stays
  // enabled (warnings never block).
  it("renders the MTM-gated DQ caveat and keeps submit enabled", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          ...DEFAULT_DQ,
          gap_spans: [],
          gap_day_count: 0,
          mtm_gated_reason: "unsmoothed_options_book",
        },
      }),
    });

    expect(
      screen.getByText(
        /Mark-to-market view unavailable — unsmoothed_options_book\. The figures are on the cash-settlement basis\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /use this composite and continue/i }),
    ).toBeEnabled();
  });

  /**
   * Phase 252 WR-01 (founder decision 2026-12-01, quoted in 252-CONTEXT.md: the smoothed segment is
   * withheld, with the sentence, on every surface, and no withheld smoothed figure reaches a
   * browser). WHY: Phase 133 IN-03 had the wizard tell a manager "A Smoothed mark-to-market view is
   * available on the published factsheet." on an options composite with a stored smoothed headline.
   * That is exactly the PROD Quantum Drift shape (reason `unsmoothed_options_book` plus a full
   * smoothed object), and the factsheet and share page now show that segment disabled and withheld.
   * The wizard must not promise a view the published factsheet refuses to show. This fails if the
   * sentence comes back for that shape.
   */
  it("WR-01: an options composite with a stored smoothed headline gets NO 'available on the published factsheet' sentence", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        metrics_json_by_basis: {
          cash_settlement: {},
          // A FULL smoothed headline (all seven server keys + finite
          // cumulative_return) — the same hasBasisHeadline gate the factsheet
          // surfaces trust. Server truth, never derived from the gated reason.
          smoothed_mtm: {
            cumulative_return: 0.3,
            volatility: 0.2,
            max_drawdown: -0.1,
            cagr: 0.4,
            sharpe: 1.5,
            sortino: 2.0,
            calmar: 1.1,
          },
        },
        data_quality_flags: {
          ...DEFAULT_DQ,
          gap_spans: [],
          gap_day_count: 0,
          mtm_gated_reason: "unsmoothed_options_book",
        },
      }),
    });

    // The existing MTM copy stays byte-identical…
    expect(
      screen.getByText(
        /Mark-to-market view unavailable — unsmoothed_options_book\. The figures are on the cash-settlement basis\./,
      ),
    ).toBeInTheDocument();
    // …and no promise of a smoothed view, because the factsheet withholds it.
    expect(
      screen.queryByText(/Smoothed mark-to-market view is available/),
    ).not.toBeInTheDocument();
  });

  it("IN-03: NO persisted smoothed headline → the MTM caveat carries NO smoothed addendum (no invented availability)", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          ...DEFAULT_DQ,
          gap_spans: [],
          gap_day_count: 0,
          mtm_gated_reason: "unsmoothed_options_book",
        },
      }),
    });

    expect(
      screen.getByText(/Mark-to-market view unavailable — unsmoothed_options_book/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Smoothed mark-to-market view is available/),
    ).not.toBeInTheDocument();
  });

  it("renders the benchmark-unavailable DQ caveat", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          ...DEFAULT_DQ,
          gap_spans: [],
          gap_day_count: 0,
          benchmark_unavailable: true,
          benchmark_note: "no overlapping benchmark data",
        },
      }),
    });

    expect(
      screen.getByText(/Benchmark overlay unavailable for this period\./),
    ).toBeInTheDocument();
  });

  /**
   * 194.2 D-01 (194-WIZARD-HARD04-RAW-GAP, UI-SPEC S1 wizard rule). WHY: the server's raw
   * `insufficient_window` flag is "elapsed days under 90", which is NOT D-15's gate (crypto
   * covered days >= 90, non-crypto observations >= 60). The wizard used to print a hard-coded amber
   * "Short track record" sentence from the raw flag while the preview tiles and `figureNote` read
   * D-15, so the page could say two different things about one record. D-15's `figureNote` is now the
   * one short-record statement, and the raw flag counts toward no caveat. These fixtures carry the
   * record scalars the composite arm judges (`series_start`, `series_end`, `record_observations`;
   * no asset class is served, so the record is non-crypto and observations decide).
   */
  const SHORT_TRACK_SENTENCE = /Short track record|computed on an insufficient window|may not be meaningful/;
  const noGaps = { gap_spans: [], gap_day_count: 0 };

  it("raw insufficient_window true on a record that clears D-15, no other caveat: no Data quality box, no short-record sentence, no figureNote", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        series_start: "2024-01-01",
        series_end: "2025-12-31",
        headline_since: null,
        record_observations: 700,
        data_quality_flags: { ...DEFAULT_DQ, ...noGaps, insufficient_window: true },
      }),
    });

    expect(
      screen.getByRole("heading", { name: /your verified composite factsheet is ready/i }),
    ).toBeInTheDocument();
    // The box must not open EMPTY: the raw flag was the only caveat and it feeds nothing now.
    expect(screen.queryByText(/Data quality/)).not.toBeInTheDocument();
    expect(screen.queryByText(/BEFORE YOU SUBMIT/)).not.toBeInTheDocument();
    expect(screen.queryByText(SHORT_TRACK_SENTENCE)).not.toBeInTheDocument();
    expect(screen.queryByTestId("factsheet-preview-figure-note")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /use this composite and continue/i })).toBeEnabled();
  });

  it("raw insufficient_window false on a record under D-15: the muted figureNote is the one statement and the deleted sentence never appears", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        series_start: "2025-01-01",
        series_end: "2025-01-20",
        headline_since: null,
        record_observations: 20,
        data_quality_flags: { ...DEFAULT_DQ, ...noGaps, insufficient_window: false },
      }),
    });

    const notes = screen.getAllByTestId("factsheet-preview-figure-note");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe(
      "Annualized figures appear once the record reaches 60 trading days. This record has 20 trading days.",
    );
    expect(screen.queryByText(SHORT_TRACK_SENTENCE)).not.toBeInTheDocument();
    expect(screen.queryByText(/Data quality/)).not.toBeInTheDocument();
  });

  it("raw insufficient_window true beside another real caveat: the Data quality box lists that caveat only", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        series_start: "2024-01-01",
        series_end: "2025-12-31",
        headline_since: null,
        record_observations: 700,
        data_quality_flags: {
          ...DEFAULT_DQ,
          ...noGaps,
          insufficient_window: true,
          benchmark_unavailable: true,
          benchmark_note: "no overlapping benchmark data",
        },
      }),
    });

    expect(screen.getByText(/Data quality/)).toBeInTheDocument();
    expect(screen.getByText(/Benchmark overlay unavailable for this period\./)).toBeInTheDocument();
    expect(screen.queryByText(SHORT_TRACK_SENTENCE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /use this composite and continue/i })).toBeEnabled();
  });

  it("renders the degraded-member DQ caveat (HARD-05)", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          ...DEFAULT_DQ,
          gap_spans: [],
          gap_day_count: 0,
          degraded_members: [
            { seq: 2, venue: "bybit", reason: "venue_reconstruction_unavailable" },
          ],
        },
      }),
    });

    expect(
      screen.getByText(/Key 2 \(Bybit\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/data is excluded from this composite/),
    ).toBeInTheDocument();
    // Warnings never block — submit stays enabled.
    expect(
      screen.getByRole("button", { name: /use this composite and continue/i }),
    ).toBeEnabled();
  });

  it("renders the degraded-member caveat as the ONLY caveat (hasDqCaveat OR extended)", async () => {
    // No mtm/benchmark/insufficient flags — the amber Data quality block appears
    // solely because degraded_members is present.
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          ...DEFAULT_DQ,
          gap_spans: [],
          gap_day_count: 0,
          degraded_members: [
            { seq: 3, venue: "okx", reason: "venue_reconstruction_unavailable" },
          ],
        },
      }),
    });

    expect(screen.getByText(/Data quality/)).toBeInTheDocument();
    expect(screen.getByText(/Key 3 \(OKX\)/)).toBeInTheDocument();
  });

  it("strict-coerces malformed degraded_members to nothing (T-93-03-02)", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          ...DEFAULT_DQ,
          gap_spans: [],
          gap_day_count: 0,
          degraded_members: "bybit" as unknown, // malformed (not an array of objects)
        },
      }),
    });
    expect(
      screen.queryByText(/data is excluded from this composite/),
    ).not.toBeInTheDocument();
  });

  it("renders no DQ caveat block when neither flag is set", async () => {
    await renderPassed({
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: { ...DEFAULT_DQ, gap_spans: [], gap_day_count: 0 },
      }),
    });

    expect(
      screen.getByRole("heading", {
        name: /your verified composite factsheet is ready/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Mark-to-market view unavailable/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Benchmark overlay unavailable/),
    ).not.toBeInTheDocument();
    // HARD-04: the insufficient-window caveat must NOT render when the flag is absent.
    expect(
      screen.queryByText(/annualized metrics are computed on an insufficient window/),
    ).not.toBeInTheDocument();
    // HARD-05: the degraded-member caveat must NOT render when the flag is absent.
    expect(
      screen.queryByText(/data is excluded from this composite/),
    ).not.toBeInTheDocument();
  });

  // Pin 4 — ATTRIBUTION TABLE (both basis directions). Arithmetic config
  // (cumulative_method "simple") → signed Σr cells; null config → geometric
  // Π(1+r)−1 cells. A hardcoded basis in EITHER direction fails one of these.
  it("renders arithmetic signed-Σr contributions when the config is cumulative_method 'simple'", async () => {
    await renderPassed({
      members: ATTR_MEMBERS,
      series: ATTR_SERIES,
      analyticsRow: defaultAnalyticsRow({
        // R2-4: arithmetic Σ of member contributions (+0.2, −0.2) = 0, so the
        // server cumulative_return must be 0 for the value identity to hold.
        cumulative_return: 0,
        data_quality_flags: { per_key: ATTR_PERKEY, gap_spans: [], gap_day_count: 0 },
      }),
      config: { returns_denominator_config: { cumulative_method: "simple" } },
    });

    expect(screen.getByText("+20.0%")).toBeInTheDocument();
    const negative = screen.getByText("−20.0%");
    expect(negative).toBeInTheDocument();
    expect(negative.className).toContain("text-negative");
    // Data-window column shows per_key ACTUAL inclusive days; Days shows n_days.
    // F-11 / D-11 / UI-SPEC Interaction contract 5 / R3-01 item 5 / plan
    // 201-38: the window cell prints through `formatDay`, never the raw ISO.
    const windowCell = screen.getByText("Jan 1, 2025 – Jan 2, 2025");
    expect(windowCell).toBeInTheDocument();
    expect(windowCell.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    // UI-SPEC "Wider date cells": a date-bearing table cell never wraps.
    expect(windowCell.className).toContain("whitespace-nowrap");
    // Reconciliation caption in the arithmetic (sum) direction.
    expect(
      screen.getByText(/Contributions sum to the composite cumulative return\./),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Contributions compound to/),
    ).not.toBeInTheDocument();
  });

  it("renders geometric compounded contributions when the config is null", async () => {
    await renderPassed({
      members: ATTR_MEMBERS,
      series: ATTR_SERIES,
      analyticsRow: defaultAnalyticsRow({
        // R2-4: geometric Π(1+c)−1 = (1.21)(0.81)−1 = −0.0199, so the server
        // cumulative_return must match for the value identity to hold.
        cumulative_return: -0.0199,
        data_quality_flags: { per_key: ATTR_PERKEY, gap_spans: [], gap_day_count: 0 },
      }),
      config: { returns_denominator_config: null },
    });

    expect(screen.getByText("+21.0%")).toBeInTheDocument();
    expect(screen.getByText("−19.0%")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Contributions compound to the composite cumulative return\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Contributions sum to/)).not.toBeInTheDocument();
  });

  // Pin 5 — CAPTION SUPPRESSION (fail-safe honesty). When the per_key windows
  // cover only PART of the series (Σ member days < series.length) the table
  // still renders but claims NO reconciliation caption.
  it("suppresses the reconciliation caption when member days do not cover the series", async () => {
    await renderPassed({
      members: ATTR_MEMBERS,
      series: ATTR_SERIES,
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          // seq 1 covers only 01-01, seq 2 only 01-04 → Σ days 2 < series 7.
          per_key: [
            { seq: 1, first_day: "2025-01-01", last_day: "2025-01-01", n_days: 1 },
            { seq: 2, first_day: "2025-01-04", last_day: "2025-01-04", n_days: 1 },
          ],
          gap_spans: [],
          gap_day_count: 0,
        },
      }),
      config: { returns_denominator_config: { cumulative_method: "simple" } },
    });

    // Table still renders (eyebrow present)…
    expect(screen.getByText("PER-KEY ATTRIBUTION")).toBeInTheDocument();
    // …but no reconciliation claim in either basis direction.
    expect(screen.queryByText(/Contributions sum to/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Contributions compound to/)).not.toBeInTheDocument();
  });

  // R2-4 — VALUE IDENTITY (not just a count match). Full coverage (Σ member
  // days == series.length) satisfies the count gate, but if the attribution does
  // NOT reconstitute the server cumulative_return (corrupted per_key / truncated
  // series) the caption must be SUPPRESSED. Old count-only code shows it → fails.
  it("[R2-4] suppresses the caption when attribution does not reconstitute cumulative_return", async () => {
    await renderPassed({
      members: ATTR_MEMBERS,
      series: ATTR_SERIES,
      analyticsRow: defaultAnalyticsRow({
        // Full coverage (Σ days 7 == series 7) but a cumulative_return that
        // matches NEITHER the arithmetic Σ (0) NOR the geometric Π−1 (−0.0199).
        cumulative_return: 0.5,
        data_quality_flags: { per_key: ATTR_PERKEY, gap_spans: [], gap_day_count: 0 },
      }),
      config: { returns_denominator_config: { cumulative_method: "simple" } },
    });

    // Table renders…
    expect(screen.getByText("PER-KEY ATTRIBUTION")).toBeInTheDocument();
    // …but the false reconciliation claim is withheld.
    expect(screen.queryByText(/Contributions sum to/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Contributions compound to/)).not.toBeInTheDocument();
  });

  // R2-3 — GANTT OFF-BY-ONE. The declared window_end is HALF-OPEN; the gantt's
  // inclusive `last` must be window_end − 1 day so ADJACENT disjoint members
  // (member1.window_end === member2.window_start) do NOT overlap. Old code drew
  // member1 THROUGH member2's first owned day.
  it("[R2-3] draws adjacent member bars with no overlap (half-open end → inclusive last)", async () => {
    const ADJACENT_MEMBERS: MemberRow[] = [
      {
        api_key_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        window_start: "2025-01-01",
        window_end: "2025-01-08", // half-open; member 2 starts here
        seq: 1,
        api_keys: { exchange: "deribit", label: "Key A" },
      },
      {
        api_key_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        window_start: "2025-01-08",
        window_end: "2025-01-13",
        seq: 2,
        api_keys: { exchange: "deribit", label: "Key B" },
      },
    ];
    await renderPassed({ members: ADJACENT_MEMBERS });

    // Member 1's inclusive last day is 2025-01-07 (window_end 01-08 − 1), NOT
    // 01-08 — so it does not reach member 2's first owned day (01-08).
    expect(
      screen.getByRole("img", {
        name: "Key A: covers Jan\u00a01,\u00a02025 – Jan\u00a07,\u00a02025, in blend",
      }),
    ).toBeInTheDocument();
    // Member 2: window_end 01-13 → inclusive 01-12.
    expect(
      screen.getByRole("img", {
        name: "Key B: covers Jan\u00a08,\u00a02025 – Jan\u00a012,\u00a02025, in blend",
      }),
    ).toBeInTheDocument();
    // The old half-open pass-through (member 1 through 01-08) must be gone.
    expect(
      screen.queryByRole("img", {
        name: /Key A: covers Jan\u00a01,\u00a02025 – Jan\u00a08,\u00a02025/,
      }),
    ).not.toBeInTheDocument();
  });

  // F-11 / D-11 / UI-SPEC Interaction contract 5 / R3-01 item 5 / plan 201-38:
  // the success paragraph names the stitched range through `formatDay`. It had
  // no test before this arm. Fixture per_key: 2025-01-01 .. 2025-01-12.
  it("[201-38] the success paragraph reads the range in the helper's form", async () => {
    await renderPassed({});
    const para = screen.getByText(/stitched into one\s+continuous track record/);
    expect(para.textContent).toContain(
      "continuous track record, Jan\u00a01,\u00a02025 – Jan\u00a012,\u00a02025.",
    );
    expect(para.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

/**
 * Phase 93 Plan 02 — HARD-02 Task 2: the Data-window column must render a
 * member's ENTERED (declared) window even when reconstructed per_key coverage is
 * absent (first_day/last_day null, n_days 0). A zero-coverage member previously
 * rendered "—" in the Data window column — a reconstructed n_days=0 masquerading
 * as a missing window. The three-tier fallback shows the DECLARED strategy_keys
 * window (Tier 2) while leaving the Days column (coverage) honest.
 *
 * Test 1 is RED against the pre-fix code (the window cell renders "—"); Tests 2
 * and 3 pin the unchanged actual-coverage path and the bounded-declared-end path.
 */
// Single seq=1 member with a DECLARED open-ended window but ZERO reconstructed
// coverage (the Branch-A symptom). The interior series is present but falls
// entirely outside the (empty) per_key window, so the attribution row is
// days:0 / contribution:null.
const DECLARED_FALLBACK_MEMBERS: MemberRow[] = [
  {
    api_key_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    window_start: "2025-08-03",
    window_end: null,
    seq: 1,
    api_keys: { exchange: "deribit", label: "Key A" },
  },
];
// ⚠️ SEVEN DAYS, NOT TWO, SINCE 161-07 / WIZERR-09 — same reason as
// ATTR_SERIES above: the composite arm applies the 7-day floor now, so a
// 2-day series renders a refusal card and this describe's declared-window
// assertions would never be reached. What these tests are ABOUT is the
// data-window column's tier selection, which reads `per_key` and the declared
// `strategy_keys` window — never the series values — so the added days change
// the fixture's reachability and nothing it measures.
const DECLARED_FALLBACK_SERIES = [
  { date: "2025-08-05", daily_return: 0.01 },
  { date: "2025-08-06", daily_return: -0.02 },
  { date: "2025-08-07", daily_return: 0.005 },
  { date: "2025-08-08", daily_return: -0.004 },
  { date: "2025-08-09", daily_return: 0.002 },
  { date: "2025-08-10", daily_return: -0.001 },
  { date: "2025-08-11", daily_return: 0.003 },
];

describe("[93-02] SyncPreviewStep — declared-window fallback (HARD-02)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    baseProps.onComplete = vi.fn();
    baseProps.onTryAnotherKey = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, accepted: true, status: "syncing", composite: true }),
        { status: 200 },
      ),
    );
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    currentClientFactory = () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      }),
    });
  });

  async function renderPassed(opts: Partial<CompositeMockOpts>) {
    installCompositeSupabaseMock({
      pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
      ...opts,
    });
    render(<SyncPreviewStep {...baseProps} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
  }

  // Test 1 (the symptom) — a member with a DECLARED window but null/0 per_key
  // coverage renders its entered window (Tier 2), NOT "—". Days stays 0 (honest
  // coverage). RED against pre-fix code (renders "—").
  it("renders the declared open-ended window (not '—') when per_key coverage is absent", async () => {
    await renderPassed({
      members: DECLARED_FALLBACK_MEMBERS,
      series: DECLARED_FALLBACK_SERIES,
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          per_key: [{ seq: 1, first_day: null, last_day: null, n_days: 0 }],
          gap_spans: [],
          gap_day_count: 0,
        },
      }),
    });

    // Tier 2: declared strategy_keys window; open-ended → "live".
    // F-11 / plan 201-38 (T-201-54): the start prints through `formatDay`; the
    // word "live" stays OUTSIDE the helper call, because formatDay(null) would
    // print an em dash and a still-live key would read as having no window.
    // (The gantt's union endpoint labels stay ISO, D-21, so the negative ISO
    // assertion is scoped to the window cell.)
    const liveCell = screen.getByText("Aug 3, 2025 – live");
    expect(liveCell).toBeInTheDocument();
    expect(liveCell.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    // Days column stays coverage-honest.
    const daysCell = screen.getByText("Aug 3, 2025 – live").closest("tr");
    expect(daysCell).not.toBeNull();
    expect(within(daysCell as HTMLElement).getByText("0")).toBeInTheDocument();
  });

  // Test 2 (regression) — actual reconstructed coverage still wins when present
  // (Tier 1 unchanged: pk.first_day/last_day).
  it("renders actual per_key coverage when present (declared window not consulted)", async () => {
    await renderPassed({
      members: [
        {
          api_key_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          window_start: "2025-08-03",
          window_end: null,
          seq: 1,
          api_keys: { exchange: "deribit", label: "Key A" },
        },
      ],
      // Seven days (161-07 / WIZERR-09 floor). The endpoints are what matter —
      // the per_key row below still reports the reconstructed coverage this
      // test is about, and the Tier-1 window text is read from THAT, not from
      // the series.
      series: [
        { date: "2025-08-03", daily_return: 0.01 },
        { date: "2025-08-04", daily_return: 0.002 },
        { date: "2025-08-05", daily_return: -0.003 },
        { date: "2025-08-06", daily_return: 0.001 },
        { date: "2025-09-22", daily_return: -0.002 },
        { date: "2025-09-23", daily_return: 0.004 },
        { date: "2025-09-24", daily_return: -0.02 },
      ],
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          per_key: [
            { seq: 1, first_day: "2025-08-03", last_day: "2025-09-24", n_days: 7 },
          ],
          gap_spans: [],
          gap_day_count: 0,
        },
      }),
    });

    const pkCell = screen.getByText("Aug 3, 2025 – Sep 24, 2025");
    expect(pkCell).toBeInTheDocument();
    expect(pkCell.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(screen.queryByText("Aug 3, 2025 – live")).not.toBeInTheDocument();
  });

  // Test 3 (bounded declared end) — declared windowStart + windowEnd with absent
  // coverage renders the bounded declared window.
  it("renders the declared bounded window when per_key coverage is absent", async () => {
    await renderPassed({
      members: [
        {
          api_key_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          window_start: "2025-08-03",
          window_end: "2025-09-30",
          seq: 1,
          api_keys: { exchange: "deribit", label: "Key A" },
        },
      ],
      series: DECLARED_FALLBACK_SERIES,
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          per_key: [{ seq: 1, first_day: null, last_day: null, n_days: 0 }],
          gap_spans: [],
          gap_day_count: 0,
        },
      }),
    });

    const boundedCell = screen.getByText("Aug 3, 2025 – Sep 30, 2025");
    expect(boundedCell).toBeInTheDocument();
    expect(boundedCell.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  // Plan 201-38 — tier 3 is unchanged: a member with no entered window and no
  // reconstructed coverage still reads an em dash in the window cell.
  it("still renders an em dash when no window was ever entered (tier 3)", async () => {
    await renderPassed({
      members: [
        {
          api_key_id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
          // An empty declared start is the "no window was ever entered" state
          // the tier-3 branch guards (`member?.windowStart` falsy).
          window_start: "",
          window_end: null,
          seq: 1,
          api_keys: { exchange: "deribit", label: "Key A" },
        },
      ],
      series: DECLARED_FALLBACK_SERIES,
      analyticsRow: defaultAnalyticsRow({
        data_quality_flags: {
          per_key: [{ seq: 1, first_day: null, last_day: null, n_days: 0 }],
          gap_spans: [],
          gap_day_count: 0,
        },
      }),
    });

    const row = screen.getByText("Key A").closest("tr");
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement).getAllByRole("cell");
    expect(cells[2].textContent).toBe("—");
  });
});

// ══════════════════════════════════════════════════════════════════════════
// 142.2 CODE REVIEW — FIX 3: THE COMPOSITE ARM SHOWED A PREVIEW THE ADMIN
// PATH WOULD REFUSE.
//
// The composite arm reached `setPhase("passed")` without evaluating ANY
// admissibility. That was harmless while the admin approve path admitted
// composites on the `!input.apiKeyId` term this phase DELETED: keylessness
// alone let them through on both sides, so preview and publish agreed by
// accident. Admission now requires a POSITIVE `series_completeness` verdict,
// which this arm never read — so a composite on an unstamped row (a legacy
// composite, or a stitch that took the failure arm, which deliberately OMITS
// the column so a prior verdict survives) saw "passed", submitted, and was
// then refused at publish.
//
// A preview that promises what publish will refuse is worse than either side
// refusing: the user completes the whole wizard before finding out.
//
// ⚠️ THE PAIR IS THE TEST. Either case alone is satisfiable by a wrong
// implementation — "always refuse" passes the first, "never check" (i.e. the
// pre-fix code) passes the second. Only both together pin the predicate.
// ══════════════════════════════════════════════════════════════════════════

describe("[142.2 FIX 3] SyncPreviewStep — composite preview agrees with the publish gate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    baseProps.onComplete = vi.fn();
    baseProps.onTryAnotherKey = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, accepted: true, status: "syncing", composite: true }),
        { status: 200 },
      ),
    );
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    currentClientFactory = () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      }),
    });
  });

  async function renderComposite(opts: Partial<CompositeMockOpts>) {
    installCompositeSupabaseMock({
      pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
      ...opts,
    });
    render(<SyncPreviewStep {...baseProps} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
  }

  it("REFUSES a composite whose stitch never stamped a verdict, instead of previewing it as passed", async () => {
    // NULL is the state of a legacy composite and of any stitch that took the
    // failure arm. The admin approve path refuses it; before FIX 3 this arm
    // showed a full factsheet preview and a "Use this key" button.
    //
    // Fails without the fix: the pre-fix arm reaches setPhase("passed") and
    // renders the preview, so `error-envelope` is absent.
    await renderComposite({
      analyticsRow: defaultAnalyticsRow({ series_completeness: null }),
    });

    const envelope = screen.getByTestId("error-envelope");
    expect(envelope.getAttribute("data-error-code")).toBe(
      "GATE_SERIES_PROVENANCE_UNVERIFIED",
    );

    // The ORIGINAL INTENT of this arm is preserved: a composite must never be
    // false-failed for having zero fills. It was refused for its missing
    // verdict, NOT for its trade count.
    expect(screen.queryByText(/minimum of 5 trades/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/only 0 trade/i)).not.toBeInTheDocument();

    // …and the remedy offered is non-destructive. `onTryAnotherKey` fires
    // handleDeleteDraft(), which would destroy the draft and every
    // strategy_keys member under a composite — the worst possible answer to
    // "we could not read your stitch's verdict".
    expect(
      screen.queryByTestId("wizard-try-another-key"),
    ).not.toBeInTheDocument();
    expect(baseProps.onTryAnotherKey).not.toHaveBeenCalled();
    expect(screen.getByTestId("wizard-back-to-strategies")).toBeInTheDocument();
  });

  it("still PASSES a properly stitched composite — the fix must not refuse the healthy case", async () => {
    // The anti-over-refusal half. `composite_stitched` is what
    // run_stitch_composite_job stamps on a successful headline write, and it is
    // in the gate's allow-list, so preview and publish both admit it.
    //
    // Without this, "refuse every composite" would satisfy the test above and
    // make composites permanently un-previewable.
    await renderComposite({
      analyticsRow: defaultAnalyticsRow({
        series_completeness: "composite_stitched",
      }),
    });

    expect(screen.queryByTestId("error-envelope")).not.toBeInTheDocument();
  });

  it("REFUSES a composite whose verdict the gate examined and refused, and names that cause", async () => {
    // FIX 2 downgrades a composite to `sampled_gapped` when any member carried a
    // MEASURED coverage hole. That verdict is not in the allow-list, so the
    // admin path refuses it — and this arm must agree rather than previewing a
    // known-holed track record as passed. Pins that the arm evaluates the
    // ALLOW-LIST and not merely "is the column non-null".
    //
    // 212 / SC1: the refusal is now the examined-and-refused envelope, not the
    // provenance sentence. "Nothing recorded how this was built" is false of a
    // series whose builder recorded `sampled_gapped`.
    await renderComposite({
      analyticsRow: defaultAnalyticsRow({
        series_completeness: "sampled_gapped",
      }),
    });

    const envelope = screen.getByTestId("error-envelope");
    expect(envelope.getAttribute("data-error-code")).toBe(
      "GATE_SERIES_EXAMINED_REFUSED",
    );
  });

  // ── 212 / SC1: EVERY VERDICT CLASS, THE REMEDY CONTROL AND THE TELEMETRY ──
  //
  // ⚠️ THE CASES ARE ONE TEST. "Always say examined" satisfies the two examined
  // rows; "always say provenance" (the pre-212 arm) satisfies the null and
  // unknown rows. Only both pin the discrimination. Every verdict string is
  // hand-typed here, never read from the gate's map, so widening the map
  // without editing this file fails a row instead of following it silently.
  describe("[212-02 / SC1] the composite names the real cause", () => {
    beforeEach(() => {
      vi.mocked(trackForQuantsEventClient).mockClear();
    });

    /** Last `wizard_error` analytics code, read off the call log, not the DOM. */
    function lastTrackedWizardErrorCode(): string | undefined {
      const calls = vi
        .mocked(trackForQuantsEventClient)
        .mock.calls.filter((c) => c[0] === "wizard_error");
      return calls[calls.length - 1]?.[1]?.code as string | undefined;
    }

    async function renderWithVerdict(
      verdict: string,
      onReviewKeys: () => void,
    ) {
      installCompositeSupabaseMock({
        pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
        analyticsRow: defaultAnalyticsRow({ series_completeness: verdict }),
      });
      render(<SyncPreviewStep {...baseProps} onReviewKeys={onReviewKeys} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000);
      });
    }

    it("fill_derived_unproven renders GATE_SERIES_EXAMINED_REFUSED (unreachable from today's stitch, mapped fail-closed)", async () => {
      await renderWithVerdict("fill_derived_unproven", vi.fn());
      expect(
        screen.getByTestId("error-envelope").getAttribute("data-error-code"),
      ).toBe("GATE_SERIES_EXAMINED_REFUSED");
    });

    it("a verdict this build has never heard of keeps the provenance refusal AND its kickoff Retry", async () => {
      // The over-refusal control. An unknown string must fall to the generic,
      // fail-closed refusal, whose remedy (re-run the sync) is the one that can
      // change an unstamped or unrecognised verdict.
      await renderWithVerdict("some_future_verdict", vi.fn());
      expect(
        screen.getByTestId("error-envelope").getAttribute("data-error-code"),
      ).toBe("GATE_SERIES_PROVENANCE_UNVERIFIED");
      expect(lastTrackedWizardErrorCode()).toBe(
        "GATE_SERIES_PROVENANCE_UNVERIFIED",
      );
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it.each(["sampled_gapped", "fill_derived_unproven"])(
      "%s: telemetry equals the rendered code, no kickoff Retry, and Review your keys is a pure step transition",
      async (verdict) => {
        const onReviewKeys = vi.fn();
        await renderWithVerdict(verdict, onReviewKeys);

        const rendered = screen
          .getByTestId("error-envelope")
          .getAttribute("data-error-code");
        expect(rendered).toBe("GATE_SERIES_EXAMINED_REFUSED");
        // Two channels, one value: the analytics payload cannot diverge from
        // what the user was shown.
        expect(lastTrackedWizardErrorCode()).toBe(rendered);

        // A Retry re-runs the kickoff and re-reads the SAME verdict. It must
        // not be offered as a remedy for a refusal it cannot change.
        expect(
          screen.queryByRole("button", { name: "Retry" }),
        ).not.toBeInTheDocument();

        const reviewBtn = screen.getByTestId("wizard-try-another-key");
        expect(reviewBtn).toHaveAccessibleName(/review your keys/i);
        fireEvent.click(reviewBtn);
        expect(onReviewKeys).toHaveBeenCalledTimes(1);
        expect(
          baseProps.onTryAnotherKey,
          "'Review your keys' must not reach onTryAnotherKey.",
        ).not.toHaveBeenCalled();
      },
    );
  });
});

// ══════════════════════════════════════════════════════════════════════════
// 161-07 / WIZERR-09 — THE 7-DAY FLOOR, ON THE COMPOSITE ARM, WITH COPY.
//
// The arm carried a comment saying the admin approve path "also applies a
// 7-row CSV floor that this arm still does not", booked as pre-existing rather
// than fixed. So a composite whose stitch produced 1..6 days previewed as
// PASSED here and was refused at publish — the same preview-promises-what-
// publish-refuses defect FIX 3 closed for the verdict, left open for the count.
//
// ⚠️ THE FLOOR AND ITS COPY ARE ONE COMMIT. `gateFailureToWizardError` answered
// `INSUFFICIENT_CSV_HISTORY` with `UNKNOWN` under a comment asserting the code
// could never reach the wizard. Landing the floor first would have shipped a
// real gate refusal explained by the generic unknown-error sentence — strictly
// worse than the un-floored arm, because the user would be stopped AND told
// nothing. Both halves are in the commit that introduced this describe.
//
// ⚠️ THE THREE CASES ARE ONE TEST. "Always refuse" satisfies the 6-day case;
// "never check" (the pre-fix arm) satisfies the 7-day case; and the third case
// is what pins the EVALUATION ORDER — an inadmissible verdict must still be
// answered by the verdict arm, not stolen by the new count arm, because the
// admin path evaluates the floor INSIDE the admitted branch and the two must
// give the same answer to the same strategy.
//
// 0 is deliberately absent: the R2-5 repoll guard returns before this point on
// an empty series, so the reachable failing range is 1..6. A case at 0 would
// pin the repoll, not the floor.
// ══════════════════════════════════════════════════════════════════════════

describe("[161-07 / WIZERR-09] the composite arm applies the 7-day floor the publish gate applies", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    baseProps.onComplete = vi.fn();
    baseProps.onTryAnotherKey = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, accepted: true, status: "syncing", composite: true }),
        { status: 200 },
      ),
    );
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    currentClientFactory = () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      }),
    });
  });

  async function renderComposite(opts: Partial<CompositeMockOpts>) {
    installCompositeSupabaseMock({
      pollOutcome: () => ({ kind: "row", status: "complete_with_warnings" }),
      ...opts,
    });
    render(<SyncPreviewStep {...baseProps} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
  }

  // Slices of the file's own 10-day fixture, so a series of length n differs
  // from the passing default in LENGTH and in nothing else.
  const seriesOfLength = (n: number) => DEFAULT_SERIES.slice(0, n);

  it.each([1, 6])(
    "REFUSES a stitched composite whose series covers only %i day(s), with copy of its own",
    async (days) => {
      // MEASURED RED, not assumed: with the arm's floor removed in the working
      // tree, this case fails with `Unable to find an element by:
      // [data-testid="error-envelope"]` — the pre-fix code reaches
      // setPhase("passed") and renders the factsheet preview.
      //
      // ⚠️ WHAT THIS CASE DOES *NOT* PIN, stated because the first draft of
      // this comment claimed it did and the neuter proved otherwise: this arm
      // calls `setErrorCode("GATE_INSUFFICIENT_CSV_HISTORY")` DIRECTLY, exactly
      // as the FIX-3 arm above sets its own literal. It never routes through
      // `gateFailureToWizardError`, so reverting that mapper arm to UNKNOWN
      // leaves this whole describe GREEN. The mapper is the SINGLE-KEY arm's
      // path (`checkStrategyGate` → `gateFailureToWizardError`), and it is
      // pinned where it lives, in `wizardErrors.test.ts`'s
      // `[161-07 / WIZERR-09]` describe. What this case does depend on is the
      // union member having COPY — a member with no entry in
      // `WIZARD_ERROR_COPY` is a `tsc` failure, which is the half of the
      // atomicity the type system owns.
      await renderComposite({ series: seriesOfLength(days) });

      const envelope = screen.getByTestId("error-envelope");
      expect(envelope.getAttribute("data-error-code")).toBe(
        "GATE_INSUFFICIENT_CSV_HISTORY",
      );

      // NOT the generic sentence. This is the assertion that makes the pair
      // atomic rather than merely simultaneous.
      expect(screen.queryByText(/something went wrong/i)).not.toBeInTheDocument();

      // NOT the trade sentence either: a composite has zero fills BY
      // CONSTRUCTION and must never be told it is short of trades.
      expect(screen.queryByText(/minimum of 5 trades/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/only 0 trade/i)).not.toBeInTheDocument();

      // …and NOT the provenance sentence: this stitch stamped a verdict we
      // admit. It is short of DAYS, which is a different true thing.
      expect(
        screen.queryByText(/nothing on our side recorded/i),
      ).not.toBeInTheDocument();
    },
  );

  it("names the threshold as the NUMBER 7, and offers a remedy this surface can actually reach", async () => {
    await renderComposite({ series: seriesOfLength(3) });

    // DESIGN.md: no adjective where a number exists. Hand-typed needle — never
    // imported from the constant it is asserting about, or a rename of the
    // threshold would drag the oracle along with it.
    expect(
      screen.getByTestId("error-envelope").textContent,
    ).toMatch(/at least 7 days/i);

    // ⛔ THE REMEDY THE UI-SPEC PROPOSED IS THE ONE THIS ASSERTS IS ABSENT.
    // "Upload a CSV covering at least 7 daily returns" names a control the
    // composite arm does not have: this series was STITCHED from keyed member
    // windows, and no CSV upload exists to extend. An unwinnable remedy on a
    // real refusal is the defect class this phase closes.
    expect(
      screen.getByTestId("error-envelope").textContent,
    ).not.toMatch(/upload a csv/i);
  });

  it("still PASSES at EXACTLY 7 days — the floor must not refuse the boundary it admits", async () => {
    // Boundary parity with `strategyGate.ts`, whose own header records the
    // historic `< 7` semantics: exactly 7 PASSES. Without this, "refuse
    // anything under 10" would satisfy every case above.
    await renderComposite({ series: seriesOfLength(7) });

    expect(screen.queryByTestId("error-envelope")).not.toBeInTheDocument();
  });

  it("EVALUATION ORDER: an inadmissible verdict is still answered by the VERDICT arm, even below the floor", async () => {
    // Both conditions true at once — 6 days AND a verdict the gate does not
    // trust. `checkStrategyGate` evaluates the floor INSIDE the admitted
    // branch, so the admin path answers this strategy on its verdict; this arm
    // must agree. A floor placed in front of the admissibility return would
    // green every other case in this describe and silently tell a composite
    // with no usable verdict that it merely needs more days — a claim that is
    // false and that more days would never satisfy.
    await renderComposite({
      series: seriesOfLength(6),
      analyticsRow: defaultAnalyticsRow({ series_completeness: null }),
    });

    const envelope = screen.getByTestId("error-envelope");
    expect(envelope.getAttribute("data-error-code")).toBe(
      "GATE_SERIES_PROVENANCE_UNVERIFIED",
    );
  });
});
