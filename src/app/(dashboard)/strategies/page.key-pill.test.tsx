/**
 * Phase 167.2 / KCS-06 (S4) — the /strategies row carries the key card's own
 * pill when a key feeding it is untrusted.
 *
 * WHY THIS FILE EXISTS, stated as the defect it pins closed: a manager lands on
 * /strategies, not on the key card. A key whose sign-in failed (or that was
 * revoked) was visible only on the edit page, so the list showed a clean row
 * for a strategy whose data can no longer be refreshed. The row now carries the
 * SAME `AllocatorSyncStatus` pill and remedy sentence the key card shows, and
 * nothing when every feeding key is healthy.
 *
 * The assertions are about what each row is TOLD (the pill's props, the
 * caption's exact characters), not about pixels. `AllocatorSyncStatus` is
 * replaced by a probe that records its props; the predicates and the caption
 * function are REAL, so a page that asks the wrong question goes red here.
 *
 * All ids, names and labels are synthetic.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import React from "react";
import { installFetchMock, restoreFetchMock } from "@/test/helpers/fetch";

vi.mock("server-only", () => ({}));
// Phase 199 plan 10 (D-02, CD-12): the page now ranks the owner's rows and
// attaches the public trust tier. Both reads go through the shared queries
// module, which these suites' Supabase doubles do not model (a published
// universe, the trust-signal RPC), so the two are answered here: no comparison
// set, no signals. Role is manager in every case below, so the portfolio read
// (allocator-only) never runs.
// Phase 213 decision (b) SUPERSEDES the sentence that used to end this comment
// ("so the allocator-only reads never run"): a manager's page now reads its
// strategyless keys too. That read is not what these suites measure and their
// double does not model its three tables, so it is answered here with no
// orphans, which keeps the `api_keys` / `strategy_keys` call census below about
// the key-pill reads alone.
vi.mock("@/lib/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/queries")>()),
  getOwnRowPercentiles: vi.fn(async () => null),
  readPublicVerificationSignals: vi.fn(async () => new Map()),
  getStrategylessActiveKeys: vi.fn(async () => []),
}));
// 167.2 review-fix: the page captures its read failures to Sentry.
const captureToSentryMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: captureToSentryMock }));
// Phase 297 (DOLLAR-01): the page reads the owner's AUM through the gated function, a read
// this suite's Supabase double does not model (its `rpc` is for the compute-jobs read only).
// The reader answers every listed id; its own behaviour is pinned in src/lib/dollar-figures.test.ts.
vi.mock("@/lib/dollar-figures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dollar-figures")>()),
  readViewerAum: vi.fn(async (_client: unknown, ids: readonly string[]) => new Map(ids.map((id) => [id, null]))),
}));
// 167.2.1-REVIEW-SFH-R2 N-7: the real copy module, with `unbuildableNoteKindOf`
// wrapped in a spy so one case can drive its exhaustiveness throw.
vi.mock("@/lib/status-surface-copy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/status-surface-copy")>();
  return { ...actual, unbuildableNoteKindOf: vi.fn(actual.unbuildableNoteKindOf) };
});
import { unbuildableNoteKindOf } from "@/lib/status-surface-copy";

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
vi.mock("@/components/strategy/ShareableLink", async () => {
  const actual = await vi.importActual<
    typeof import("@/components/strategy/ShareableLink")
  >("@/components/strategy/ShareableLink");
  return { ...actual, ShareableLink: () => null };
});

interface PillProps {
  subject: string;
  syncStatus: string | null;
  syncError: string | null;
  lastSyncAt: string | null;
  exchange: string;
}

/**
 * The pill is a PROBE: the question is "what was the row told", which a null
 * stub cannot answer. It records its props and renders them as attributes.
 */
const pillProps = vi.hoisted(() => [] as PillProps[]);
vi.mock("@/components/exchanges/AllocatorSyncStatus", () => ({
  AllocatorSyncStatus: (props: PillProps & { pillOnly?: boolean }) => {
    // Phase 199 plan 14: the legend under the table mounts the pill in its
    // pill-only mode. That mount is the LEGEND's, not a row's, so it is neither
    // recorded as "what a row was told" nor given the row pill's test id (the
    // real component makes the same distinction).
    if (props.pillOnly) {
      return React.createElement("span", { "data-testid": "legend-pill" });
    }
    pillProps.push({
      subject: props.subject,
      syncStatus: props.syncStatus,
      syncError: props.syncError,
      lastSyncAt: props.lastSyncAt,
      exchange: props.exchange,
    });
    return React.createElement("span", {
      "data-testid": "sync-pill",
      "data-sync-status": props.syncStatus ?? "",
      "data-exchange": props.exchange,
    });
  },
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
  /** PostgREST hands a 1:1 embed back as an object or a one-element array. */
  strategy_analytics:
    | { computation_status: string | null }
    | Array<{ computation_status: string | null }>
    | null;
}

interface MockKeyRow {
  id: string;
  exchange: string;
  sync_status: string | null;
  sync_error: string | null;
  last_sync_at: string | null;
  /** The key's nickname (`api_keys.label`), which names the key on the caption. */
  label: string;
}

interface MockMemberRow {
  strategy_id: string;
  api_key_id: string;
  seq: number;
}

type ReadResult = { data: unknown; error: { message: string } | null };

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  // 167.2-REVIEW-R2 IN-03: null answers `data: null, error: null`.
  strategies: [] as MockStrategyRow[] | null,
  /** 167.2-REVIEW-SFH H-1: the list read's error, when it fails. */
  strategiesError: null as { message: string } | null,
  keys: [] as MockKeyRow[],
  keysError: null as { message: string } | null,
  members: [] as MockMemberRow[],
  membersError: null as { message: string } | null,
  // Phase 164.6.6.3.1 D-05/D-06 Wave 0: the `strategy_shares` read plan 05 adds to the page.
  shares: [] as { strategy_id: string; revoked_at: string | null }[],
  sharesError: null as { message: string } | null,
  /**
   * Phase 164.6.6.3.1 D-06 (plan-check A1): when set, the `strategy_shares` arm
   * returns this answer verbatim, so a test can express the non-array answer
   * `{ data: null, error: null }` that the seeded-error path cannot.
   */
  sharesAnswer: null as ReadResult | null,
  /** get_user_compute_jobs answers, per p_strategy_id. */
  jobs: {} as Record<string, unknown[]>,
  jobsError: null as { message: string } | null,
  jobsThrow: false,
  rpcCalls: [] as Array<{ fn: string; args: unknown }>,
  /** Every `.select(...)` / `.in(...)` the page issued, per table. */
  calls: [] as Array<{ table: string; op: string; args: unknown[] }>,
  /**
   * Phase 167.2.1 (D-08) — the service-role read behind `probeFactsheetBuildable`,
   * per strategy id. An id with no entry answers a computed row with a 30-point
   * series, so every other describe's computed rows stay buildable and render
   * as they did before the list probed them.
   */
  adminRows: {} as Record<string, { data: unknown; error: { message: string; code?: string } | null }>,
  /** 167.2.1 D-05: the admin factory itself throws. */
  adminThrow: false,
  /**
   * 167.2.1-REVIEW-SFH-R2 N-2 — per strategy id, the error its probe's read
   * throws (a different cause per row, unlike `adminThrow`).
   */
  adminReadThrows: {} as Record<string, Error>,
  /**
   * 167.2.1-REVIEW-SFH-R2 N-3 — ids whose strategies read never answers until
   * its AbortSignal fires, and the ids whose read was aborted.
   */
  adminReadHangs: [] as string[],
  adminAborted: [] as string[],
  /** Every `from(table)` the admin client was asked for. */
  adminTables: [] as string[],
  /** The id of every strategies read the admin client answered. */
  adminStrategyReads: [] as string[],
  /** Every `.or(filter)` applied to an admin read (the visibility predicate). */
  adminOrFilters: [] as string[],
  /**
   * 167.2.1-REVIEW WR-01 — a concurrency gauge on the probe's strategy read.
   * With a delay set, each read stays open across a timer, so reads that run
   * at once overlap and `adminMaxInFlight` records the peak. 0 = no delay (the
   * read resolves in one tick, as every other case expects).
   */
  adminReadDelayMs: 0,
  adminInFlight: 0,
  adminMaxInFlight: 0,
}));

/** N consecutive synthetic calendar days from 2024-01-02, as {date, value}. */
const points = vi.hoisted(() => (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    date: new Date(Date.UTC(2024, 0, 2) + i * 86_400_000).toISOString().slice(0, 10),
    value: ((i % 7) - 3) / 1000,
  })),
);

/** A strategies row as the builder's admin select returns it (synthetic). */
const adminStrategy = vi.hoisted(() => (id: string, analytics: Record<string, unknown>) => ({
  id,
  name: `Strategy ${id}`,
  codename: null,
  disclosure_tier: null,
  status: "draft",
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
    computed_at: "2024-03-01T00:00:00Z",
    data_quality_flags: null,
    metrics_json_by_basis: null,
    computation_status: "complete",
    ...analytics,
  },
}));

// Phase 167.2.1 (D-08) — the service-role client `probeFactsheetBuildable`
// builds. A chainable double that records the tables, the id read and the
// visibility filter; the probe itself (the builder's resolve stage) is REAL.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    return {
      from: (table: string) => {
        state.adminTables.push(table);
        let id = "";
        let signal: AbortSignal | undefined;
        const b: Record<string, unknown> = {};
        b.abortSignal = (s: AbortSignal) => {
          signal = s;
          return b;
        };
        const self = () => b;
        b.select = self;
        b.order = self;
        b.limit = self;
        b.eq = (column: string, value: string) => {
          if (column === "id") id = value;
          return b;
        };
        b.or = (filter: string) => {
          state.adminOrFilters.push(filter);
          return b;
        };
        // Phase 305: the review notes read (`.select().eq("user_id").not(...)`), not a probe.
        b.not = async () => ({
          data: (state.strategies ?? []).filter((r) => r.review_note),
          error: null,
        });
        b.maybeSingle = async () => {
          if (table !== "strategies") return { data: null, error: null };
          // Thrown from the probe's own read, not from the factory: since Phase 305
          // the page's review-notes read uses the factory too.
          if (state.adminThrow) throw new Error("synthetic admin client failure");
          state.adminStrategyReads.push(id);
          if (state.adminReadThrows[id]) throw state.adminReadThrows[id];
          if (state.adminReadHangs.includes(id)) {
            // As supabase-js does: an aborted request RESOLVES with an error.
            return new Promise((resolve) => {
              signal?.addEventListener("abort", () => {
                state.adminAborted.push(id);
                resolve({ data: null, error: { message: "AbortError: The user aborted a request.", code: "" } });
              });
            });
          }
          state.adminInFlight += 1;
          state.adminMaxInFlight = Math.max(state.adminMaxInFlight, state.adminInFlight);
          if (state.adminReadDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, state.adminReadDelayMs));
          }
          state.adminInFlight -= 1;
          // 237-REVIEW WR-03: the page now probes a pending or computing row
          // too. With no per-id entry, such a row answers as a FIRST compute
          // (its embed status, and no stored headline), the state every
          // pre-existing in-flight case meant. A held re-run over a stored
          // success is set explicitly by `heldRerun` below.
          const embed = state.strategies?.find((r) => r.id === id)?.strategy_analytics;
          const embedStatus = (Array.isArray(embed) ? embed[0] : embed)?.computation_status;
          const inFlight = embedStatus === "pending" || embedStatus === "computing";
          return (
            state.adminRows[id] ?? {
              data: adminStrategy(id, {
                daily_returns: points(30),
                ...(inFlight ? { computation_status: embedStatus } : {}),
              }),
              error: null,
            }
          );
        };
        // The composite read awaits its csv builder directly.
        b.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });
        return b;
      },
    };
  },
}));

// Table-dispatch double. Each table the page reads is named; anything else
// throws, so a new read cannot slip in unseen.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
    },
    rpc: async (fn: string, args: { p_strategy_id?: string; p_limit?: number }) => {
      state.rpcCalls.push({ fn, args });
      if (fn !== "get_user_compute_jobs") throw new Error(`Unexpected rpc: ${fn}`);
      if (state.jobsThrow) throw new Error("synthetic rpc throw");
      if (state.jobsError) return { data: null, error: state.jobsError };
      // 167.2-REVIEW-SFH M-5: the RPC honours `p_limit`.
      const rows = state.jobs[args.p_strategy_id ?? ""] ?? [];
      return { data: rows.slice(0, args.p_limit ?? rows.length), error: null };
    },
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
      let result: ReadResult;
      if (table === "strategies") {
        result = state.strategiesError
          ? { data: null, error: state.strategiesError }
          : { data: state.strategies, error: null };
      } else if (table === "contact_requests") {
        result = { data: [], error: null };
      } else if (table === "strategy_keys") {
        result = state.membersError
          ? { data: null, error: state.membersError }
          : { data: state.members, error: null };
      } else if (table === "strategy_shares") {
        // Phase 164.6.6.3.1 D-05/D-06 Wave 0, mirroring the strategy_keys arm.
        result = state.sharesAnswer
          ? state.sharesAnswer
          : state.sharesError
            ? { data: null, error: state.sharesError }
            : { data: state.shares, error: null };
      } else if (table === "api_keys") {
        result = state.keysError
          ? { data: null, error: state.keysError }
          : { data: state.keys, error: null };
      } else {
        throw new Error(`Unexpected table: ${table}`);
      }
      const record =
        (op: string) =>
        (...args: unknown[]) => {
          state.calls.push({ table, op, args });
          return builder;
        };
      const builder = {
        select: record("select"),
        eq: record("eq"),
        or: record("or"),
        in: record("in"),
        neq: record("neq"),
        limit: () =>
          // Phase 315: the draft banner reads a list, and it is the one bounded read of strategies.
          table === "strategies"
            ? {
                then: (onF: (v: { data: unknown; error: unknown }) => unknown) =>
                  Promise.resolve({ data: [], error: null }).then(onF),
              }
            : builder,
        order: record("order"),
        maybeSingle: async () => ({ data: null, error: null }),
        then: (
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          onF: (v: ReadResult) => any,
        ) => Promise.resolve(result).then(onF),
      };
      return builder;
    },
  }),
}));

function row(
  id: string,
  overrides: Partial<MockStrategyRow> = {},
): MockStrategyRow {
  return {
    id,
    name: `Strategy ${id}`,
    status: "draft",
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
    // Default computed, so the key-mark cases see no share note.
    strategy_analytics: { computation_status: "complete" },
    ...overrides,
  };
}

function key(
  id: string,
  exchange: string,
  sync_status: string | null,
  overrides: Partial<MockKeyRow> = {},
): MockKeyRow {
  return {
    id,
    exchange,
    sync_status,
    sync_error: null,
    last_sync_at: null,
    label: "Main",
    ...overrides,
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

/** The S4 lines, as the owner reads them: caption text and pill status. */
function markLines(container: HTMLElement) {
  return [...container.querySelectorAll('[data-testid="strategy-row-key-mark"]')].map(
    (el) => ({
      caption: el.querySelector("p")?.textContent ?? null,
      status:
        el.querySelector('[data-testid="sync-pill"]')?.getAttribute("data-sync-status") ??
        null,
    }),
  );
}

let consoleError: ReturnType<typeof vi.spyOn>;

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
  pillProps.length = 0;
  // Phase 167.2.1 (D-08): UUID-shaped, because the list now probes computed
  // rows with `withPublishedOrOwner(q, user.id)`, which fails closed (and logs)
  // on a non-UUID id. Synthetic.
  state.user = { id: "00000000-0000-4000-8000-0000000000a1" };
  state.strategies = [];
  state.strategiesError = null;
  state.keys = [];
  state.keysError = null;
  state.members = [];
  state.membersError = null;
  // Phase 164.6.6.3.1 D-05/D-06 Wave 0.
  state.shares = [];
  state.sharesError = null;
  state.sharesAnswer = null;
  state.jobs = {};
  state.jobsError = null;
  state.jobsThrow = false;
  state.rpcCalls = [];
  state.calls = [];
  state.adminRows = {};
  state.adminThrow = false;
  state.adminReadThrows = {};
  state.adminReadHangs = [];
  state.adminAborted = [];
  state.adminTables = [];
  state.adminStrategyReads = [];
  state.adminOrFilters = [];
  state.adminReadDelayMs = 0;
  state.adminInFlight = 0;
  state.adminMaxInFlight = 0;
  captureToSentryMock.mockClear();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  restoreFetchMock();
  consoleError.mockRestore();
});

describe("StrategiesPage — KCS-06 the key mark (S4)", () => {
  it("SINGLE-KEY-SIGNIN: a row whose key failed sign-in carries the key card's pill, captioned by its exchange", async () => {
    state.strategies = [row("s-1", { api_key_id: "k-1" })];
    state.keys = [
      key("k-1", "bybit", "sign_in_failed", {
        sync_error: "synthetic auth error",
        last_sync_at: "2026-02-01T00:00:00.000Z",
      }),
    ];

    const container = await renderPage();

    // Exactly the caption the UI-SPEC locks (KCS06-ONE), U+00B7 included.
    expect(markLines(container)).toEqual([
      { caption: "Exchange key · Bybit \u2014 Main", status: "sign_in_failed" },
    ]);
    // Mounted exactly as the key card mounts it: the stored status, error,
    // time and exchange code, not a paraphrase.
    // D-15: a strategy key's last_sync_at is the daily key check, so the row
    // must mount the pill as a strategy-key subject ("Key checked ..."), never
    // the allocator-holdings "Synced ..." label.
    expect(pillProps).toEqual([
      {
        subject: "strategy-key",
        syncStatus: "sign_in_failed",
        syncError: "synthetic auth error",
        lastSyncAt: "2026-02-01T00:00:00.000Z",
        exchange: "bybit",
      },
    ]);
  });

  it("HEALTHY-NO-BAND: a row whose key is healthy renders no footer band at all", async () => {
    state.strategies = [row("s-1", { api_key_id: "k-1" })];
    state.keys = [key("k-1", "bybit", "complete")];

    const container = await renderPage();

    // A band on a healthy row would be a false alarm on the page a manager
    // lands on; the mark exists only because a key is untrusted.
    expect(container.querySelector('[data-testid="strategy-row-footer"]')).toBeNull();
    expect(pillProps).toHaveLength(0);
  });

  it("KEYS-READ-ERROR: a failed key read renders no mark and is logged, never a guessed pill", async () => {
    state.strategies = [row("s-1", { api_key_id: "k-1" })];
    state.keysError = { message: "synthetic read failure" };

    const container = await renderPage();

    expect(pillProps).toHaveLength(0);
    expect(container.querySelector('[data-testid="strategy-row-key-mark"]')).toBeNull();
    expect(consoleError).toHaveBeenCalledWith(
      "[strategies/page] api_keys read failed",
      "synthetic read failure",
    );
  });

  it("reads api_keys through the six-column allowlist (label added, no encrypted column), never a wide select", async () => {
    state.strategies = [row("s-1", { api_key_id: "k-1" })];
    state.keys = [key("k-1", "bybit", "complete")];

    await renderPage();

    const selects = state.calls.filter((c) => c.table === "api_keys" && c.op === "select");
    expect(selects).toEqual([
      {
        table: "api_keys",
        op: "select",
        args: ["id, exchange, label, sync_status, sync_error, last_sync_at"],
      },
    ]);
  });
});

describe("StrategiesPage — KCS-06 composite members are feeding keys", () => {
  function member(strategy_id: string, api_key_id: string, seq: number): MockMemberRow {
    return { strategy_id, api_key_id, seq };
  }

  it("MEMBER-ONLY-UNTRUSTED: a composite whose only untrusted key is a member (api_key_id null) is still marked", async () => {
    // The stitch fans out over EVERY member, so a revoked third member stops
    // the composite from refreshing even though api_key_id says nothing.
    state.strategies = [row("c-1", { api_key_id: null })];
    state.members = [
      member("c-1", "k-a", 1),
      member("c-1", "k-b", 2),
      member("c-1", "k-c", 3),
    ];
    state.keys = [
      key("k-a", "bybit", "complete"),
      key("k-b", "binance", "complete"),
      key("k-c", "okx", "revoked"),
    ];

    const container = await renderPage();

    expect(markLines(container)).toEqual([
      { caption: "Exchange key \u00b7 OKX \u2014 Main", status: "revoked" },
    ]);
  });

  it("TWO-STATUSES: two distinct untrusted statuses render two lines, each status once, in seq order", async () => {
    state.strategies = [row("c-1")];
    // Delivered out of seq order on purpose: the order is the members' seq,
    // not whatever order the read returned.
    state.members = [
      member("c-1", "k-okx", 2),
      member("c-1", "k-bybit", 1),
      member("c-1", "k-bybit-2", 3),
    ];
    state.keys = [
      key("k-okx", "okx", "revoked"),
      key("k-bybit", "bybit", "sign_in_failed", { sync_error: "first seen", label: "Desk A" }),
      key("k-bybit-2", "bybit", "sign_in_failed", { sync_error: "second seen", label: "Desk B" }),
    ];

    const container = await renderPage();

    expect(markLines(container)).toEqual([
      { caption: "Exchange keys \u00b7 Bybit \u2014 Desk A, Bybit \u2014 Desk B", status: "sign_in_failed" },
      { caption: "Exchange key \u00b7 OKX \u2014 Main", status: "revoked" },
    ]);
    // The pill's detail comes from the FIRST key seen in that status.
    expect(pillProps.map((p) => p.syncError)).toEqual(["first seen", null]);
  });

  it("SAME-STATUS-MANY: several keys in one status make one KCS06-MANY line naming each KEY by its label, in seq order", async () => {
    state.strategies = [row("c-1")];
    state.members = [
      member("c-1", "k-1", 1),
      member("c-1", "k-2", 2),
      member("c-1", "k-3", 3),
    ];
    state.keys = [
      key("k-1", "bybit", "sign_in_failed", { label: "Desk A" }),
      key("k-2", "bybit", "sign_in_failed", { label: "Desk B" }),
      key("k-3", "okx", "sign_in_failed", { label: "Options" }),
    ];

    const container = await renderPage();

    expect(markLines(container)).toEqual([
      { caption: "Exchange keys \u00b7 Bybit \u2014 Desk A, Bybit \u2014 Desk B, OKX \u2014 Options", status: "sign_in_failed" },
    ]);
  });

  it("SHARED-KEY-ONCE: a key that is both api_key_id and a member is counted once", async () => {
    state.strategies = [row("s-1", { api_key_id: "k-1" })];
    state.members = [member("s-1", "k-1", 1)];
    state.keys = [key("k-1", "bybit", "sign_in_failed")];

    const container = await renderPage();

    // Counted twice it would read "Exchange keys" (plural) about one key.
    expect(markLines(container)).toEqual([
      { caption: "Exchange key \u00b7 Bybit \u2014 Main", status: "sign_in_failed" },
    ]);
    const keyIn = state.calls.find((c) => c.table === "api_keys" && c.op === "in");
    expect(keyIn?.args).toEqual(["id", ["k-1"]]);
  });

  it("KEY-NAMED: two keys of ONE exchange are told apart by their nicknames, and a key with no nickname reads its masked tail, never its raw id", async () => {
    state.strategies = [row("s-1", { api_key_id: "key-aaaa1111" })];
    state.members = [member("s-1", "key-bbbb2222", 1)];
    state.keys = [
      key("key-aaaa1111", "bybit", "sign_in_failed", { label: "Desk A" }),
      key("key-bbbb2222", "bybit", "sign_in_failed", { label: "" }),
    ];

    const container = await renderPage();

    // Built by `apiKeyLabelById`: `{Exchange} \u2014 {nickname}`, or the masked
    // `\u2022\u2022\u2022\u2022` + last four of the id when there is no nickname.
    expect(markLines(container)).toEqual([
      {
        caption: "Exchange keys \u00b7 Bybit \u2014 Desk A, Bybit \u2014 \u2022\u2022\u2022\u20222222",
        status: "sign_in_failed",
      },
    ]);
    expect(container.textContent).not.toContain("key-bbbb2222");
  });

  it("MEMBERS-READ-ERROR: a failed member read still judges api_key_id (truthful, partial) and is logged", async () => {
    state.strategies = [row("s-1", { api_key_id: "k-1" })];
    state.membersError = { message: "synthetic member read failure" };
    state.keys = [key("k-1", "bybit", "sign_in_failed")];

    const container = await renderPage();

    expect(markLines(container)).toEqual([
      { caption: "Exchange key \u00b7 Bybit \u2014 Main", status: "sign_in_failed" },
    ]);
    expect(consoleError).toHaveBeenCalledWith(
      "[strategies/page] strategy_keys read failed",
      "synthetic member read failure",
    );
  });

  it("reads strategy_keys by the listed strategies and asks api_keys for the UNION of both id sources", async () => {
    state.strategies = [
      row("s-1", { api_key_id: "k-direct" }),
      row("c-1", { api_key_id: null }),
    ];
    state.members = [member("c-1", "k-m1", 1), member("c-1", "k-m2", 2)];
    state.keys = [];

    await renderPage();

    const memberCalls = state.calls.filter((c) => c.table === "strategy_keys");
    expect(memberCalls).toEqual([
      { table: "strategy_keys", op: "select", args: ["strategy_id, api_key_id, seq"] },
      { table: "strategy_keys", op: "in", args: ["strategy_id", ["s-1", "c-1"]] },
    ]);
    const keyIn = state.calls.find((c) => c.table === "api_keys" && c.op === "in");
    expect(keyIn?.args[0]).toBe("id");
    expect([...(keyIn?.args[1] as string[])].sort()).toEqual(["k-direct", "k-m1", "k-m2"]);
  });
});

describe("StrategiesPage — KCS-12 the share note on a row without a computed factsheet (S5)", () => {
  // The LOCKED strings, typed out here character for character (UI-SPEC
  // § KCS-12). The page renders them through recipientShareNote; a paraphrase
  // anywhere in between goes red.
  const MINT_A =
    "Right now, a private link to this strategy shows that its factsheet is being prepared. The numbers appear there once a computation succeeds.";
  // KCS12-MINT-B, RETIRED by Phase 238 FACT-05: its "yet" and its "once a
  // computation succeeds" promise a change while nothing is running. Kept only for
  // the negative assertions below, so a regression that renders it goes RED.
  const RETIRED_MINT_B =
    "Right now, a private link to this strategy shows that its factsheet is not available yet. The numbers appear there once a computation succeeds.";
  // Phase 238 FACT-05 (UI-SPEC Copywriting Contract), typed out character for
  // character, never imported: the unpublished note for a row whose link shows
  // "not available" while nothing is running names the row's action.
  const MINT_B_RESYNC_EDIT =
    "Right now, a private link to this strategy shows that its factsheet is not available. Start a new computation with Resync on this strategy's edit page. Use the contact form if it does not complete.";
  const MINT_B_LINK_KEY_EDIT =
    "Right now, a private link to this strategy shows that its factsheet is not available. Link a key with Change key… on this strategy's edit page (add one on your Profile API keys tab first if you have none) to start a new computation. Use the contact form if it does not complete.";
  const MINT_B_CONTACT_RESOLVE =
    "Right now, a private link to this strategy shows that its factsheet is not available. Use the contact form to have it resolved.";
  const MINT_B_RELOAD =
    "Right now, a private link to this strategy shows that its factsheet is not available. Reload this page to try again.";
  const UNREADABLE =
    "Right now, a private link to this strategy opens a page without its factsheet. If no computation is running, use the contact form to have it checked.";
  const PUBLIC =
    "Right now, this strategy's factsheet link shows that the factsheet is not available yet. The numbers appear there once a computation succeeds.";
  // Phase 238 FACT-05: a published row whose compute state was not read (Health
  // Updating, so `failedFacts` holds no entry). Typed out, never imported.
  const PUBLIC_UNKNOWN =
    "Right now, this strategy's factsheet link shows that the factsheet is not available. If no computation is running, use the contact form to have it checked.";
  // Phase 167.2.1 (D-02) — typed out from 167.2.1-CONTEXT.md, never imported.
  // Reworded by 167.2.1-REVIEW CR-01 and IN-02 (2026-09-26): the reason is
  // stated from the stored results, in the active voice.
  const UNBUILDABLE_SHORT =
    "Right now, a private link to this strategy shows that its factsheet is not available. The stored results we build its factsheet from hold fewer than 2 days of returns, and a factsheet needs at least 2.";

  // 2026-10-09 Phase 170.7: the note moves from the card footer to a full-width row under the table row (D-06); this lookup serves both until plan 06 swaps the page
  function shareNoteOf(container: HTMLElement, strategyName: string): Element | null {
    const link = [...container.querySelectorAll("a")].find((a) => a.textContent === strategyName);
    const card = link?.closest('[data-testid="strategy-row"]');
    if (card) return card.querySelector('[data-testid="strategy-row-share-note"]');
    const sibling = link?.closest("tr")?.nextElementSibling;
    if (!sibling?.matches('[data-testid="strategy-row-note"]')) return null;
    return sibling.querySelector('[data-testid="strategy-row-share-note"]');
  }

  // 164.6.6.3.3 D-08 (UI-SPEC section 4.2), typed out, never imported: the
  // analytics row FAILED. The second sentence is D-08's public sentence.
  const ANALYTICS_FAILED =
    "Right now, a private link to this strategy opens a page without its factsheet. Analytics are not available for this strategy. Use the contact form to have it resolved.";
  const PUBLIC_ANALYTICS_FAILED =
    "Right now, this strategy's factsheet link opens a page without the numbers. Analytics are not available for this strategy. Use the contact form to have it resolved.";

  function noteOf(container: HTMLElement, strategyName: string): string | null {
    return shareNoteOf(container, strategyName)?.textContent ?? null;
  }

  // In-flight rows are RECENT on the real clock the page reads. A fixed past
  // date (they used to be 2026-02-01) ages past `CHAIN_JOB_LIVE_WINDOW_MS`, and
  // since WIZRESYNC review round 2 `selectFactsheetJob` treats an in-flight row
  // that old as dead, as the resync guard does. Terminal rows keep fixed dates:
  // a finished row is never "dead".
  const isoMinutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  const running = { kind: "process_key_long", status: "running", created_at: isoMinutesAgo(10) };

  it("COMPUTED-NO-NOTE: a row with a computed factsheet shows no note and asks the RPC nothing", async () => {
    // Lineage, 167.2.1 D-08: "computed" here now means computed AND buildable.
    // Both rows are probed and take the default admin row (a 30-point series),
    // so the builder would build them; a computed row the builder refuses is
    // COMPUTED-UNBUILDABLE below.
    state.strategies = [
      row("s-done", { strategy_analytics: { computation_status: "complete" } }),
      row("s-warn", { strategy_analytics: [{ computation_status: "complete_with_warnings" }] }),
    ];

    const container = await renderPage();

    expect(container.querySelector('[data-testid="strategy-row-share-note"]')).toBeNull();
    expect(container.querySelector('[data-testid="strategy-row-footer"]')).toBeNull();
    // A computed row has a factsheet; reading its jobs would be a wasted round
    // trip per row on the page every manager lands on.
    expect(state.rpcCalls).toEqual([]);
    // 167.2.1 D-08: and it was asked, so "no note" is the builder's answer.
    expect(state.adminStrategyReads).toEqual(["s-done", "s-warn"]);
  });

  // A finished factsheet-chain job: the share page's arm for it is
  // `not_available`, so a null payload shows the "not available" card.
  const finished = { kind: "process_key_long", status: "done", created_at: "2026-02-01T00:00:00.000Z" };

  it("COMPUTED-UNBUILDABLE (167.2.1 SC3, WR-02): a computed single-key row with ONE dated return says the private link shows 'not available', and why", async () => {
    // The owner's embed calls it computed; the builder refuses it (G4). Its
    // share-link recipient lands on the "not available" card, so a silent row
    // here would imply a working factsheet.
    state.strategies = [row("s-short", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = {
      "s-short": { data: adminStrategy("s-short", { daily_returns: points(1) }), error: null },
    };
    state.jobs = { "s-short": [finished] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-short")).toBe(UNBUILDABLE_SHORT);
  });

  // ── Phase 167.2.1 — every probe outcome and share mode (D-02, D-05, D-08) ──
  const UNBUILDABLE_COMPOSITE =
    "Right now, a private link to this strategy shows that its factsheet is not available. We cannot build a factsheet from its stored results. Use the contact form to have them checked.";
  const PUBLIC_UNBUILDABLE_SHORT =
    "Right now, this strategy's factsheet link shows that the factsheet is not available. The stored results we build its factsheet from hold fewer than 2 days of returns, and a factsheet needs at least 2.";
  const onePoint = (id: string) => ({
    data: adminStrategy(id, { daily_returns: points(1) }),
    error: null,
  });
  const PROBE_TAGS = { tags: { route: "strategies/page", stage: "factsheet-probe" } };
  // 167.2.1-REVIEW-R2 WR-01: the page's one event for the returned failures.
  const OUTCOME_TAGS = { route: "strategies/page", stage: "factsheet-probe-outcomes" };
  // 167.2.1-REVIEW-SFH H-2 — typed out, never imported. The buildability
  // check failed, so what a recipient sees is not known.
  const PROBE_UNREADABLE =
    "We could not check what a private link to this strategy shows right now. Reload this page to check again.";
  const PUBLIC_PROBE_UNREADABLE =
    "We could not check what this strategy's factsheet link shows right now. Reload this page to check again.";
  const UNBUILDABLE_UNREADABLE_SHORT =
    "Right now, a private link to this strategy shows a placeholder page instead of the numbers. The stored results we build its factsheet from hold fewer than 2 days of returns, and a factsheet needs at least 2.";

  it("COMPOSITE-UNBUILDABLE: a computed composite with no persisted headline says its results cannot be built and names support", async () => {
    state.strategies = [row("c-pre86", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = {
      "c-pre86": {
        data: adminStrategy("c-pre86", {
          data_quality_flags: { composite: true },
          metrics_json_by_basis: null,
        }),
        error: null,
      },
    };
    state.jobs = {
      "c-pre86": [{ kind: "stitch_composite", status: "done", created_at: "2026-02-01T00:00:00.000Z" }],
    };

    const container = await renderPage();

    expect(noteOf(container, "Strategy c-pre86")).toBe(UNBUILDABLE_COMPOSITE);
    // AD-05: the pointer is one same-tab link carrying this row's strategy id,
    // and the note names no address.
    const note = shareNoteOf(container, "Strategy c-pre86");
    const pointers = note!.querySelectorAll("a");
    expect(pointers).toHaveLength(1);
    expect(pointers[0].textContent).toBe("contact form");
    expect(pointers[0].getAttribute("href")).toBe("/contact?topic=support&strategy=c-pre86");
    expect(pointers[0].getAttribute("target")).toBeNull();
    expect(note!.textContent).not.toMatch(/@quantalyze\./);
  });

  it("PUBLIC-UNBUILDABLE: a published computed row with one point takes the public unbuildable line and reads no jobs", async () => {
    state.strategies = [row("s-pub", { status: "published", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = { "s-pub": onePoint("s-pub") };
    state.jobs = { "s-pub": [running] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-pub")).toBe(PUBLIC_UNBUILDABLE_SHORT);
    // 167.2 IN-04: the public line does not depend on the arm.
    expect(state.rpcCalls).toEqual([]);
  });

  it("UNBUILDABLE-IN-PROGRESS: an unbuildable row with a running chain job keeps KCS12-MINT-A, because the recipient sees 'being prepared'", async () => {
    state.strategies = [row("s-short", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = { "s-short": onePoint("s-short") };
    state.jobs = { "s-short": [{ ...running, created_at: isoMinutesAgo(5) }] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-short")).toBe(MINT_A);
  });

  it("UNBUILDABLE-RPC-ERROR (SFH H-2): an unbuildable row whose job read fails says the link shows a placeholder, and why, never 'once a computation succeeds'", async () => {
    // Lineage: this rendered KCS12-UNREADABLE, whose tail promised numbers
    // once a computation succeeds, for a row whose computation had succeeded.
    state.strategies = [row("s-short", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = { "s-short": onePoint("s-short") };
    state.jobsError = { message: "synthetic rpc failure" };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-short")).toBe(UNBUILDABLE_UNREADABLE_SHORT);
  });

  it("PROBE-THROWS (D-05, SFH H-2): a probe that throws says the check failed, never 'no note', and is logged and captured with tags only", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminThrow = true;

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(PROBE_UNREADABLE);
    expect(consoleError).toHaveBeenCalledWith(
      "[strategies/page] factsheet probe failed",
      expect.objectContaining({ id: "s-1" }),
    );
    expect(captureToSentryMock).toHaveBeenCalledTimes(1);
    // WR-01, SFH-R2 N-2: one event per distinct cause, carrying the counts.
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      tags: { ...PROBE_TAGS.tags, probe_throws: "1", probe_throw_kinds: "1", group_throws: "1" },
    });
    // Tags only: the id stays in the server log, never in the capture.
    const [err, ctx] = captureToSentryMock.mock.calls[0] as [Error, unknown];
    expect(err.message).not.toContain("s-1");
    expect(JSON.stringify(ctx)).not.toContain("s-1");
  });

  it("PROBE-READ-ERROR (D-05, SFH M-2, H-2): an admin read error says the check failed and is counted into the page's ONE event, with tags only", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = { "s-1": { data: null, error: { message: "synthetic admin read failure" } } };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(PROBE_UNREADABLE);
    // The stage that saw the error logs it, labelled as the probe's (SFH M-1).
    expect(consoleError).toHaveBeenCalledWith(
      "[factsheet] resolve(probe) — admin strategy read failed",
      expect.objectContaining({ id: "s-1", caller: "probe" }),
    );
    // One event, the page's count (167.2.1-REVIEW-R2 WR-01): the stage no
    // longer captures for a probe. The fixture error carries no code, so the
    // stage reports "none".
    expect(captureToSentryMock).toHaveBeenCalledTimes(1);
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      level: "error",
      tags: {
        ...OUTCOME_TAGS,
        counted_rows: "1",
        read_error: "1",
        composite_unbuildable: "0",
        malformed_series: "0",
        timeout: "0",
        read_error_codes: "none:1",
      },
      extra: { gates: {}, malformedSources: {} },
    });
    const [err, ctx] = captureToSentryMock.mock.calls[0] as [Error, unknown];
    expect(err.message).not.toContain("s-1");
    expect(JSON.stringify(ctx)).not.toContain("s-1");
  });

  it("PROBE-NOT-VISIBLE (167.2.1-REVIEW IN-01): a row deleted between the list read and the probe is a warning, never a capture", async () => {
    // The id came from the owner's own list read, and the probe runs under
    // the owner predicate, so "no row" here is a delete race, not an outage.
    // Capturing it would put it in the same event group as a real read error.
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      state.strategies = [row("s-1", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
      state.adminRows = { "s-1": { data: null, error: null } };

      const container = await renderPage();

      expect(noteOf(container, "Strategy s-1")).toBe(PROBE_UNREADABLE);
      expect(consoleWarn).toHaveBeenCalledWith(
        "[strategies/page] factsheet probe found no row (deleted since the list read)",
        expect.objectContaining({ id: "s-1", reason: "not_visible" }),
      );
      expect(captureToSentryMock).not.toHaveBeenCalled();
    } finally {
      consoleWarn.mockRestore();
    }
  });

  it("PUBLISHED-PROBE-FAILS (167.2.1-REVIEW-SFH H-2): a published computed row whose check fails says the check failed, never the public 'not available yet' line", async () => {
    // The finding: the failed probe rendered KCS12-PUBLIC ("… shows that the
    // factsheet is not available yet …") for a published row whose public
    // factsheet most likely rendered fine. Both failure shapes are covered.
    state.strategies = [
      row("s-pub-err", { status: "published", strategy_analytics: { computation_status: "complete" } }),
      row("s-pub-gone", { status: "published", strategy_analytics: { computation_status: "complete" } }),
    ];
    state.adminRows = {
      "s-pub-err": { data: null, error: { message: "synthetic admin read failure" } },
      "s-pub-gone": { data: null, error: null },
    };
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const container = await renderPage();

      for (const name of ["Strategy s-pub-err", "Strategy s-pub-gone"]) {
        expect(noteOf(container, name)).toBe(PUBLIC_PROBE_UNREADABLE);
        expect(noteOf(container, name)).not.toBe(PUBLIC);
      }
      // 167.2 IN-04 still holds: a published row reads no jobs.
      expect(state.rpcCalls).toEqual([]);
    } finally {
      consoleWarn.mockRestore();
    }
  });

  it("PUBLISHED-PROBE-THROWS (167.2.1-REVIEW-SFH H-2): a published computed row whose probe throws says the check failed", async () => {
    state.strategies = [row("s-pub", { status: "published", strategy_analytics: { computation_status: "complete" } })];
    state.adminThrow = true;

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-pub")).toBe(PUBLIC_PROBE_UNREADABLE);
  });

  it("PROBE-CONCURRENCY (167.2.1-REVIEW WR-01): at most 4 probe reads run at once, and every computed row is still probed, in list order", async () => {
    // Each probe is a heavy service-role read. The list is unpaginated, so an
    // unbounded fan-out fired one per computed row at once, and a saturated
    // pool then failed the check on every row.
    const ids = Array.from({ length: 10 }, (_, i) => `s-${i}`);
    state.strategies = ids.map((id) => row(id, { strategy_analytics: { computation_status: "complete" } }));
    state.adminReadDelayMs = 5;

    const container = await renderPage();

    expect(state.adminMaxInFlight).toBe(4);
    expect(state.adminStrategyReads).toEqual(ids);
    // All buildable: the cap changes the timing, never the answer.
    expect(container.querySelector('[data-testid="strategy-row-share-note"]')).toBeNull();
  });

  it("PROBE-THROWS-ONE-EVENT (167.2.1-REVIEW WR-01): six probes that throw on one page load are one Sentry event carrying the count, and six notes", async () => {
    const ids = Array.from({ length: 6 }, (_, i) => `s-${i}`);
    state.strategies = ids.map((id) => row(id, { strategy_analytics: { computation_status: "complete" } }));
    state.adminThrow = true;

    const container = await renderPage();

    for (const id of ids) expect(noteOf(container, `Strategy ${id}`)).toBe(PROBE_UNREADABLE);
    // Every row is still in the server log, with its id...
    expect(
      consoleError.mock.calls.filter((call: unknown[]) => call[0] === "[strategies/page] factsheet probe failed"),
    ).toHaveLength(6);
    // ...and Sentry gets ONE event for the page load, sized by a tag.
    expect(captureToSentryMock).toHaveBeenCalledTimes(1);
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      tags: { ...PROBE_TAGS.tags, probe_throws: "6", probe_throw_kinds: "1", group_throws: "6" },
    });
  });

  it("N2-THROW-GROUPS (167.2.1-REVIEW-SFH-R2 N-2): throws of different causes on one page load are one event per cause, largest first, capped at 3, each carrying the total", async () => {
    // Only the FIRST throw used to reach Sentry, so a transient cause that
    // finished first hid a code regression that threw on another row.
    const causes: Array<[string, Error]> = [
      ["t-0", new Error("fetch failed")],
      ["t-1", new TypeError("Cannot read properties of null (reading 'x')")],
      ["t-2", new Error("fetch failed")],
      ["t-3", new TypeError("Cannot read properties of null (reading 'x')")],
      ["t-4", new Error("fetch failed")],
      ["t-5", new RangeError("synthetic range")],
      ["t-6", new Error("synthetic other")],
      ["t-7", new SyntaxError("synthetic syntax")],
    ];
    state.strategies = causes.map(([id]) => row(id, { strategy_analytics: { computation_status: "complete" } }));
    state.adminReadThrows = Object.fromEntries(causes);

    const container = await renderPage();

    for (const [id] of causes) expect(noteOf(container, `Strategy ${id}`)).toBe(PROBE_UNREADABLE);
    expect(captureToSentryMock).toHaveBeenCalledTimes(3);
    const sent = captureToSentryMock.mock.calls.map((call) => {
      const [err, ctx] = call as [Error, { tags: Record<string, string> }];
      return { name: err.name, message: err.message, group: ctx.tags.group_throws, ctx };
    });
    expect(sent.map(({ name, message, group }) => ({ name, message, group }))).toEqual([
      { name: "Error", message: "fetch failed", group: "3" },
      { name: "TypeError", message: "Cannot read properties of null (reading 'x')", group: "2" },
      { name: "RangeError", message: "synthetic range", group: "1" },
    ]);
    for (const { ctx } of sent) {
      expect(ctx).toEqual({
        tags: { ...PROBE_TAGS.tags, probe_throws: "8", probe_throw_kinds: "5", group_throws: ctx.tags.group_throws },
      });
    }
  });

  it("WR01-OUTCOMES-ONE-EVENT (167.2.1-REVIEW-R2 WR-01, SFH-R2 N-1): six read errors and two unbuildable composites on one page load are ONE Sentry event carrying the counts and the codes", async () => {
    // Pool saturation arrives as a RETURNED error, one per row, not a throw.
    // The resolve stage used to capture each one (and each composite refusal)
    // for the probe: eight events per load, on every navigation.
    const errIds = Array.from({ length: 6 }, (_, i) => `e-${i}`);
    const compIds = ["c-0", "c-1"];
    state.strategies = [...errIds, ...compIds].map((id) =>
      row(id, { status: "draft", strategy_analytics: { computation_status: "complete" } }),
    );
    state.adminRows = Object.fromEntries([
      ...errIds.map((id, i) => [
        id,
        { data: null, error: i < 4 ? { message: "synthetic statement timeout", code: "57014" } : { message: "synthetic fetch failure" } },
      ]),
      ...compIds.map((id) => [
        id,
        { data: adminStrategy(id, { data_quality_flags: { composite: true }, metrics_json_by_basis: null }), error: null },
      ]),
    ]);
    state.jobs = Object.fromEntries(
      compIds.map((id) => [id, [{ kind: "stitch_composite", status: "done", created_at: "2026-02-01T00:00:00.000Z" }]]),
    );

    const container = await renderPage();

    for (const id of errIds) expect(noteOf(container, `Strategy ${id}`)).toBe(PROBE_UNREADABLE);
    for (const id of compIds) expect(noteOf(container, `Strategy ${id}`)).toBe(UNBUILDABLE_COMPOSITE);
    // Every failed read is still in the server log, with its id.
    expect(
      consoleError.mock.calls.filter((call: unknown[]) => call[0] === "[factsheet] resolve(probe) — admin strategy read failed"),
    ).toHaveLength(6);
    expect(captureToSentryMock).toHaveBeenCalledTimes(1);
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      level: "error",
      tags: {
        ...OUTCOME_TAGS,
        counted_rows: "8",
        read_error: "6",
        composite_unbuildable: "2",
        malformed_series: "0",
        timeout: "0",
        read_error_codes: "57014:4,none:2",
      },
      extra: { gates: { "composite_unbuildable:headline": 2 }, malformedSources: {} },
    });
    // Tags only: no strategy id reaches the event.
    const [err, ctx] = captureToSentryMock.mock.calls[0] as [Error, unknown];
    for (const id of [...errIds, ...compIds]) {
      expect(err.message).not.toContain(id);
      expect(JSON.stringify(ctx)).not.toContain(id);
    }
  });

  it("WR01-COMPOSITE-ONLY-WARNING: an unbuildable composite alone is one event at warning, as the build's own capture is", async () => {
    state.strategies = [row("c-pre86", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = {
      "c-pre86": {
        data: adminStrategy("c-pre86", { data_quality_flags: { composite: true }, metrics_json_by_basis: null }),
        error: null,
      },
    };

    await renderPage();

    expect(captureToSentryMock).toHaveBeenCalledTimes(1);
    expect(captureToSentryMock.mock.calls[0][1]).toMatchObject({
      level: "warning",
      tags: { ...OUTCOME_TAGS, composite_unbuildable: "1", read_error: "0" },
    });
  });

  it("N3-PROBE-DEADLINE (167.2.1-REVIEW-SFH-R2 N-3): a probe whose read hangs answers 'could not check' at its deadline, aborts the read, and is counted as a timeout in the page's one event", async () => {
    // With no deadline, one hung read held its limiter slot and the whole
    // page load forever, and the post-fan-out capture never ran.
    const { FACTSHEET_PROBE_DEADLINE_MS } = await import("@/lib/factsheet/fetch-and-build-payload");
    state.strategies = [
      row("s-hung", { status: "draft", strategy_analytics: { computation_status: "complete" } }),
      row("s-fine", { status: "draft", strategy_analytics: { computation_status: "complete" } }),
    ];
    state.adminReadHangs = ["s-hung"];
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      const pending = renderPage();
      await vi.advanceTimersByTimeAsync(FACTSHEET_PROBE_DEADLINE_MS - 1);
      // Just before the deadline the hung read is still open.
      expect(state.adminAborted).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      const container = await pending;

      expect(noteOf(container, "Strategy s-hung")).toBe(PROBE_UNREADABLE);
      // The other row is unaffected: buildable, no note.
      expect(noteOf(container, "Strategy s-fine")).toBeNull();
      // The deadline reached the query as an AbortSignal.
      expect(state.adminAborted).toEqual(["s-hung"]);
      expect(consoleError).toHaveBeenCalledWith(
        "[strategies/page] factsheet probe timed out",
        expect.objectContaining({ id: "s-hung", deadlineMs: FACTSHEET_PROBE_DEADLINE_MS }),
      );
      // Its own reason in the ONE outcomes event, never a throw group.
      expect(captureToSentryMock).toHaveBeenCalledTimes(1);
      expect(captureToSentryMock.mock.calls[0][1]).toMatchObject({
        level: "error",
        tags: { ...OUTCOME_TAGS, counted_rows: "1", timeout: "1", read_error: "0" },
      });
    } finally {
      vi.useRealTimers();
      consoleWarn.mockRestore();
    }
  });

  it("N7-KIND-THROW-ONE-ROW (167.2.1-REVIEW-SFH-R2 N-7): an exhaustiveness throw from unbuildableNoteKindOf fails that row's check, never the whole list", async () => {
    // Reachable only through a type lie (a widened reason from elsewhere).
    // Outside the per-row try it rejected Promise.all, and the owner got the
    // error boundary for the entire page.
    vi.mocked(unbuildableNoteKindOf).mockImplementationOnce(() => {
      throw new Error("unbuildableNoteKindOf: unhandled reason synthetic_reason");
    });
    state.strategies = [
      row("s-lie", { status: "draft", strategy_analytics: { computation_status: "complete" } }),
      row("s-fine", { status: "draft", strategy_analytics: { computation_status: "complete" } }),
    ];
    state.adminRows = { "s-lie": onePoint("s-lie") };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-lie")).toBe(PROBE_UNREADABLE);
    expect(noteOf(container, "Strategy s-fine")).toBeNull();
    expect(consoleError).toHaveBeenCalledWith(
      "[strategies/page] factsheet probe failed",
      expect.objectContaining({ id: "s-lie" }),
    );
    // Captured with the other throws, as its own cause.
    expect(captureToSentryMock).toHaveBeenCalledTimes(1);
    const [err, ctx] = captureToSentryMock.mock.calls[0] as [Error, unknown];
    expect(err.message).toBe("unbuildableNoteKindOf: unhandled reason synthetic_reason");
    expect(ctx).toEqual({
      tags: { ...PROBE_TAGS.tags, probe_throws: "1", probe_throw_kinds: "1", group_throws: "1" },
    });
  });

  it("PROBE-NOT-COMPUTED (D-05, SFH M-5): the embed says complete but the builder's read says failed, so the row takes the uncomputed path, logged at warn", async () => {
    state.strategies = [row("c-1", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = {
      "c-1": { data: adminStrategy("c-1", { computation_status: "pending" }), error: null },
    };
    state.jobs = {
      "c-1": [
        {
          kind: "stitch_composite",
          status: "failed_final",
          error_kind: "permanent",
          created_at: "2026-02-01T00:00:00.000Z",
        },
      ],
    };

    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const container = await renderPage();

      expect(noteOf(container, "Strategy c-1")).toBe(MINT_B_CONTACT_RESOLVE);
      // 167.2.1-REVIEW-SFH M-5: the race is logged, so its rate is
      // measurable, and never captured.
      expect(consoleWarn).toHaveBeenCalledWith(
        "[strategies/page] factsheet probe found the analytics row not computed (the list embed said computed)",
        expect.objectContaining({ id: "c-1", reason: "not_computed" }),
      );
      expect(captureToSentryMock).not.toHaveBeenCalled();
    } finally {
      consoleWarn.mockRestore();
    }
  });

  // 237-REVIEW WR-03: a pending or computing row OVER a stored success is a
  // held re-run. The factsheet keeps showing its figures (Phase 190), so the
  // owner is told nothing false: no "not available yet" and no "being prepared".
  // The row is stored-result shaped exactly as `hasStoredAnalyticsResult` reads
  // it: a series, a finite headline, and success-written flags.
  const heldRerun = (id: string, status: "pending" | "computing") => ({
    data: adminStrategy(id, {
      computation_status: status,
      daily_returns: points(30),
      cumulative_return: 0.12,
      data_quality_flags: { cumulative_method: "compound" },
    }),
    error: null,
  });

  it("HELD-RERUN-PUBLISHED (237 WR-03): a published row re-running over a stored result shows no 'not available yet' note", async () => {
    state.strategies = [
      row("s-held", { status: "published", strategy_analytics: { computation_status: "computing" } }),
      row("s-held-p", { status: "published", strategy_analytics: [{ computation_status: "pending" }] }),
    ];
    state.adminRows = {
      "s-held": heldRerun("s-held", "computing"),
      "s-held-p": heldRerun("s-held-p", "pending"),
    };
    state.jobs = { "s-held": [running], "s-held-p": [running] };

    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const container = await renderPage();

      // The builder's own resolve stage answered for both rows.
      expect(state.adminStrategyReads).toEqual(["s-held", "s-held-p"]);
      expect(noteOf(container, "Strategy s-held")).toBeNull();
      expect(noteOf(container, "Strategy s-held-p")).toBeNull();
      expect(container.textContent).not.toContain(PUBLIC);
      expect(container.textContent).not.toContain(PUBLIC_UNKNOWN);
    } finally {
      consoleWarn.mockRestore();
    }
  });

  it("HELD-RERUN-PRIVATE (237 WR-03): a private row re-running over a stored result does not say 'being prepared'", async () => {
    state.strategies = [row("s-held", { status: "draft", strategy_analytics: { computation_status: "computing" } })];
    state.adminRows = { "s-held": heldRerun("s-held", "computing") };
    state.jobs = { "s-held": [running] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-held")).toBeNull();
  });

  it("FIRST-COMPUTE-PUBLISHED (237 WR-03): a published first compute still takes the uncomputed note, and is not logged as a race", async () => {
    state.strategies = [row("s-first", { status: "published", strategy_analytics: { computation_status: "computing" } })];
    state.jobs = { "s-first": [running] };

    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const container = await renderPage();

      expect(state.adminStrategyReads).toEqual(["s-first"]);
      expect(noteOf(container, "Strategy s-first")).toBe(PUBLIC_UNKNOWN);
      // The embed said computing, so `not_computed` is the expected answer,
      // not a disagreement between two reads.
      expect(consoleWarn).not.toHaveBeenCalledWith(
        "[strategies/page] factsheet probe found the analytics row not computed (the list embed said computed)",
        expect.anything(),
      );
    } finally {
      consoleWarn.mockRestore();
    }
  });

  it("NOT-PROBED-UNCOMPUTED (D-08): only the row the embed calls computed is probed", async () => {
    state.strategies = [
      row("s-a", { strategy_analytics: { computation_status: "failed" } }),
      row("s-done", { strategy_analytics: { computation_status: "complete" } }),
      row("s-b", { strategy_analytics: null }),
    ];

    await renderPage();

    expect(state.adminStrategyReads).toEqual(["s-done"]);
    // The uncomputed rows keep today's path: one RPC each, and no probe.
    expect(state.rpcCalls.map((c) => (c.args as { p_strategy_id: string }).p_strategy_id)).toEqual([
      "s-a",
      "s-b",
    ]);
  });

  it("OWNER-PREDICATE (T-167.2.1-14): the probe runs under withPublishedOrOwner with the session user id", async () => {
    state.strategies = [row("s-done", { strategy_analytics: { computation_status: "complete" } })];

    await renderPage();

    expect(state.adminOrFilters).toHaveLength(1);
    expect(state.adminOrFilters[0]).toContain(`user_id.eq.${state.user?.id}`);
  });

  it("MINT-A: an unpublished row whose computation is running says the private link shows it being prepared", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: { computation_status: "computing" } })];
    state.jobs = { "s-1": [running] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(MINT_A);
  });

  it("DEAD-ROW (WIZRESYNC round 2): a 'running' chain job 9 h old is not in progress, so the note never says 'being prepared'", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: { computation_status: "computing" } })];
    state.jobs = { "s-1": [{ ...running, created_at: isoMinutesAgo(9 * 60) }] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).not.toBe(MINT_A);
  });

  it("MINT-B: an unpublished row whose stitch failed permanently says the private link shows it not available and names the contact form", async () => {
    state.strategies = [row("c-1", { status: "draft", strategy_analytics: [{ computation_status: "pending" }] })];
    state.jobs = {
      "c-1": [
        {
          kind: "stitch_composite",
          status: "failed_final",
          error_kind: "permanent",
          created_at: "2026-02-01T00:00:00.000Z",
        },
      ],
    };

    const container = await renderPage();

    expect(noteOf(container, "Strategy c-1")).toBe(MINT_B_CONTACT_RESOLVE);
  });

  // 164.6.6.3.3 D-08 / B24: a `failed` analytics row takes the uncomputed
  // branch (never probed). Its note says analytics are not available, in the
  // recipient's own terms, and names no status, job or error.
  it("B24 ANALYTICS-FAILED private link: a draft row whose analytics failed (stitch failed, arm not_available) takes the analytics-failed note, not the MINT-B remedy note", async () => {
    state.strategies = [row("c-1", { status: "draft", strategy_analytics: [{ computation_status: "failed" }] })];
    state.jobs = {
      "c-1": [
        {
          kind: "stitch_composite",
          status: "failed_final",
          error_kind: "permanent",
          created_at: "2026-02-01T00:00:00.000Z",
        },
      ],
    };

    const container = await renderPage();

    expect(noteOf(container, "Strategy c-1")).toBe(ANALYTICS_FAILED);
    expect(state.adminStrategyReads).toEqual([]);
  });

  it("B24 ANALYTICS-FAILED public URL: a published row whose analytics failed says its public link opens a page without the numbers, whatever its jobs read says", async () => {
    state.strategies = [row("s-pub", { status: "published", strategy_analytics: { computation_status: "failed" } })];
    state.jobsError = { message: "synthetic rpc failure" };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-pub")).toBe(PUBLIC_ANALYTICS_FAILED);
    // 199-16 (D-03): the share NOTE still does not read the row's jobs (IN-04), but an
    // Analytics failed row's Health detail names the failed day, so this row makes the
    // ONE read of its own, and a failed read prints the unreadable sentence beside the note.
    expect(state.rpcCalls).toHaveLength(1);
    expect(
      container.querySelector('[data-degrade-id="strategies.compute-status-unreadable"]'),
    ).not.toBeNull();
  });

  it("B24 ANALYTICS-FAILED while a recompute runs keeps MINT-A: the recipient sees 'being prepared'", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: { computation_status: "failed" } })];
    state.jobs = { "s-1": [running] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(MINT_A);
  });

  it("B24 a computing or pending row keeps today's note: only `failed` sets the analytics-failed note", async () => {
    state.strategies = [
      row("s-comp", { status: "draft", strategy_analytics: { computation_status: "computing" } }),
      row("s-pend", { status: "draft", strategy_analytics: { computation_status: "pending" } }),
    ];
    state.jobs = {
      "s-comp": [
        { kind: "stitch_composite", status: "failed_final", error_kind: "permanent", created_at: "2026-02-01T00:00:00.000Z" },
      ],
      "s-pend": [
        { kind: "stitch_composite", status: "failed_final", error_kind: "permanent", created_at: "2026-02-01T00:00:00.000Z" },
      ],
    };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-comp")).toBe(MINT_B_CONTACT_RESOLVE);
    expect(noteOf(container, "Strategy s-pend")).toBe(MINT_B_CONTACT_RESOLVE);
  });

  it("B24 PROBE-NOT-COMPUTED race: the embed says complete but the builder's read says failed -> the analytics-failed note", async () => {
    state.strategies = [row("c-1", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = {
      "c-1": { data: adminStrategy("c-1", { computation_status: "failed" }), error: null },
    };
    state.jobs = {
      "c-1": [
        { kind: "stitch_composite", status: "failed_final", error_kind: "permanent", created_at: "2026-02-01T00:00:00.000Z" },
      ],
    };

    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const container = await renderPage();

      expect(noteOf(container, "Strategy c-1")).toBe(ANALYTICS_FAILED);
      expect(captureToSentryMock).not.toHaveBeenCalled();
    } finally {
      consoleWarn.mockRestore();
    }
  });

  it("UNREADABLE: an RPC error renders KCS12-MINT-B-UNKNOWN (founder ruling 2026-11-24, neutral unknown note) and is logged, never an in-progress claim and never a promise that numbers are coming", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: null })];
    state.jobsError = { message: "synthetic rpc failure" };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(UNREADABLE);
    // Founder ruling 2026-11-24: an unread state makes no wait promise, and the
    // note's one action, the contact form, is a link open to every role.
    expect(noteOf(container, "Strategy s-1")).not.toContain("once a computation succeeds");
    expect(noteOf(container, "Strategy s-1")).not.toContain("placeholder page");
    expect(consoleError).toHaveBeenCalledWith(
      "[strategies/page] compute-state read failed",
      expect.objectContaining({ id: "s-1", message: "synthetic rpc failure" }),
    );
    // 167.2-REVIEW-SFH M-6: captured, like the owner factsheet's identical read.
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      tags: { route: "strategies/page", stage: "compute-state" },
    });
  });

  it("UNREADABLE: an RPC that throws renders KCS12-MINT-B-UNKNOWN and is logged", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: { computation_status: "pending" } })];
    state.jobsThrow = true;

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(UNREADABLE);
    expect(consoleError).toHaveBeenCalledWith(
      "[strategies/page] compute-state read failed",
      expect.objectContaining({ id: "s-1", message: "synthetic rpc throw" }),
    );
  });

  it("PUBLIC: a published row without a computed factsheet says what its public link shows, whatever the RPC answers", async () => {
    state.strategies = [row("s-pub", { status: "published", strategy_analytics: { computation_status: "pending" } })];
    // Running would be MINT-A on a private link; the public URL renders the
    // public placeholder, which never says "being prepared".
    state.jobs = { "s-pub": [running] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-pub")).toBe(PUBLIC_UNKNOWN);
  });

  it("IN03-CONVERTED (167.2-REVIEW IN-03): a row with no members is judged by its newer chain job, not an old stitch", async () => {
    state.strategies = [row("s-1", { status: "draft", api_key_id: "k-1", strategy_analytics: null })];
    state.members = [];
    state.jobs = {
      "s-1": [
        { kind: "process_key_long", status: "running", created_at: isoMinutesAgo(5) },
        { kind: "stitch_composite", status: "failed_final", created_at: "2026-01-01T00:00:00.000Z" },
      ],
    };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(MINT_A);
  });

  it("IN05-ZERO-UNLINKED (167.2-REVIEW-R2 IN-05): no members read, NO linked key and a stitch on record keep the stitch rule, so a member chain row cannot answer for a possible composite", async () => {
    state.strategies = [row("s-1", { status: "draft", api_key_id: null, strategy_analytics: null })];
    state.members = [];
    state.jobs = {
      "s-1": [
        { kind: "process_key_long", status: "running", created_at: isoMinutesAgo(5) },
        { kind: "stitch_composite", status: "failed_final", created_at: "2026-01-01T00:00:00.000Z" },
      ],
    };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(MINT_B_RELOAD);
  });

  it("PUBLIC-NO-READ (167.2-REVIEW IN-04): a published row's note is the public-URL line whatever the arm, so its jobs are never read", async () => {
    state.strategies = [
      row("s-pub", { status: "published", strategy_analytics: { computation_status: "pending" } }),
    ];
    state.jobsError = { message: "synthetic rpc failure" };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-pub")).toBe(PUBLIC_UNKNOWN);
    // The read's answer was discarded, so a failure in it logged an error
    // about a value nobody reads.
    expect(state.rpcCalls).toEqual([]);
    expect(consoleError).not.toHaveBeenCalledWith(
      "[strategies/page] compute-state read failed",
      expect.anything(),
    );
  });

  // ── Phase 170.1 D-08 / R-1 (SC-4, R-09-26) — a finished computation that left
  // no factsheet. The kind is chosen from the ComputeState (`finished`), never
  // from the three-valued arm: failed, stalled and never_started share the
  // `not_available` arm with finished and must keep their own notes.
  //
  // Typed out, never imported (UI-SPEC § 4.2). The instruction at the end is
  // the one the factsheet body gives, and the note never promises that numbers
  // appear "once a computation succeeds".
  const FINISHED_NOT_BUILT =
    "Right now, a private link to this strategy shows that its factsheet is not available. The last computation finished, but we could not build the factsheet from its results. Use the contact form to have it checked.";
  const doneJob = { kind: "process_key_long", status: "done", created_at: "2026-02-01T00:00:00.000Z" };

  it("D-08 FINISHED-NOT-BUILT: an unpublished row whose analytics never computed but whose jobs finished says so and gives the contact-form instruction", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: { computation_status: "pending" } })];
    state.jobs = { "s-1": [doneJob] };

    const container = await renderPage();

    const note = noteOf(container, "Strategy s-1");
    expect(note).toBe(FINISHED_NOT_BUILT);
    expect(note).toMatch(/Use the contact form to have it checked\.$/);
    expect(note).not.toContain("once a computation succeeds");
    // AD-05: the instruction's pointer is a real link carrying this row's id.
    const pointers = shareNoteOf(container, "Strategy s-1")!.querySelectorAll("a");
    expect(pointers).toHaveLength(1);
    expect(pointers[0].getAttribute("href")).toBe("/contact?topic=support&strategy=s-1");
  });

  it("D-08 FINISHED-NOT-BUILT: a row with no analytics row at all takes the same note", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: null })];
    state.jobs = { "s-1": [doneJob] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(FINISHED_NOT_BUILT);
  });

  it("D-08 FINISHED-NOT-BUILT race: the embed says complete, the builder's read says not computed, and the jobs finished", async () => {
    state.strategies = [row("c-1", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = {
      "c-1": { data: adminStrategy("c-1", { computation_status: "pending" }), error: null },
    };
    state.jobs = { "c-1": [doneJob] };

    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const container = await renderPage();

      expect(noteOf(container, "Strategy c-1")).toBe(FINISHED_NOT_BUILT);
    } finally {
      consoleWarn.mockRestore();
    }
  });

  // One case per ComputeState variant. Only `finished` selects the note: if the
  // kind were taken from the arm, failed, stalled and never_started (all
  // `not_available`, like finished) would say "The last computation finished"
  // about a computation that failed, stalled or never started.
  const variants: Array<{
    variant: string;
    setup: () => void;
    expected: () => string;
  }> = [
    {
      variant: "queued",
      setup: () => {
        state.jobs = { "s-1": [{ kind: "process_key_long", status: "pending", created_at: isoMinutesAgo(2) }] };
      },
      expected: () => MINT_A,
    },
    {
      variant: "running",
      setup: () => {
        state.jobs = { "s-1": [running] };
      },
      expected: () => MINT_A,
    },
    {
      variant: "retrying",
      setup: () => {
        state.jobs = {
          "s-1": [{ kind: "process_key_long", status: "failed_retry", created_at: isoMinutesAgo(5) }],
        };
      },
      expected: () => MINT_A,
    },
    {
      variant: "stalled",
      setup: () => {
        state.jobs = {
          "s-1": [
            {
              kind: "stitch_composite",
              status: "running",
              created_at: isoMinutesAgo(60),
              claimed_at: isoMinutesAgo(60),
            },
          ],
        };
      },
      expected: () => MINT_B_RELOAD,
    },
    {
      variant: "failed",
      setup: () => {
        state.jobs = {
          "s-1": [
            {
              kind: "stitch_composite",
              status: "failed_final",
              error_kind: "permanent",
              created_at: "2026-02-01T00:00:00.000Z",
            },
          ],
        };
      },
      expected: () => MINT_B_CONTACT_RESOLVE,
    },
    {
      variant: "never_started",
      setup: () => {
        state.jobs = { "s-1": [] };
      },
      expected: () => MINT_B_LINK_KEY_EDIT,
    },
    {
      variant: "unreadable",
      setup: () => {
        state.jobsError = { message: "synthetic rpc failure" };
      },
      expected: () => UNREADABLE,
    },
  ];

  it.each(variants)(
    "D-08 R-1 VARIANT $variant: only a finished state selects the finished-not-built note",
    async ({ setup, expected }) => {
      state.strategies = [row("s-1", { status: "draft", strategy_analytics: { computation_status: "pending" } })];
      setup();

      const container = await renderPage();

      const note = noteOf(container, "Strategy s-1");
      expect(note).toBe(expected());
      expect(note).not.toBe(RETIRED_MINT_B);
      expect(note).not.toBe(FINISHED_NOT_BUILT);
      expect(note).not.toContain("The last computation finished");
    },
  );

  it("D-08 ANALYTICS-FAILED WINS: an embed reading failed keeps the analytics-failed note even when the jobs finished", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: { computation_status: "failed" } })];
    state.jobs = { "s-1": [doneJob] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(ANALYTICS_FAILED);
  });

  it("D-08 PUBLISHED-FINISHED: a published row whose jobs finished keeps its public note and reads no jobs", async () => {
    state.strategies = [row("s-pub", { status: "published", strategy_analytics: { computation_status: "pending" } })];
    state.jobs = { "s-pub": [doneJob] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-pub")).toBe(PUBLIC_UNKNOWN);
    expect(state.rpcCalls).toEqual([]);
  });

  it("D-08 COMPUTED-UNBUILDABLE keeps its own reason when the jobs finished: the finished kind never replaces a stored-results reason", async () => {
    state.strategies = [row("s-short", { status: "draft", strategy_analytics: { computation_status: "complete" } })];
    state.adminRows = {
      "s-short": { data: adminStrategy("s-short", { daily_returns: points(1) }), error: null },
    };
    state.jobs = { "s-short": [doneJob] };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-short")).toBe(UNBUILDABLE_SHORT);
  });

  it("calls the RPC once per uncomputed row with its own p_strategy_id and the shared limit", async () => {
    state.strategies = [
      row("s-a", { strategy_analytics: { computation_status: "failed" } }),
      row("s-done", { strategy_analytics: { computation_status: "complete" } }),
      row("s-b", { strategy_analytics: null }),
    ];

    await renderPage();

    // Never one unfiltered call: a null p_strategy_id returns every strategy's
    // jobs, and the window would be shared across rows.
    expect(state.rpcCalls).toEqual([
      { fn: "get_user_compute_jobs", args: { p_strategy_id: "s-a", p_limit: 100 } },
      { fn: "get_user_compute_jobs", args: { p_strategy_id: "s-b", p_limit: 100 } },
    ]);
  });

  it("renders the note after any key lines, and renders the band for a note alone", async () => {
    state.strategies = [
      row("s-key", { api_key_id: "k-1", strategy_analytics: { computation_status: "failed" } }),
      row("s-note", { strategy_analytics: { computation_status: "failed" } }),
    ];
    state.keys = [key("k-1", "bybit", "revoked")];

    const container = await renderPage();

    const bands = [...container.querySelectorAll('[data-testid="strategy-row-footer"]')];
    expect(bands).toHaveLength(2);
    expect([...bands[0].children].map((c) => c.getAttribute("data-testid"))).toEqual([
      "strategy-row-key-mark",
      "strategy-row-share-note",
    ]);
    // 199-16 (D-03): an Analytics failed row's note carries its Health detail before the
    // share note. These jobs read answers no job (a read that WORKED), so there is no day to
    // name and the detail is the undated failure line, not the unreadable sentence (199 review WR-02).
    expect(
      [...bands[1].children].map(
        (c) => c.getAttribute("data-testid") ?? c.getAttribute("data-degrade-id"),
      ),
    ).toEqual(["strategies.analytics-failed-undated", "strategy-row-share-note"]);
    // 2026-10-10 Phase 170.7 (UI-SPEC Typography): every note-row line is
    // `text-caption` weight 400 (it was `text-xs` on the card), so the share
    // note's class string moved with the note's new home.
    expect(
      bands[1].querySelector('[data-testid="strategy-row-share-note"]')?.className,
    ).toBe("text-caption font-normal text-text-muted");
  });

  const cron = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      kind: "reconcile_strategy",
      status: "done",
      created_at: new Date(Date.UTC(2026, 1, 1) - i * 60_000).toISOString(),
    }));

  it("REASK (167.2-REVIEW-SFH M-5): a full 100-row window of cron rows re-asks once at the RPC cap and states the real arm", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: null })];
    state.jobs = { "s-1": cron(100) };

    const container = await renderPage();

    expect(state.rpcCalls.map((c) => (c.args as { p_limit: number }).p_limit)).toEqual([100, 1000]);
    // Exhaustive at 1000 with no chain job: never started, not "unreadable".
    expect(noteOf(container, "Strategy s-1")).toBe(MINT_B_LINK_KEY_EDIT);
  });

  it("WINDOW-FULL (167.2-REVIEW-SFH M-5): a window still full at the cap renders KCS12-MINT-B-UNKNOWN and is logged and captured as its own case", async () => {
    state.strategies = [row("s-1", { status: "draft", strategy_analytics: null })];
    state.jobs = { "s-1": cron(1000) };

    const container = await renderPage();

    expect(noteOf(container, "Strategy s-1")).toBe(UNREADABLE);
    expect(consoleError).toHaveBeenCalledWith(
      "[strategies/page] compute-state window full",
      expect.objectContaining({ id: "s-1" }),
    );
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      tags: { route: "strategies/page", stage: "compute-state-window-full" },
    });
  });

  // ── Phase 238 FACT-05 (NEVERCOMPUTED): a row that never computed, failed or
  // stalled never tells its owner to wait. The note names the action the row's
  // remedy names (founder ruling "FACT-05: the note wording", (a) Reuse the
  // remedy), one case per state. Each asserts the whole sentence, the exact link
  // count and href, and the four phrases that promise a wait.
  describe("NEVERCOMPUTED: an unpublished row whose link shows 'not available' names its action", () => {
    const FORBIDDEN = ["yet", "once a computation succeeds", "appear there", "no computation is running"];
    const expectNoWait = (note: string | null) => {
      for (const phrase of FORBIDDEN) expect(note).not.toContain(phrase);
    };
    const linksOf = (container: HTMLElement, name: string) =>
      [...shareNoteOf(container, name)!.querySelectorAll("a")].map((a) => a.getAttribute("href"));

    it("failed (permanent): the contact form, the one link on `contact form`", async () => {
      state.strategies = [
        row("n-fail", { status: "draft", strategy_analytics: { computation_status: "pending" } }),
      ];
      state.jobs = {
        "n-fail": [
          {
            kind: "stitch_composite",
            status: "failed_final",
            error_kind: "permanent",
            created_at: "2026-02-01T00:00:00.000Z",
          },
        ],
      };

      const container = await renderPage();

      const note = noteOf(container, "Strategy n-fail");
      expect(note).toBe(MINT_B_CONTACT_RESOLVE);
      expect(linksOf(container, "Strategy n-fail")).toEqual(["/contact?topic=support&strategy=n-fail"]);
      expect(shareNoteOf(container, "Strategy n-fail")!.querySelector("a")!.textContent).toBe("contact form");
      expectNoWait(note);
    });

    it("stalled (single key, a stitch heartbeat gone quiet): Resync on the edit page, the one link on `edit page`", async () => {
      // Stall is stitch-only (`isStitchStalled`): a running stitch whose heartbeat
      // (claimed_at, no member_progress_at) is older than STALL_THRESHOLD_MS. A
      // linked key makes the shape `single` whatever the stitch history.
      state.strategies = [
        row("n-stall", {
          status: "draft",
          api_key_id: "k-n-stall",
          strategy_analytics: { computation_status: "pending" },
        }),
      ];
      state.jobs = {
        "n-stall": [
          {
            kind: "stitch_composite",
            status: "running",
            created_at: isoMinutesAgo(60),
            claimed_at: isoMinutesAgo(60),
          },
        ],
      };

      const container = await renderPage();

      const note = noteOf(container, "Strategy n-stall");
      expect(note).toBe(MINT_B_RESYNC_EDIT);
      expect(linksOf(container, "Strategy n-stall")).toEqual(["/strategies/n-stall/edit"]);
      expect(shareNoteOf(container, "Strategy n-stall")!.querySelector("a")!.textContent).toBe("edit page");
      expectNoWait(note);
    });

    it("never_started (no key, no members, no jobs): Change key on the edit page, one edit link", async () => {
      state.strategies = [
        row("n-new", { status: "draft", strategy_analytics: { computation_status: "pending" } }),
      ];
      state.jobs = { "n-new": [] };

      const container = await renderPage();

      const note = noteOf(container, "Strategy n-new");
      expect(note).toBe(MINT_B_LINK_KEY_EDIT);
      expect(linksOf(container, "Strategy n-new")).toEqual(["/strategies/n-new/edit"]);
      expectNoWait(note);
    });
  });
});

describe("StrategiesPage — an errored read is never rendered as healthy or empty (167.2-REVIEW-SFH H-1, H-3)", () => {
  // Hand-typed from the UI-SPEC review-fix rows, never imported.
  const LIST_UNREADABLE = "We could not load your strategies. Reload this page to try again.";
  const KEY_STATUS_UNREADABLE =
    "We could not check key status right now. Open a strategy to see its keys.";

  it("H1-LIST-ERROR: a failed list read renders the load-failure line, never \"No strategies yet\", and is logged and captured", async () => {
    state.strategiesError = { message: "synthetic list failure" };

    const container = await renderPage();

    expect(container.textContent).toContain(LIST_UNREADABLE);
    expect(container.textContent).not.toContain("No strategies yet");
    expect(container.textContent).not.toContain("Create your first strategy");
    expect(consoleError).toHaveBeenCalledWith(
      "[strategies/page] strategies read failed",
      "synthetic list failure",
    );
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      tags: { route: "strategies/page", stage: "list" },
    });
  });

  it("R2-IN03-NULL-DATA: a list read answering data null with no error is unreadable, never \"No strategies yet\", and is logged and captured", async () => {
    state.strategies = null;

    const container = await renderPage();

    expect(container.textContent).toContain(LIST_UNREADABLE);
    expect(container.textContent).not.toContain("No strategies yet");
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      tags: { route: "strategies/page", stage: "list" },
    });
  });

  it("H1-CONTROL: a clean empty list still says \"No strategies yet\" and shows no load-failure line", async () => {
    const container = await renderPage();
    expect(container.textContent).toContain("No strategies yet");
    expect(container.textContent).not.toContain(LIST_UNREADABLE);
  });

  it("H3-KEYS-ERROR: a failed key-status read says the status could not be checked, and is captured", async () => {
    state.strategies = [row("s-1", { api_key_id: "k-1" })];
    state.keysError = { message: "synthetic read failure" };

    const container = await renderPage();

    expect(container.textContent).toContain(KEY_STATUS_UNREADABLE);
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      tags: { route: "strategies/page", stage: "key-status" },
    });
  });

  it("H3-MEMBERS-ERROR: a failed member read says the status could not be checked, and is captured", async () => {
    state.strategies = [row("c-1", { api_key_id: null })];
    state.membersError = { message: "synthetic member read failure" };

    const container = await renderPage();

    expect(container.textContent).toContain(KEY_STATUS_UNREADABLE);
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      tags: { route: "strategies/page", stage: "strategy-keys" },
    });
  });

  it("H3-CONTROL: clean key reads show no such line (an absent pill still means healthy)", async () => {
    state.strategies = [row("s-1", { api_key_id: "k-1" })];
    state.keys = [key("k-1", "bybit", "complete")];

    const container = await renderPage();

    expect(container.textContent).not.toContain(KEY_STATUS_UNREADABLE);
    expect(captureToSentryMock).not.toHaveBeenCalled();
  });
});

/**
 * Phase 164.6.6.3.1 D-05/D-06 — the live-link read behind "Manage private link".
 *
 * WHY these assertions: the row may claim a live link only for a link the page
 * CONFIRMED. So the read is ONE batched `.in()` over the unpublished ids (no
 * per-row read, no read at all with nothing to ask about), it selects two
 * columns and never the token inputs (`nonce`, `generation`), and when it fails
 * the failure is logged and captured with TAGS ONLY (no id, no row), because an
 * unlogged failure would read as "no link" and a logged one carrying ids would
 * leak them. The fail-closed half (every row reads "Get private link") is in
 * page.share-affordance.test.tsx, where the row probe records `hasActiveShare`.
 * Literals are typed here, never imported.
 */
describe("StrategiesPage — the strategy_shares read (164.6.6.3.1 D-05/D-06)", () => {
  const shareCalls = () => state.calls.filter((c) => c.table === "strategy_shares");

  it("D-05: one strategy_shares read carries every unpublished id and no published id", async () => {
    state.strategies = [
      row("s-draft-1"),
      row("s-pub", { status: "published" }),
      row("s-draft-2"),
      row("s-pending", { status: "pending_review" }),
    ];

    await renderPage();

    const ins = shareCalls().filter((c) => c.op === "in");
    expect(ins, "exactly one batched read, never one per row").toHaveLength(1);
    expect(ins[0].args[0]).toBe("strategy_id");
    expect([...(ins[0].args[1] as string[])].sort()).toEqual(
      ["s-draft-1", "s-draft-2", "s-pending"],
    );
    expect(ins[0].args[1]).not.toContain("s-pub");
    const selects = shareCalls().filter((c) => c.op === "select");
    expect(selects).toHaveLength(1);
    // Two columns, never `nonce` or `generation` (the MAC inputs).
    expect(selects[0].args).toEqual(["strategy_id, revoked_at"]);
  });

  it("zero unpublished rows issue no strategy_shares read", async () => {
    state.strategies = [
      row("s-pub-1", { status: "published" }),
      row("s-pub-2", { status: "published" }),
    ];

    await renderPage();

    expect(shareCalls()).toEqual([]);
  });

  it("D-06: a failed share read is logged and captured with tags only", async () => {
    state.strategies = [row("s-draft-1"), row("s-draft-2")];
    state.sharesError = { message: "synthetic share read failure" };

    await renderPage();

    expect(consoleError).toHaveBeenCalledWith(
      "[strategies/page] active-share read failed",
      "synthetic share read failure",
    );
    const captured = captureToSentryMock.mock.calls.filter(
      (c) => (c[1] as { tags?: { stage?: string } })?.tags?.stage === "active-share",
    );
    expect(captured).toHaveLength(1);
    expect(captured[0][0]).toBeInstanceOf(Error);
    expect(captured[0][1]).toEqual({
      tags: { route: "strategies/page", stage: "active-share" },
    });
    // Neither the message nor the context may carry a strategy id.
    const blob = JSON.stringify([
      (captured[0][0] as Error).message,
      captured[0][1],
    ]);
    expect(blob).not.toContain("s-draft-1");
    expect(blob).not.toContain("s-draft-2");
  });

  it("D-06: a non-array answer is a failure too", async () => {
    state.strategies = [row("s-draft-1")];
    state.sharesAnswer = { data: null, error: null };

    await renderPage();

    expect(consoleError).toHaveBeenCalledWith(
      "[strategies/page] active-share read failed",
      "strategy_shares read returned a non-array answer",
    );
    const captured = captureToSentryMock.mock.calls.filter(
      (c) => (c[1] as { tags?: { stage?: string } })?.tags?.stage === "active-share",
    );
    expect(captured).toHaveLength(1);
    expect(captured[0][1]).toEqual({
      tags: { route: "strategies/page", stage: "active-share" },
    });
  });

  it("a healthy share read logs and captures nothing under active-share", async () => {
    state.strategies = [row("s-draft-1")];
    state.shares = [{ strategy_id: "s-draft-1", revoked_at: null }];

    await renderPage();

    expect(consoleError).not.toHaveBeenCalledWith(
      "[strategies/page] active-share read failed",
      expect.anything(),
    );
    expect(
      captureToSentryMock.mock.calls.filter(
        (c) => (c[1] as { tags?: { stage?: string } })?.tags?.stage === "active-share",
      ),
    ).toEqual([]);
  });
});
