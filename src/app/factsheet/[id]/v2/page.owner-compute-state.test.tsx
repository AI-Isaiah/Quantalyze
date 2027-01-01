/** @vitest-environment jsdom */
/**
 * Phase 167.2 / KCS-09 — the OWNER lane of the pending factsheet states what
 * is actually happening to the strategy's computation.
 *
 * The measured trigger: a three-member composite whose `stitch_composite` job
 * had failed permanently, while this page told its owner the factsheet was
 * "still computing". The founder's words are the acceptance test: "It should
 * clearly say what is happening." So TRIGGER-SHAPE below asserts the red
 * permanent-failure line AND the absence of every in-progress phrase.
 *
 * Harness: module mocks, STATE and the request-client pattern are COPIED from
 * page.owner-lane.test.tsx (that file stays unedited, D-04 / SL-1). The one
 * addition is an `rpc` member on THIS file's request mock, which records
 * `[name, args]` and answers from a queued `{ data, error }`. `unstable_cache`
 * stays a SPY so the owner pending render can be proven to reach the shared
 * cache zero times.
 *
 * Every expected string is typed HERE as a literal, never imported from the
 * copy module (oracle independence, the 167 D-11 house convention).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound() called");
  },
}));
vi.mock("next/cache", () => ({
  unstable_cache: vi.fn((fn: (...args: unknown[]) => unknown) => fn),
}));
vi.mock("@/lib/visibility", async () => {
  const actual = await vi.importActual<typeof import("@/lib/visibility")>(
    "@/lib/visibility",
  );
  return { ...actual };
});
// deriveComputeState runs FOR REAL (a passthrough spy). One case overrides a
// single answer: KCS09-RUN-UNKNOWN is unreachable through the RPC selection,
// because every kind the selection can pick has a known phase (see that case).
vi.mock("@/lib/compute-state", async () => {
  const actual = await vi.importActual<typeof import("@/lib/compute-state")>(
    "@/lib/compute-state",
  );
  return { ...actual, deriveComputeState: vi.fn(actual.deriveComputeState) };
});
// Phase 167.2.1 (D-06): a PARTIAL mock. The builder and the cached wrapper's
// callee stay real; the owner lane's reason-carrying builder and the
// buildability probe are passthrough spies, so a case can prove on which lane,
// and how often, the page asks each (167.2.1-REVIEW WR-03: the owner lane
// builds once and never probes).
vi.mock("@/lib/factsheet/fetch-and-build-payload", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/factsheet/fetch-and-build-payload")
  >("@/lib/factsheet/fetch-and-build-payload");
  return {
    ...actual,
    fetchAndBuildPayloadWithReason: vi.fn(actual.fetchAndBuildPayloadWithReason),
    probeFactsheetBuildable: vi.fn(actual.probeFactsheetBuildable),
  };
});
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/queries", () => ({
  readPublicVerificationSignals: vi.fn(),
}));

import FactsheetV2Page from "./page";
import { OwnerUnpublishedPanel } from "./FactsheetView";
import { unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readPublicVerificationSignals } from "@/lib/queries";
import { captureToSentry } from "@/lib/sentry-capture";
import { deriveComputeState } from "@/lib/compute-state";
import { degradePlainText, degradeSegments } from "@/lib/degrade-warnings";
import { withPublishedOnly } from "@/lib/visibility";
import {
  fetchAndBuildPayloadWithReason,
  probeFactsheetBuildable,
} from "@/lib/factsheet/fetch-and-build-payload";

// --- Fixtures ---------------------------------------------------------------

/** Synthetic ids only (public repo). */
const STRATEGY_ID = "00000000-0000-4000-8000-0000000000a1";
const OWNER_UID = "00000000-0000-4000-8000-0000000000b1";
const STRATEGY_NAME = "Example Composite";

/** The server clock the fixtures are anchored to. */
const NOW_ISO = "2026-09-24T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const minutesAgo = (m: number) => new Date(NOW_MS - m * 60_000).toISOString();

// Locked copy, typed as literals (UI-SPEC § KCS-09).
// 199-18 (SC-4): the failed and stalled lines name the day of the last attempt. Every fixture job
// below is minutes before NOW_ISO, so its day is Sep 24, 2026 (UTC).
const FAIL_PERMANENT =
  "The last computation, on Sep\u00a024,\u00a02026, stopped on a problem that retrying alone will not resolve.";
const CONTACT_PERMANENT = "Use the contact form to have it resolved.";
const RELOAD = "Reload this page to see the latest status.";
const CONTACT_CHECK = "Use the contact form to have it checked.";
const RETRY_READ = "Reload this page to try again.";
const UNREADABLE_LINE =
  "We could not read this strategy's computation status.";
const FAIL_TRANSIENT =
  "The last computation, on Sep\u00a024,\u00a02026, stopped after its automatic retries ran out.";
const SHAPE_SINGLE =
  "Start a new computation with Resync on this strategy's edit page. Use the contact form if it does not complete.";
const SHAPE_UNLINKED =
  "Link a key with Change key… on this strategy's edit page (add one on your Profile API keys tab first if you have none) to start a new computation. Use the contact form if it does not complete.";
const SHAPE_COMPOSITE =
  "A composite strategy has no self-serve re-run. Use the contact form to start a new computation.";
const SHAPE_CSV =
  "A CSV strategy's data is fixed at upload. To publish a corrected series, upload a new CSV strategy, or use the contact form.";
const EXCHANGES_KEY = "Check its key on the Exchanges page.";
const EDIT_HREF = `/strategies/${STRATEGY_ID}/edit`;
// Phase 164.6.6.3.5 DOMAINONE (AD-05): the pointer phrase links the contact
// form, same tab, carrying the strategy id. Hand-typed, never built by contactHref.
const CONTACT_HREF = `/contact?topic=support&strategy=${STRATEGY_ID}`;
const CSV_WIZARD_HREF = "/strategies/new/wizard?source=csv";
/** A linked single key (synthetic). */
const LINKED_KEY_ID = "00000000-0000-4000-8000-0000000000c1";
const IN_PROGRESS_PHRASES = [
  "still computing",
  "being prepared",
  "being computed",
] as const;

type JobRow = {
  kind: string;
  status: string;
  error_kind?: string | null;
  claimed_at?: string | null;
  created_at: string;
  metadata?: Record<string, unknown> | null;
};

function job(row: JobRow): JobRow {
  return { error_kind: null, claimed_at: null, metadata: null, ...row };
}

/** The measured trigger shape: the stitch failed permanently, after two
 *  older chain rows that finished. */
const TRIGGER_ROWS: JobRow[] = [
  job({
    kind: "stitch_composite",
    status: "failed_final",
    error_kind: "permanent",
    created_at: minutesAgo(30),
  }),
  job({ kind: "derive_broker_dailies", status: "done", created_at: minutesAgo(90) }),
  job({ kind: "process_key_long", status: "done", created_at: minutesAgo(120) }),
];

// --- Switchable request/admin state -----------------------------------------

const STATE = {
  sessionUser: null as { id: string } | null,
  publishedRow: null as unknown,
  ownerRow: null as unknown,
  adminRow: null as unknown,
  /** The error the service-role `strategies` read answers with, if any. */
  adminError: null as unknown,
  /** The queued answer of the request client's `rpc`. */
  rpcResult: { data: [] as unknown, error: null as unknown },
  /** When true the request client carries NO `rpc` member (a throw). */
  rpcMissing: false,
  /** The owner's `profiles.role` (WR-01): the default is the manager the older cases assume. */
  profileRole: "manager" as string | null,
  /** The error the owner's `profiles` read answers with, if any (R2-01). */
  profileError: null as unknown,
  /** The head-count answer of `strategy_keys` on the request client. */
  memberCountResult: { count: 0 as number | null, error: null as unknown },
  observed: {
    rpcCalls: [] as Array<[string, unknown]>,
    /** Tables named by `.from()` on the request client, in call order. */
    requestTables: [] as string[],
    /** Tables named by `.from()` on the service-role client, in call order. */
    adminTables: [] as string[],
    /** The `.eq(column, value)` arguments of the request client's `profiles` reads. */
    profileEqCalls: [] as Array<[string, unknown]>,
  },
};

const getUserSpy = vi.fn();

function mockRequestClient() {
  const client: Record<string, unknown> = {
    auth: { getUser: getUserSpy },
    from: (table: string) => {
      STATE.observed.requestTables.push(table);
      if (table === "strategy_keys") {
        // A head count is awaited on the builder itself.
        const countChain = {
          select: () => countChain,
          eq: () => countChain,
          then: (
            resolve: (v: unknown) => unknown,
            reject?: (e: unknown) => unknown,
          ) => Promise.resolve(STATE.memberCountResult).then(resolve, reject),
        };
        return countChain;
      }
      let sawOr = false;
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          if (table === "profiles") STATE.observed.profileEqCalls.push([column, value]);
          return chain;
        },
        neq: () => chain,
        or: () => {
          sawOr = true;
          return chain;
        },
        // Phase 237 (FACT-04): the owner lane reads the latest
        // `strategy_verifications` row (select/eq/order/limit/maybeSingle). These
        // pending drafts have none, so it answers no row and no error.
        order: () => chain,
        limit: () => chain,
        maybeSingle: () =>
          Promise.resolve(
            table === "strategy_verifications"
              ? { data: null, error: null }
              : table === "profiles"
                ? STATE.profileError
                  ? { data: null, error: STATE.profileError }
                  : { data: STATE.profileRole ? { role: STATE.profileRole } : null, error: null }
              : sawOr
                ? { data: STATE.ownerRow, error: null }
                : { data: STATE.publishedRow, error: null },
          ),
      };
      return chain;
    },
  };
  if (!STATE.rpcMissing) {
    client.rpc = (name: string, args: unknown) => {
      STATE.observed.rpcCalls.push([name, args]);
      // 167.2-REVIEW-SFH M-5: the RPC honours `p_limit`, so a full first
      // window and the one wider re-ask can be told apart.
      const limit = (args as { p_limit?: number } | null)?.p_limit;
      const { data, error } = STATE.rpcResult;
      return Promise.resolve({
        data: Array.isArray(data) && typeof limit === "number" ? data.slice(0, limit) : data,
        error,
      });
    };
  }
  return client;
}

function mockAdmin(): SupabaseClient {
  const from = (table: string) => {
    STATE.observed.adminTables.push(table);
    const chain = {
      select: () => chain,
      eq: () => chain,
      or: () => chain,
      // Phase 167.2.1: the composite read (`csv_daily_returns`, ordered and
      // limited) answers no rows. `strategy_analytics_series` has none either
      // (its `maybeSingle` below answers null for every table but strategies).
      order: () => chain,
      limit: () => Promise.resolve({ data: [], error: null }),
      maybeSingle: () =>
        Promise.resolve(
          table === "strategies"
            ? { data: STATE.adminError ? null : STATE.adminRow, error: STATE.adminError }
            : { data: null, error: null },
        ),
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

/** Owner draft whose admin build yields NO payload → the pending branch. */
function givenOwnerPendingDraft(ownerRowExtra: Record<string, unknown> = {}) {
  STATE.sessionUser = { id: OWNER_UID };
  STATE.publishedRow = null;
  STATE.ownerRow = {
    id: STRATEGY_ID,
    name: STRATEGY_NAME,
    codename: null,
    disclosure_tier: "exploratory",
    status: "draft",
    capital_ownership: null,
    source: "api",
    api_key_id: LINKED_KEY_ID,
    strategy_analytics: { computed_at: "2026-09-01T00:00:00.000Z" },
    ...ownerRowExtra,
  };
  // Lineage (Phase 167.2.1, D-05 and D-06): this default was `null`. The owner
  // lane now asks the buildability probe on its null-payload path, and a probe
  // that finds no row answers `not_visible`, which renders KCS12-UNREADABLE
  // (D-05), so a null default would silently move SHARE-NOTE-A and
  // SHARE-NOTE-B. An UNCOMPUTED row keeps the builder at null and makes the
  // probe answer `not_computed`, which keeps today's arm-derived note. It is
  // also the realistic shape of a pending draft.
  STATE.adminRow = adminRowWith({ computation_status: "computing" });
}

/** The admin read's strategy row, with an embedded analytics row. */
function adminRowWith(analytics: Record<string, unknown>) {
  return {
    id: STRATEGY_ID,
    name: STRATEGY_NAME,
    codename: null,
    disclosure_tier: "exploratory",
    status: "draft",
    markets: ["BTC"],
    strategy_types: ["options"],
    description: null,
    subtypes: [],
    supported_exchanges: ["deribit"],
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
      computed_at: "2026-09-01T00:00:00.000Z",
      data_quality_flags: {},
      metrics_json_by_basis: null,
      ...analytics,
    },
  };
}

function givenJobs(rows: unknown[]) {
  STATE.rpcResult = { data: rows, error: null };
}

async function renderOwnerPending() {
  const jsx = await FactsheetV2Page({
    params: Promise.resolve({ id: STRATEGY_ID }),
  });
  const { container } = render(jsx as ReactElement);
  const section = container.querySelector(
    'section[aria-label="Computation status"]',
  );
  const paragraphs = section ? Array.from(section.querySelectorAll("p")) : [];
  return {
    container,
    section,
    stateLine: paragraphs[0] ?? null,
    remedyLine: paragraphs[1] ?? null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW_MS);
  STATE.sessionUser = null;
  STATE.publishedRow = null;
  STATE.ownerRow = null;
  STATE.adminRow = null;
  STATE.adminError = null;
  STATE.rpcResult = { data: [], error: null };
  STATE.rpcMissing = false;
  STATE.profileRole = "manager";
  STATE.profileError = null;
  STATE.memberCountResult = { count: 0, error: null };
  STATE.observed.rpcCalls = [];
  STATE.observed.requestTables = [];
  STATE.observed.adminTables = [];
  STATE.observed.profileEqCalls = [];

  getUserSpy.mockImplementation(async () => ({
    data: { user: STATE.sessionUser },
    error: null,
  }));
  vi.mocked(createClient).mockImplementation(
    async () => mockRequestClient() as never,
  );
  vi.mocked(createAdminClient).mockImplementation(() => mockAdmin() as never);
  vi.mocked(readPublicVerificationSignals).mockResolvedValue(
    new Map() as never,
  );
});

// ---------------------------------------------------------------------------

describe("KCS-09 — the owner pending page states the trigger shape's real state", () => {
  it("TRIGGER-SHAPE: a permanently failed stitch renders the red permanent line and the support remedy, never an in-progress claim", async () => {
    givenOwnerPendingDraft();
    givenJobs(TRIGGER_ROWS);

    const { container, section, stateLine, remedyLine } =
      await renderOwnerPending();

    expect(section, "the owner pending render must carry the status section").not.toBeNull();
    expect(stateLine!.textContent).toBe(FAIL_PERMANENT);
    expect(stateLine!.className).toContain("text-negative");
    expect(remedyLine!.textContent).toBe(CONTACT_PERMANENT);
    expect(remedyLine!.className).not.toContain("italic");
    // The pointer is one same-tab link to the contact form with the strategy id.
    const pointers = remedyLine!.querySelectorAll("a");
    expect(pointers).toHaveLength(1);
    expect(pointers[0].textContent).toBe("contact form");
    expect(pointers[0].getAttribute("href")).toBe(CONTACT_HREF);
    expect(pointers[0].getAttribute("target")).toBeNull();
    expect(remedyLine!.textContent).not.toMatch(/@quantalyze\./);

    const text = container.textContent ?? "";
    for (const phrase of IN_PROGRESS_PHRASES) {
      expect(
        text,
        `a permanently failed computation must never read as "${phrase}"`,
      ).not.toContain(phrase);
    }

    // The read is the owner-scoped RPC over the shared 100-row window.
    expect(STATE.observed.rpcCalls).toEqual([
      ["get_user_compute_jobs", { p_strategy_id: STRATEGY_ID, p_limit: 100 }],
    ]);
    // D-04: the owner pending render never reaches the shared, id-keyed cache.
    expect(vi.mocked(unstable_cache)).toHaveBeenCalledTimes(0);
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
  });
});

describe("Phase 201 D-09 - the owner pending heading names the strategy through the resolver", () => {
  // Visibility fact: the owner lane's signature read is `withPublishedOrOwner`, so the
  // row is published or the viewer's own, and the resolver is told it is visible.
  it("prints the real name of the owner's pending draft", async () => {
    givenOwnerPendingDraft({ name: "Draft Alpha", codename: "DA-1" });
    givenJobs([]);
    const { container } = await renderOwnerPending();
    expect(container.querySelector("h1")!.textContent).toBe("Draft Alpha");
  });

  it("a whitespace-only name falls through to the codename", async () => {
    givenOwnerPendingDraft({ name: "   ", codename: "DA-1" });
    givenJobs([]);
    const { container } = await renderOwnerPending();
    expect(container.querySelector("h1")!.textContent).toBe("DA-1");
  });
});

// ---------------------------------------------------------------------------
// Task 2 — every KCS09 row, the KCS21 shape remedies, and the unreadable degrade
// ---------------------------------------------------------------------------

type ToneClass = "text-text-secondary" | "text-warning" | "text-negative";

/** A stitch row with member progress (the composite fetch phase). */
function stitchRunning(
  statuses: readonly string[],
  heartbeatMinutesAgo: number,
): JobRow {
  return job({
    kind: "stitch_composite",
    status: "running",
    claimed_at: minutesAgo(heartbeatMinutesAgo + 5),
    created_at: minutesAgo(heartbeatMinutesAgo + 5),
    metadata: {
      member_progress: statuses.map((status, i) => ({
        seq: i + 1,
        exchange: "binance",
        label: `Key ${i + 1}`,
        status,
      })),
      member_progress_at: minutesAgo(heartbeatMinutesAgo),
    },
  });
}

const chainJob = (kind: string, status: string, errorKind: string | null = null) =>
  job({ kind, status, error_kind: errorKind, created_at: minutesAgo(10) });

/**
 * One case per KCS09 row. `memberCount` sets the strategy_keys head count
 * (0 = single-key API strategy with a linked key, the default owner row; 3 = a
 * composite). Expected text is typed as a literal per row.
 */
const STATE_ROWS: ReadonlyArray<{
  id: string;
  rows: JobRow[];
  memberCount?: number;
  line: string;
  tone: ToneClass;
  remedy: string;
}> = [
  {
    id: "KCS09-QUEUED (pending)",
    rows: [chainJob("compute_analytics_from_csv", "pending")],
    line: "A computation for this strategy is queued and has not started yet.",
    tone: "text-text-secondary",
    remedy: RELOAD,
  },
  {
    id: "KCS09-QUEUED (done_pending_children, KCS-19)",
    rows: [chainJob("derive_broker_dailies", "done_pending_children")],
    line: "A computation for this strategy is queued and has not started yet.",
    tone: "text-text-secondary",
    remedy: RELOAD,
  },
  {
    id: "KCS09-RETRYING",
    rows: [chainJob("sync_trades", "failed_retry", "transient")],
    line: "The last attempt hit a temporary problem, and the service is retrying it automatically.",
    tone: "text-warning",
    remedy: RELOAD,
  },
  {
    id: "KCS09-RUN-FETCH",
    rows: [chainJob("process_key_long", "running")],
    line: "Fetching this strategy's trades from the exchange.",
    tone: "text-text-secondary",
    remedy: RELOAD,
  },
  {
    id: "KCS09-RUN-MEMBER (two successful + one in_process -> key 3 of 3)",
    rows: [stitchRunning(["successful", "successful", "in_process"], 1)],
    memberCount: 3,
    line: "Fetching trades for this composite strategy: key 3 of 3.",
    tone: "text-text-secondary",
    remedy: RELOAD,
  },
  {
    id: "KCS09-RUN-COMPUTE",
    rows: [chainJob("compute_analytics_from_csv", "running")],
    line: "Computing this strategy's analytics from its trades.",
    tone: "text-text-secondary",
    remedy: RELOAD,
  },
  {
    id: "KCS09-STALLED (stitch heartbeat older than 12 minutes)",
    rows: [stitchRunning(["successful", "in_process", "waiting"], 13)],
    memberCount: 3,
    line: "The last computation, on Sep\u00a024,\u00a02026, for this composite strategy stopped reporting progress more than 12 minutes ago.",
    tone: "text-warning",
    remedy: SHAPE_COMPOSITE,
  },
  {
    id: "KCS09-FAIL-PERMANENT",
    rows: [chainJob("derive_broker_dailies", "failed_final", "permanent")],
    line: FAIL_PERMANENT,
    tone: "text-negative",
    remedy: CONTACT_PERMANENT,
  },
  {
    id: "KCS09-FAIL-TRANSIENT",
    rows: [chainJob("derive_broker_dailies", "failed_final", "transient")],
    line: FAIL_TRANSIENT,
    tone: "text-warning",
    remedy: SHAPE_SINGLE,
  },
  {
    id: "KCS09-FAIL-ORPHANED",
    rows: [chainJob("process_key_long", "failed_final", "orphaned")],
    line: "The last computation, on Sep\u00a024,\u00a02026, stopped before it finished because the process running it went away.",
    tone: "text-warning",
    remedy: SHAPE_SINGLE,
  },
  {
    id: "KCS09-FAIL-UNKNOWN",
    rows: [chainJob("compute_analytics_from_csv", "failed_final", "unknown")],
    line: "The last computation, on Sep\u00a024,\u00a02026, stopped, and the service could not tell why.",
    tone: "text-warning",
    remedy: SHAPE_SINGLE,
  },
  {
    id: "KCS09-FAIL-OTHER (error_kind null)",
    rows: [chainJob("compute_analytics_from_csv", "failed_final", null)],
    line: "The last computation, on Sep\u00a024,\u00a02026, did not finish.",
    tone: "text-warning",
    remedy: SHAPE_SINGLE,
  },
  {
    id: "KCS09-FINISHED",
    rows: [chainJob("compute_analytics_from_csv", "done")],
    line: "The last computation finished, but we could not build the factsheet from its results.",
    tone: "text-warning",
    remedy: CONTACT_CHECK,
  },
  {
    id: "KCS09-NEVER (empty, exhaustive read)",
    rows: [],
    line: "No computation is running for this strategy, and none is on record.",
    tone: "text-text-secondary",
    remedy: SHAPE_SINGLE,
  },
];

describe("KCS-09 — every derived state renders exactly one state line and one remedy line", () => {
  it.each(STATE_ROWS)("$id", async ({ rows, memberCount, line, tone, remedy }) => {
    givenOwnerPendingDraft();
    givenJobs(rows);
    STATE.memberCountResult = { count: memberCount ?? 0, error: null };

    const { section, stateLine, remedyLine } = await renderOwnerPending();

    expect(section!.querySelectorAll("p")).toHaveLength(2);
    expect(stateLine!.textContent).toBe(line);
    expect(stateLine!.className).toBe(`mt-6 text-fixed-13 ${tone}`);
    expect(remedyLine!.textContent).toBe(remedy);
    expect(remedyLine!.className).toBe("mt-3 text-fixed-12 text-text-muted");
    expect(vi.mocked(unstable_cache)).toHaveBeenCalledTimes(0);
  });

  it("KCS09-RUN-UNKNOWN: a running state with an unrecognised phase renders the neutral working line", async () => {
    // Unreachable through the RPC selection today: every kind the selection
    // can pick (stitch_composite and the five factsheet-chain kinds) maps to a
    // known phase, and a row of any other kind is never selected (KCS-20).
    // The derivation still owns the row (KCS-08), so the page's rendering of
    // it is pinned by overriding one derivation answer.
    givenOwnerPendingDraft();
    givenJobs([chainJob("compute_analytics_from_csv", "running")]);
    vi.mocked(deriveComputeState).mockReturnValueOnce({
      state: "running",
      phase: "unknown",
    });

    const { stateLine, remedyLine } = await renderOwnerPending();

    expect(stateLine!.textContent).toBe(
      "The analytics service is working on this strategy.",
    );
    expect(stateLine!.className).toBe("mt-6 text-fixed-13 text-text-secondary");
    expect(remedyLine!.textContent).toBe(RELOAD);
  });

  it("KCS-20: a newer done reconcile_strategy row does not hide a failed chain job", async () => {
    givenOwnerPendingDraft();
    givenJobs([
      job({ kind: "reconcile_strategy", status: "done", created_at: minutesAgo(2) }),
      job({
        kind: "derive_broker_dailies",
        status: "failed_final",
        error_kind: "transient",
        created_at: minutesAgo(60),
      }),
    ]);

    const { stateLine } = await renderOwnerPending();

    expect(stateLine!.textContent).toBe(FAIL_TRANSIENT);
    expect(stateLine!.textContent).not.toContain("finished");
  });
});

describe("KCS-21 — the remedy is keyed on the strategy's shape", () => {
  const failedTransient = [chainJob("derive_broker_dailies", "failed_final", "transient")];

  it("KCS21-SINGLE: a linked single key -> Resync on the edit page, linked", async () => {
    givenOwnerPendingDraft({ source: "api", api_key_id: LINKED_KEY_ID });
    givenJobs(failedTransient);
    STATE.memberCountResult = { count: 0, error: null };

    const { remedyLine } = await renderOwnerPending();

    expect(remedyLine!.textContent).toBe(SHAPE_SINGLE);
    // zero-one-many: the `edit page` link and the contact pointer both render,
    // in text order (the pointer runs over the `after` segment separately).
    const anchors = remedyLine!.querySelectorAll("a");
    expect(anchors).toHaveLength(2);
    expect(anchors[0].getAttribute("href")).toBe(EDIT_HREF);
    expect(anchors[0].textContent).toBe("edit page");
    expect(anchors[0].className).toBe("text-accent underline underline-offset-4");
    expect(anchors[1].textContent).toBe("contact form");
    expect(anchors[1].getAttribute("href")).toBe(CONTACT_HREF);
    // The count ran on the request client, inside the owner pending render.
    expect(STATE.observed.requestTables).toContain("strategy_keys");
  });

  it("KCS21-UNLINKED: no key linked -> Change key… on the edit page, linked", async () => {
    givenOwnerPendingDraft({ source: "api", api_key_id: null });
    givenJobs(failedTransient);
    STATE.memberCountResult = { count: 0, error: null };

    const { remedyLine } = await renderOwnerPending();

    expect(remedyLine!.textContent).toBe(SHAPE_UNLINKED);
    const anchors = remedyLine!.querySelectorAll("a");
    expect(anchors).toHaveLength(2);
    expect(anchors[0].getAttribute("href")).toBe(EDIT_HREF);
    expect(anchors[1].getAttribute("href")).toBe(CONTACT_HREF);
  });

  it("KCS21-COMPOSITE: three members -> support, and NO control is linked", async () => {
    givenOwnerPendingDraft({ source: "api", api_key_id: LINKED_KEY_ID });
    givenJobs(failedTransient);
    STATE.memberCountResult = { count: 3, error: null };

    const { remedyLine } = await renderOwnerPending();

    expect(remedyLine!.textContent).toBe(SHAPE_COMPOSITE);
    // A composite has no self-serve re-run control, so the only link is the
    // contact-form pointer (164.6.6.3.5).
    expect(
      Array.from(remedyLine!.querySelectorAll("a")).map((a) => a.getAttribute("href")),
    ).toEqual([CONTACT_HREF]);
  });

  it("KCS21-CSV: source csv -> the CSV wizard, linked", async () => {
    givenOwnerPendingDraft({ source: "csv", api_key_id: null });
    givenJobs(failedTransient);

    const { remedyLine } = await renderOwnerPending();

    expect(remedyLine!.textContent).toBe(SHAPE_CSV);
    const anchors = remedyLine!.querySelectorAll("a");
    expect(anchors).toHaveLength(2);
    expect(anchors[0].getAttribute("href")).toBe(CSV_WIZARD_HREF);
    expect(anchors[0].textContent).toBe("upload a new CSV strategy");
    expect(anchors[1].getAttribute("href")).toBe(CONTACT_HREF);
  });

  it("SHAPE-UNKNOWN: the member count read fails -> no shape is guessed, and the failure is logged", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      givenOwnerPendingDraft({ source: "api", api_key_id: LINKED_KEY_ID });
      givenJobs(failedTransient);
      STATE.memberCountResult = {
        count: null,
        error: { message: "permission denied for table strategy_keys" },
      };

      const { stateLine, remedyLine } = await renderOwnerPending();

      // The state line is still true; only the remedy declines to name a control.
      expect(stateLine!.textContent).toBe(FAIL_TRANSIENT);
      expect(remedyLine!.textContent).toBe(RETRY_READ);
      expect(remedyLine!.querySelectorAll("a")).toHaveLength(0);
      expect(errSpy).toHaveBeenCalledWith(
        "[factsheet/v2/page] strategy-shape read failed",
        expect.objectContaining({ id: STRATEGY_ID }),
      );
      expect(vi.mocked(captureToSentry)).toHaveBeenCalledWith(
        expect.anything(),
        { tags: { route: "factsheet/v2/page", stage: "strategy-shape" } },
      );
    } finally {
      errSpy.mockRestore();
    }
  });
});

describe("167.2-REVIEW-R2 CR-01 — the owner factsheet's history read widens on its own rule", () => {
  it("R2-CR01-UNLINKED-150-ROWS: zero members, no key, a chain row in the newest 100 of 150 rows and no stitch -> the remedy is Change key…, after one re-ask at the cap", async () => {
    givenOwnerPendingDraft({ source: "api", api_key_id: null });
    STATE.memberCountResult = { count: 0, error: null };
    givenJobs([
      job({ kind: "derive_broker_dailies", status: "failed_final", error_kind: "transient", created_at: minutesAgo(1) }),
      ...Array.from({ length: 149 }, (_, i) =>
        job({ kind: "reconcile_strategy", status: "done", created_at: minutesAgo(i + 2) }),
      ),
    ]);

    const { remedyLine } = await renderOwnerPending();

    expect(remedyLine!.textContent).toBe(SHAPE_UNLINKED);
    expect(STATE.observed.rpcCalls.map(([, a]) => (a as { p_limit: number }).p_limit)).toEqual([
      100, 1000,
    ]);
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
  });

  it("R2-M2-FACTSHEET: zero members, no key, a stitch on record -> no control is guessed, and it is captured (stage composite-history)", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      givenOwnerPendingDraft({ source: "api", api_key_id: null });
      STATE.memberCountResult = { count: 0, error: null };
      givenJobs([
        job({ kind: "derive_broker_dailies", status: "failed_final", error_kind: "transient", created_at: minutesAgo(1) }),
        job({ kind: "stitch_composite", status: "done", created_at: minutesAgo(600) }),
      ]);

      const { remedyLine } = await renderOwnerPending();

      // No self-serve control is named; the one link is the contact-form
      // pointer (164.6.6.3.5), so the assertion is on the control links.
      const hrefs = Array.from(remedyLine!.querySelectorAll("a")).map((a) =>
        a.getAttribute("href"),
      );
      expect(hrefs).toEqual([CONTACT_HREF]);
      expect(vi.mocked(captureToSentry)).toHaveBeenCalledWith(expect.anything(), {
        tags: { route: "factsheet/v2/page", stage: "composite-history" },
      });
    } finally {
      errSpy.mockRestore();
    }
  });
});

describe("KCS-09 — an unreadable read never claims progress", () => {
  it("RPC-ERROR: the RPC answers { error } -> KCS09-UNREADABLE, logged to console and Sentry", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      givenOwnerPendingDraft();
      STATE.rpcResult = {
        data: null,
        error: { code: "42501", message: "permission denied" },
      };

      const { container, stateLine, remedyLine } = await renderOwnerPending();

      expect(stateLine!.textContent).toBe(UNREADABLE_LINE);
      expect(stateLine!.className).toBe("mt-6 text-fixed-13 text-text-secondary");
      expect(remedyLine!.textContent).toBe(RETRY_READ);
      for (const phrase of IN_PROGRESS_PHRASES) {
        expect(container.textContent).not.toContain(phrase);
      }
      expect(errSpy).toHaveBeenCalledWith(
        "[factsheet/v2/page] compute-state read failed",
        { id: STRATEGY_ID, code: "42501", message: "permission denied" },
      );
      expect(vi.mocked(captureToSentry)).toHaveBeenCalledWith(
        { code: "42501", message: "permission denied" },
        { tags: { route: "factsheet/v2/page", stage: "compute-state" } },
      );
    } finally {
      errSpy.mockRestore();
    }
  });

  it("RPC-THROWS: a request client with no rpc member -> KCS09-UNREADABLE, no uncaught throw", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      givenOwnerPendingDraft();
      STATE.rpcMissing = true;

      const { container, stateLine, remedyLine } = await renderOwnerPending();

      expect(stateLine!.textContent).toBe(UNREADABLE_LINE);
      expect(remedyLine!.textContent).toBe(RETRY_READ);
      for (const phrase of IN_PROGRESS_PHRASES) {
        expect(container.textContent).not.toContain(phrase);
      }
      expect(errSpy).toHaveBeenCalledWith(
        "[factsheet/v2/page] compute-state read failed",
        expect.objectContaining({ id: STRATEGY_ID }),
      );
      expect(vi.mocked(captureToSentry)).toHaveBeenCalledWith(
        expect.any(TypeError),
        { tags: { route: "factsheet/v2/page", stage: "compute-state" } },
      );
    } finally {
      errSpy.mockRestore();
    }
  });

  // Moved by 167.2-REVIEW-SFH M-5 (lineage): this pin fed a 100-row window of
  // cron rows and expected `unreadable`. A full first window now re-asks once
  // at the RPC's 1000-row cap, so "proves nothing" needs a window still full
  // at the cap; a window that stops short of it is exhaustive (REASK below).
  it("NON-EXHAUSTIVE: a window still full at the RPC cap with no chain job proves nothing -> unreadable, logged and captured", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      givenOwnerPendingDraft();
      givenJobs(
        Array.from({ length: 1000 }, (_, i) =>
          job({ kind: "reconcile_strategy", status: "done", created_at: minutesAgo(i + 1) }),
        ),
      );

      const { stateLine } = await renderOwnerPending();

      expect(stateLine!.textContent).toBe(UNREADABLE_LINE);
      expect(errSpy).toHaveBeenCalledWith(
        "[factsheet/v2/page] compute-state window full",
        expect.objectContaining({ id: STRATEGY_ID }),
      );
      expect(vi.mocked(captureToSentry)).toHaveBeenCalledWith(
        expect.any(Error),
        { tags: { route: "factsheet/v2/page", stage: "compute-state-window-full" } },
      );
    } finally {
      errSpy.mockRestore();
    }
  });

  it("IN03-CONVERTED (167.2-REVIEW IN-03): zero members, an old failed stitch and a newer running chain job state the running job", async () => {
    givenOwnerPendingDraft();
    STATE.memberCountResult = { count: 0, error: null };
    givenJobs([
      job({ kind: "process_key_long", status: "running", created_at: minutesAgo(2) }),
      job({ kind: "stitch_composite", status: "failed_final", error_kind: "permanent", created_at: minutesAgo(600) }),
    ]);

    const { stateLine } = await renderOwnerPending();

    expect(stateLine!.textContent).not.toBe(FAIL_PERMANENT);
    expect(stateLine!.className).not.toContain("text-negative");
  });

  it("REASK (167.2-REVIEW-SFH M-5): a full 100-row window of cron rows re-asks once at the cap and states the real answer", async () => {
    givenOwnerPendingDraft();
    givenJobs(
      Array.from({ length: 100 }, (_, i) =>
        job({ kind: "reconcile_strategy", status: "done", created_at: minutesAgo(i + 1) }),
      ),
    );

    const { stateLine } = await renderOwnerPending();

    expect(STATE.observed.rpcCalls.map(([, a]) => (a as { p_limit: number }).p_limit)).toEqual([
      100, 1000,
    ]);
    expect(stateLine!.textContent).toBe(
      "No computation is running for this strategy, and none is on record.",
    );
  });
});

// ---------------------------------------------------------------------------
// Task 3 — the owner share note (KCS-12, S7) and the public sentence (KCS-10)
// ---------------------------------------------------------------------------

// Locked copy, typed as literals (UI-SPEC § B / § KCS-12 and § KCS-10).
const MINT_A =
  "Right now, a private link to this strategy shows that its factsheet is being prepared. The numbers appear there once a computation succeeds.";
// Phase 238 (FACT-05): KCS12-MINT-B is RETIRED. The pending page no longer renders it for any
// input; it is kept typed out only so a negative can name it.
const RETIRED_MINT_B =
  "Right now, a private link to this strategy shows that its factsheet is not available yet. The numbers appear there once a computation succeeds.";
// Phase 238 (FACT-05): the owner pending page's note for a kind-less not_available arm is
// KCS12-MINT-B-LEAD, one space, then the same action sentence the KCS-09 remedy line ends on.
const MINT_B_LEAD =
  "Right now, a private link to this strategy shows that its factsheet is not available.";
const MINT_UNREADABLE =
  "Right now, a private link to this strategy opens a page without its factsheet. If no computation is running, use the contact form to have it checked.";
// 199-18 (UI-SPEC "Factsheet" row 3): the shipped KCS10 sentence, unchanged, then the one action a
// visitor has (registered as factsheet.public-pending).
const PUBLIC_SENTENCE =
  "The detailed factsheet for this strategy is not available yet. Check with the person who shared this link before trying again.";
// Phase 167.2.1 CONTEXT D-02, typed as literals. Reworded by 167.2.1-REVIEW
// CR-01 and IN-02 (2026-09-26): the reason is stated from the stored results.
const UNBUILDABLE_SHORT =
  "Right now, a private link to this strategy shows that its factsheet is not available. The stored results we build its factsheet from hold fewer than 2 days of returns, and a factsheet needs at least 2.";
const UNBUILDABLE_COMPOSITE =
  "Right now, a private link to this strategy shows that its factsheet is not available. We cannot build a factsheet from its stored results. Use the contact form to have them checked.";
// 167.2.1-REVIEW-SFH H-2, typed as a literal: the owner build could not read
// the row, so what a recipient sees is not known.
const MINT_PROBE_UNREADABLE =
  "We could not check what a private link to this strategy shows right now. Reload this page to check again.";
const NEVER_LINE = "No computation is running for this strategy, and none is on record.";
// 167.2.1-REVIEW-R2 WR-03, typed as literals: the jobs finished, the owner
// build could not read the row. KCS09-FINISHED would claim a build outcome.
const FINISHED_LINE =
  "The last computation finished, but we could not build the factsheet from its results.";
const FINISHED_UNREADABLE_LINE =
  "The last computation finished. We could not read its results to build the factsheet.";
const SHARE_NOTE_CLASS = "mt-2 text-fixed-12 text-text-muted";

/** The OwnerUnpublishedPanel root: the parent of its visibility notice. */
function panelOf(container: HTMLElement): HTMLElement {
  const note = container.querySelector('[role="note"]');
  expect(note, "the owner pending page must mount the owner panel").not.toBeNull();
  return note!.parentElement as HTMLElement;
}

describe("KCS-12 (S7) — the owner's share panel says what a recipient sees right now", () => {
  it("SHARE-NOTE-A: a running job -> the panel's last child is KCS12-MINT-A", async () => {
    givenOwnerPendingDraft();
    givenJobs([chainJob("process_key_long", "running")]);

    const { container } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.tagName).toBe("P");
    expect(last.textContent).toBe(MINT_A);
    expect(last.className).toBe(SHARE_NOTE_CLASS);
  });

  it("SHARE-NOTE-B: a permanently failed job -> the panel's last child is KCS12-MINT-B-LEAD plus the remedy line's own action", async () => {
    givenOwnerPendingDraft();
    givenJobs(TRIGGER_ROWS);

    const { container, remedyLine } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.textContent).toBe(
      "Right now, a private link to this strategy shows that its factsheet is not available. Use the contact form to have it resolved.",
    );
    expect(last.textContent).toBe(`${MINT_B_LEAD} ${CONTACT_PERMANENT}`);
    expect(last.className).toBe(SHARE_NOTE_CLASS);
    expect(last.textContent).not.toBe(RETIRED_MINT_B);
    // The contact pointer is the note's one link, carrying the strategy id.
    const pointers = last.querySelectorAll("a");
    expect(pointers).toHaveLength(1);
    expect(pointers[0].textContent).toBe("contact form");
    expect(pointers[0].getAttribute("href")).toBe(CONTACT_HREF);
    // Parity: the page's own remedy line ends on the same action.
    expect(remedyLine!.textContent!.endsWith(CONTACT_PERMANENT)).toBe(true);
    expect(last.textContent!.endsWith(remedyLine!.textContent!)).toBe(true);
  });

  it("SHARE-NOTE-B-SINGLE: a transient failure on a single-key strategy -> the lead plus Resync on the edit page, the same action as the remedy line", async () => {
    givenOwnerPendingDraft({ source: "api", api_key_id: LINKED_KEY_ID });
    givenJobs([chainJob("derive_broker_dailies", "failed_final", "transient")]);
    STATE.memberCountResult = { count: 0, error: null };

    const { container, remedyLine } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.textContent).toBe(`${MINT_B_LEAD} ${SHAPE_SINGLE}`);
    expect(last.className).toBe(SHARE_NOTE_CLASS);
    expect(remedyLine!.textContent).toBe(SHAPE_SINGLE);
    const hrefs = Array.from(last.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs.filter((h) => h === EDIT_HREF)).toHaveLength(1);
    expect(last.textContent).not.toMatch(/\byet\b|once a computation succeeds|appear there|wait/);
  });

  it("SHARE-NOTE-B-NEVER-STARTED: no computation on record, no key -> the lead plus the unlinked remedy's action", async () => {
    givenOwnerPendingDraft({ source: "api", api_key_id: null });
    givenJobs([]);
    STATE.memberCountResult = { count: 0, error: null };

    const { container, remedyLine } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(remedyLine!.textContent).toBe(SHAPE_UNLINKED);
    expect(last.textContent).toBe(`${MINT_B_LEAD} ${SHAPE_UNLINKED}`);
    expect(last.textContent).not.toContain(RETIRED_MINT_B);
  });

  it("SHARE-NOTE-ALLOCATOR-SINGLE: an allocator-only owner, a transient failure on a key-fed strategy -> the note and the remedy line both name the Exchanges action, and no link reaches the manager-guarded edit page", async () => {
    STATE.profileRole = "allocator";
    givenOwnerPendingDraft({ source: "api", api_key_id: LINKED_KEY_ID });
    givenJobs([chainJob("derive_broker_dailies", "failed_final", "transient")]);
    STATE.memberCountResult = { count: 0, error: null };

    const { container, remedyLine } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.textContent).toBe(`${MINT_B_LEAD} ${EXCHANGES_KEY}`);
    expect(remedyLine!.textContent).toBe(EXCHANGES_KEY);
    expect(last.textContent!.endsWith(remedyLine!.textContent!)).toBe(true);
    expect(last.querySelector('a[href="/profile?tab=exchanges"]')).not.toBeNull();
    expect(container.querySelector('a[href*="/edit"]')).toBeNull();
    expect(container.querySelector('a[href*="/strategies/new/wizard"]')).toBeNull();
  });

  it("SHARE-NOTE-ALLOCATOR-UNLINKED: an allocator-only owner, never_started with no key -> the contact form, and no edit link renders", async () => {
    STATE.profileRole = "allocator";
    givenOwnerPendingDraft({ source: "api", api_key_id: null });
    givenJobs([]);
    STATE.memberCountResult = { count: 0, error: null };

    const { container, remedyLine } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.textContent).toBe(`${MINT_B_LEAD} ${CONTACT_CHECK}`);
    expect(remedyLine!.textContent).toBe(CONTACT_CHECK);
    expect(container.querySelector('a[href*="/edit"]')).toBeNull();
  });

  it("SHARE-NOTE-ALLOCATOR-CSV: an allocator-only owner, a failed job on a CSV strategy -> the contact form, and no link reaches the CSV wizard", async () => {
    STATE.profileRole = "allocator";
    givenOwnerPendingDraft({ source: "csv", api_key_id: null });
    givenJobs([chainJob("derive_broker_dailies", "failed_final", "transient")]);

    const { container, remedyLine } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.textContent).toBe(`${MINT_B_LEAD} ${CONTACT_CHECK}`);
    expect(remedyLine!.textContent).toBe(CONTACT_CHECK);
    expect(container.querySelector('a[href*="/edit"]')).toBeNull();
    expect(container.querySelector('a[href*="/strategies/new/wizard"]')).toBeNull();
  });

  it("SHARE-NOTE-ROLE-READ-FAILED: the owner's role read errors -> read as not-a-manager (the Exchanges action, no edit link), logged and sent to Sentry, and the read asked for the owner's own row", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // A manager row would be returned if the error were ignored; the error must win.
      STATE.profileRole = "manager";
      STATE.profileError = { code: "500", message: "profiles down" };
      // The real row carries `user_id` (the fixture default omits it), which the role read keys on.
      givenOwnerPendingDraft({ source: "api", api_key_id: LINKED_KEY_ID, user_id: OWNER_UID });
      givenJobs([chainJob("derive_broker_dailies", "failed_final", "transient")]);
      STATE.memberCountResult = { count: 0, error: null };

      const { container, remedyLine } = await renderOwnerPending();
      const last = panelOf(container).lastElementChild as HTMLElement;

      expect(last.textContent).toBe(`${MINT_B_LEAD} ${EXCHANGES_KEY}`);
      expect(remedyLine!.textContent).toBe(EXCHANGES_KEY);
      expect(last.querySelector('a[href="/profile?tab=exchanges"]')).not.toBeNull();
      // Scoped to the note and the line: with `user_id` on the row the panel
      // renders its own "Edit strategy" button, which is not the remedy.
      expect(last.querySelector('a[href*="/edit"]')).toBeNull();
      expect(remedyLine!.querySelector('a[href*="/edit"]')).toBeNull();

      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining("owner role read failed"),
        STATE.profileError,
      );
      expect(vi.mocked(captureToSentry)).toHaveBeenCalledWith(
        STATE.profileError,
        expect.objectContaining({
          tags: expect.objectContaining({ stage: "owner-role" }),
        }),
      );
      // The read is the owner's own profile row, never another user's.
      expect(STATE.observed.profileEqCalls.length).toBeGreaterThan(0);
      for (const call of STATE.observed.profileEqCalls) expect(call).toEqual(["id", OWNER_UID]);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("SHARE-NOTE-ROLE-ROW-MISSING: no profile row and no error -> read as not-a-manager (the contact form, no CSV wizard link)", async () => {
    STATE.profileRole = null;
    givenOwnerPendingDraft({ source: "csv", api_key_id: null });
    givenJobs([chainJob("derive_broker_dailies", "failed_final", "transient")]);

    const { container, remedyLine } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.textContent).toBe(`${MINT_B_LEAD} ${CONTACT_CHECK}`);
    expect(remedyLine!.textContent).toBe(CONTACT_CHECK);
    expect(last.querySelector(`a[href="${CONTACT_HREF}"]`)).not.toBeNull();
    expect(container.querySelector('a[href*="/strategies/new/wizard"]')).toBeNull();
    expect(container.querySelector('a[href*="/edit"]')).toBeNull();
  });

  it("SHARE-NOTE-BOTH: a `both` owner keeps the manager action, the edit link", async () => {
    STATE.profileRole = "both";
    givenOwnerPendingDraft({ source: "api", api_key_id: LINKED_KEY_ID });
    givenJobs([chainJob("derive_broker_dailies", "failed_final", "transient")]);
    STATE.memberCountResult = { count: 0, error: null };

    const { container, remedyLine } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.textContent).toBe(`${MINT_B_LEAD} ${SHAPE_SINGLE}`);
    expect(remedyLine!.textContent).toBe(SHAPE_SINGLE);
    expect(last.querySelector(`a[href="${EDIT_HREF}"]`)).not.toBeNull();
  });

  it("SHARE-NOTE-UNREADABLE: an unreadable read -> the panel's last child is KCS12-MINT-B-UNKNOWN (founder ruling 2026-11-24)", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      givenOwnerPendingDraft();
      STATE.rpcResult = { data: null, error: { code: "500", message: "boom" } };

      const { container } = await renderOwnerPending();
      const last = panelOf(container).lastElementChild as HTMLElement;

      expect(last.textContent).toBe(MINT_UNREADABLE);
      expect(container.textContent).not.toContain("being prepared");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("FULL-RENDER-NO-NOTE: the panel without shareNote renders no note, and the full owner render runs neither owner read", async () => {
    // Component level: absent prop -> no element (the full factsheet path and
    // every pre-167.2 mount are byte-identical).
    const { container } = render(
      <OwnerUnpublishedPanel strategyId={STRATEGY_ID} />,
    );
    const panel = panelOf(container);
    // Phase 170 C1-F3 (2026-09-27, plan 170-12): the share controls moved INSIDE
    // the notice box, so without shareNote the panel holds only the notice
    // (was 2 children: the notice plus a controls DIV hung below it). The
    // controls must be inside the note, not a sibling of it.
    expect(panel.children).toHaveLength(1);
    expect(panel.lastElementChild!.tagName).toBe("SECTION");
    const note = container.querySelector('[role="note"]') as HTMLElement;
    const shareBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      /share link/i.test(b.textContent ?? ""),
    );
    expect(shareBtn, "the panel must render its share control").toBeDefined();
    expect(note.contains(shareBtn!)).toBe(true);
    expect(panel.querySelector("p.mt-2")).toBeNull();
    for (const note of [MINT_A, RETIRED_MINT_B, MINT_B_LEAD, MINT_UNREADABLE]) {
      expect(container.textContent).not.toContain(note);
    }

    // Page level: a buildable owner draft takes the FULL render, where neither
    // the compute-job read nor the member count runs.
    givenOwnerPendingDraft();
    STATE.adminRow = buildableAdminRow();
    const jsx = await FactsheetV2Page({
      params: Promise.resolve({ id: STRATEGY_ID }),
    });
    expect(findViewPayload(jsx), "the full render must carry a payload").not.toBeNull();
    expect(STATE.observed.rpcCalls).toEqual([]);
    expect(STATE.observed.requestTables).not.toContain("strategy_keys");
    expect(vi.mocked(unstable_cache)).toHaveBeenCalledTimes(0);
    // 167.2.1-REVIEW WR-03: the owner lane never probes; it builds once.
    expect(
      vi.mocked(probeFactsheetBuildable),
      "the full owner render built a payload, so nothing is probed",
    ).not.toHaveBeenCalled();
    expect(vi.mocked(fetchAndBuildPayloadWithReason)).toHaveBeenCalledTimes(1);
  });

  // --- Phase 167.2.1 (D-02, D-05, D-06): the same note the /strategies list shows
  it("S7-UNBUILDABLE-SHORT: a computed single-key draft with ONE dated return and a finished job -> KCS12-UNBUILDABLE-SHORT, as on the list", async () => {
    givenOwnerPendingDraft();
    STATE.adminRow = adminRowWith({
      computation_status: "complete",
      daily_returns: [{ date: "2025-08-01", value: 0.01 }],
      returns_series: null,
    });
    givenJobs([chainJob("compute_analytics_from_csv", "done")]);

    const { container } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.textContent).toBe(UNBUILDABLE_SHORT);
    expect(last.className).toBe(SHARE_NOTE_CLASS);
    // 167.2.1-REVIEW WR-03: the note comes from the owner build's own reason.
    // ONE resolve (one admin strategies read), no probe, never the cache.
    expect(vi.mocked(fetchAndBuildPayloadWithReason)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchAndBuildPayloadWithReason).mock.calls[0][0]).toBe(STRATEGY_ID);
    expect(vi.mocked(probeFactsheetBuildable)).not.toHaveBeenCalled();
    expect(STATE.observed.adminTables.filter((t) => t === "strategies")).toHaveLength(1);
    expect(vi.mocked(unstable_cache)).toHaveBeenCalledTimes(0);
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
  });

  it("S7-UNBUILDABLE-COMPOSITE: a computed composite with no persisted headline and a finished job -> KCS12-UNBUILDABLE-COMPOSITE", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      givenOwnerPendingDraft();
      STATE.memberCountResult = { count: 3, error: null };
      STATE.adminRow = adminRowWith({
        computation_status: "complete",
        data_quality_flags: { composite: true },
        metrics_json_by_basis: null,
      });
      givenJobs([chainJob("stitch_composite", "done")]);

      const { container } = await renderOwnerPending();
      const last = panelOf(container).lastElementChild as HTMLElement;

      expect(last.textContent).toBe(UNBUILDABLE_COMPOSITE);
      // AD-05: the share note's pointer is a same-tab link with the strategy id.
      const pointers = last.querySelectorAll("a");
      expect(pointers).toHaveLength(1);
      expect(pointers[0].textContent).toBe("contact form");
      expect(pointers[0].getAttribute("href")).toBe(CONTACT_HREF);
      expect(pointers[0].getAttribute("target")).toBeNull();
      // 167.2.1-REVIEW WR-03: one resolve, so ONE composite csv read, not two.
      expect(vi.mocked(probeFactsheetBuildable)).not.toHaveBeenCalled();
      // 167.2.1-REVIEW-SFH H-1: the refusal the note sends to support is
      // captured, once, at warning. 167.2.1-REVIEW-R2 IN-02: it names the row.
      expect(vi.mocked(captureToSentry)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(captureToSentry).mock.calls[0][1]).toEqual({
        level: "warning",
        tags: { stage: "factsheet-resolve-composite", caller: "build", gate: "headline", strategy_id: STRATEGY_ID },
      });
      expect(STATE.observed.adminTables.filter((t) => t === "strategies")).toHaveLength(1);
      expect(STATE.observed.adminTables.filter((t) => t === "csv_daily_returns")).toHaveLength(1);
    } finally {
      errSpy.mockRestore();
    }
  });

  // 167.2.1-REVIEW CR-01: the note sits under a JOB-derived state line. The two
  // arms below are the ones where "its last computation succeeded" contradicted
  // that line on the same page.
  it("CR01-NEVER-STARTED: a computed single-key draft whose done jobs were purged -> the note does not claim a computation the state line says is not on record", async () => {
    givenOwnerPendingDraft();
    STATE.adminRow = adminRowWith({
      computation_status: "complete",
      daily_returns: [{ date: "2025-08-01", value: 0.01 }],
      returns_series: null,
    });
    givenJobs([]);

    const { container, stateLine } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(stateLine!.textContent).toBe(NEVER_LINE);
    expect(last.textContent).toBe(UNBUILDABLE_SHORT);
    expect(container.textContent).not.toMatch(/last computation succeeded/i);
  });

  it("S7-MALFORMED (SFH M-3): a computed single-key draft whose stored entries are malformed -> the cannot-build note, never 'fewer than 2 days'", async () => {
    givenOwnerPendingDraft();
    STATE.adminRow = adminRowWith({
      computation_status: "complete",
      daily_returns: [
        { date: "2025-08-01", value: "0.01" },
        { date: "2025-08-02", value: "0.02" },
        { date: "2025-08-03", value: "-0.01" },
      ],
      returns_series: null,
    });
    givenJobs([chainJob("compute_analytics_from_csv", "done")]);

    const { container } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.textContent).toBe(UNBUILDABLE_COMPOSITE);
    expect(container.textContent).not.toContain("fewer than 2 days");
  });

  it("CR01-FAILED: a computed composite whose latest job failed permanently -> the note does not claim the last computation succeeded", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      givenOwnerPendingDraft();
      STATE.memberCountResult = { count: 3, error: null };
      STATE.adminRow = adminRowWith({
        computation_status: "complete",
        data_quality_flags: { composite: true },
        metrics_json_by_basis: null,
      });
      givenJobs(TRIGGER_ROWS);

      const { container, stateLine } = await renderOwnerPending();
      const last = panelOf(container).lastElementChild as HTMLElement;

      expect(stateLine!.textContent).toBe(FAIL_PERMANENT);
      expect(last.textContent).toBe(UNBUILDABLE_COMPOSITE);
      expect(container.textContent).not.toMatch(/last computation succeeded/i);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("S7-BUILD-THROWS: the owner build throws -> the page's error handling owns it, and nothing renders a note as if it were buildable", async () => {
    // 167.2.1-REVIEW WR-03 (lineage: this case was S7-PROBE-THROWS). The owner
    // lane no longer runs a second resolve that could throw on its own, so the
    // only throw left is the build's, which was always the error boundary's.
    givenOwnerPendingDraft();
    givenJobs([chainJob("compute_analytics_from_csv", "done")]);
    let adminCalls = 0;
    vi.mocked(createAdminClient).mockImplementation(() => {
      adminCalls += 1;
      throw new Error("admin client unavailable");
    });

    await expect(
      FactsheetV2Page({ params: Promise.resolve({ id: STRATEGY_ID }) }),
    ).rejects.toThrow("admin client unavailable");
    expect(adminCalls, "one build, and no second resolve").toBe(1);
    expect(vi.mocked(probeFactsheetBuildable)).not.toHaveBeenCalled();
  });

  it("S7-OWNER-BUILD-NOT-VISIBLE: no admin row for the owner build -> KCS12-PROBE-UNREADABLE (D-05, SFH H-2), captured once with tags only", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      givenOwnerPendingDraft();
      STATE.adminRow = null;
      givenJobs([chainJob("compute_analytics_from_csv", "done")]);

      const { container, stateLine, remedyLine } = await renderOwnerPending();
      const last = panelOf(container).lastElementChild as HTMLElement;

      expect(last.textContent).toBe(MINT_PROBE_UNREADABLE);
      // 167.2.1-REVIEW-R2 WR-03: the state line beside it makes no build claim.
      expect(container.textContent).not.toContain(FINISHED_LINE);
      expect(stateLine!.textContent).toBe(FINISHED_UNREADABLE_LINE);
      expect(stateLine!.className).toBe("mt-6 text-fixed-13 text-text-secondary");
      expect(remedyLine!.textContent).toBe(RETRY_READ);
      const buildCaptures = vi
        .mocked(captureToSentry)
        .mock.calls.filter(
          ([, ctx]) =>
            (ctx as { tags?: { stage?: string } } | undefined)?.tags?.stage ===
            "factsheet-owner-build",
        );
      expect(buildCaptures).toHaveLength(1);
      expect(buildCaptures[0][1]).toEqual({
        tags: { route: "factsheet/v2/page", stage: "factsheet-owner-build" },
      });
      expect(STATE.observed.adminTables.filter((t) => t === "strategies")).toHaveLength(1);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("S7-OWNER-BUILD-READ-ERROR: the owner build's admin read fails -> KCS12-PROBE-UNREADABLE (SFH H-2), captured ONCE by the resolve stage with its code (SFH M-2)", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      givenOwnerPendingDraft();
      STATE.adminError = { message: "synthetic outage", code: "57014" };
      givenJobs([chainJob("compute_analytics_from_csv", "done")]);

      const { container, stateLine, remedyLine } = await renderOwnerPending();
      const last = panelOf(container).lastElementChild as HTMLElement;

      expect(last.textContent).toBe(MINT_PROBE_UNREADABLE);
      // 167.2.1-REVIEW-R2 WR-03: the jobs finished, but nothing was built from
      // the results, because the read failed. KCS09-FINISHED ("could not be
      // built from its results") and its "have it checked" remedy are absent;
      // the line says what is known, and the remedy is to read again.
      expect(container.textContent).not.toContain(FINISHED_LINE);
      expect(container.textContent).not.toContain(CONTACT_CHECK);
      expect(stateLine!.textContent).toBe(FINISHED_UNREADABLE_LINE);
      expect(stateLine!.className).toBe("mt-6 text-fixed-13 text-text-secondary");
      expect(remedyLine!.textContent).toBe(RETRY_READ);
      // One event, from the stage that saw the error, carrying the code.
      expect(vi.mocked(captureToSentry)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(captureToSentry).mock.calls[0][1]).toEqual({
        tags: { stage: "factsheet-resolve", caller: "build", reason: "read_error", code: "57014", strategy_id: STRATEGY_ID },
      });
    } finally {
      errSpy.mockRestore();
    }
  });
});

// 164.6.6.3.3 D-08 (plan 05): the jobs finished and the analytics row reads
// `failed`. Typed out from UI-SPEC section 4, never imported.
const ANALYTICS_FAILED_LINE =
  "Analytics couldn't be computed from this data. We've logged the error.";
const SHARE_FINISHED_NOT_BUILT =
  "Right now, a private link to this strategy shows that its factsheet is not available. The last computation finished, but we could not build the factsheet from its results. Use the contact form to have it checked.";
const SHARE_ANALYTICS_FAILED =
  "Right now, a private link to this strategy opens a page without its factsheet. Analytics are not available for this strategy. Use the contact form to have it resolved.";

describe("164.6.6.3.3 D-08 — a finished job whose analytics failed", () => {
  it("B23 KCS09-FINISHED-ANALYTICS-FAILED: the red line and the permanent contact remedy, not the generic 'could not be built' line", async () => {
    givenOwnerPendingDraft();
    STATE.adminRow = adminRowWith({ computation_status: "failed" });
    givenJobs([chainJob("compute_analytics_from_csv", "done")]);

    const { section, stateLine, remedyLine } = await renderOwnerPending();

    expect(section!.querySelectorAll("p")).toHaveLength(2);
    expect(stateLine!.textContent).toBe(ANALYTICS_FAILED_LINE);
    expect(stateLine!.className).toBe("mt-6 text-fixed-13 text-negative");
    expect(remedyLine!.textContent).toBe(CONTACT_PERMANENT);
    expect(remedyLine!.className).toBe("mt-3 text-fixed-12 text-text-muted");
    expect(section!.textContent).not.toContain(FINISHED_LINE);
  });

  it("B24 the share note on a failed row is the analytics-failed note, with no internal word", async () => {
    givenOwnerPendingDraft();
    STATE.adminRow = adminRowWith({ computation_status: "failed" });
    givenJobs([chainJob("compute_analytics_from_csv", "done")]);

    const { container } = await renderOwnerPending();
    const last = panelOf(container).lastElementChild as HTMLElement;

    expect(last.textContent).toBe(SHARE_ANALYTICS_FAILED);
    expect(last.className).toBe(SHARE_NOTE_CLASS);
    // One resolve, no probe: the fact rides the owner build's own result.
    expect(vi.mocked(probeFactsheetBuildable)).not.toHaveBeenCalled();
  });

  // 170.1 D-08 / R-1 — RE-POINTED. This case used to pin "a computing row keeps
  // KCS09-FINISHED and its generic note", where the banner was the arm-derived
  // the retired KCS12-MINT-B ("not available yet ... once a computation succeeds"). For a
  // job that FINISHED without a built factsheet that wait never ends, and the
  // body's state line and remedy already said "have it checked". The banner now
  // gives the same instruction. Strings typed by hand from the UI-SPEC row.
  it("D-08 a finished job on a computing row: the banner, state line and remedy all end 'Use the contact form to have it checked.'", async () => {
    givenOwnerPendingDraft();
    STATE.adminRow = adminRowWith({ computation_status: "computing" });
    givenJobs([chainJob("compute_analytics_from_csv", "done")]);

    const { container, stateLine, remedyLine } = await renderOwnerPending();
    const banner = panelOf(container).lastElementChild as HTMLElement;

    expect(stateLine!.textContent).toBe(FINISHED_LINE);
    expect(stateLine!.className).toBe("mt-6 text-fixed-13 text-warning");
    expect(remedyLine!.textContent).toBe(CONTACT_CHECK);
    expect(banner.textContent).toBe(SHARE_FINISHED_NOT_BUILT);
    expect(banner.textContent!.endsWith(CONTACT_CHECK)).toBe(true);
    expect(banner.className).toBe(SHARE_NOTE_CLASS);
    expect(container.textContent).not.toContain("once a computation succeeds");
    expect(banner.textContent).not.toContain("Analytics are not available");
  });

  it("D-08 a running job on a computing row keeps KCS12-MINT-A (the wait is real)", async () => {
    givenOwnerPendingDraft();
    STATE.adminRow = adminRowWith({ computation_status: "computing" });
    givenJobs([chainJob("process_key_long", "running")]);

    const { container } = await renderOwnerPending();
    const banner = panelOf(container).lastElementChild as HTMLElement;

    expect(banner.textContent).toBe(MINT_A);
    expect(banner.textContent).not.toContain("have it checked");
  });

  it("a running recompute on a failed row keeps KCS12-MINT-A and states the running job", async () => {
    givenOwnerPendingDraft();
    STATE.adminRow = adminRowWith({ computation_status: "failed" });
    givenJobs([chainJob("process_key_long", "running")]);

    const { container, stateLine } = await renderOwnerPending();

    expect(stateLine!.textContent).not.toBe(ANALYTICS_FAILED_LINE);
    expect(panelOf(container).lastElementChild!.textContent).toBe(MINT_A);
  });
});

describe("KCS-10 (S8) — the public pending placeholder says one neutral sentence", () => {
  it("PUBLIC-PENDING: masthead, H1 and exactly one sentence; no italic, no banner, no owner read", async () => {
    STATE.sessionUser = null;
    STATE.publishedRow = {
      id: STRATEGY_ID,
      name: STRATEGY_NAME,
      codename: null,
      disclosure_tier: "exploratory",
      strategy_analytics: { computed_at: "2026-09-01T00:00:00.000Z" },
    };
    STATE.adminRow = null;

    const jsx = await FactsheetV2Page({
      params: Promise.resolve({ id: STRATEGY_ID }),
    });
    const { container } = render(jsx as ReactElement);
    const article = container.querySelector("article")!;
    const h1 = article.querySelector("h1")!;
    const after: Element[] = [];
    for (let el = h1.nextElementSibling; el; el = el.nextElementSibling) {
      after.push(el);
    }

    expect(h1.textContent).toBe(STRATEGY_NAME);
    expect(after).toHaveLength(1);
    expect(after[0].tagName).toBe("P");
    expect(after[0].textContent).toBe(PUBLIC_SENTENCE);
    expect(after[0].getAttribute("data-degrade-id")).toBe("factsheet.public-pending");
    expect(after[0].className).toBe("mt-6 text-fixed-13 text-text-secondary");
    expect(article.querySelector(".italic")).toBeNull();
    expect(article.querySelector('[role="note"]')).toBeNull();
    expect(article.querySelector('section[aria-label="Computation status"]')).toBeNull();
    const text = article.textContent ?? "";
    for (const forbidden of [
      "still computing",
      "few minutes",
      "Some strategies stay in this state",
      "dev-server console",
      "bundled benchmark window",
      "2023-04-26",
      "failed",
      "error",
    ]) {
      expect(text, `the public sentence must not contain "${forbidden}"`).not.toContain(forbidden);
    }
    // The public lane reads no owner state at all.
    expect(STATE.observed.rpcCalls).toEqual([]);
    expect(STATE.observed.requestTables).not.toContain("strategy_keys");
    // Phase 167.2.1 (D-06, D-11): nor does it probe buildability, nor run the
    // owner lane's reason-carrying build.
    // 167.2.1-REVIEW-R2 WR-02 (2026-09-26, deliberate): the public cache fill
    // now calls the reason-carrying builder too, so it can throw on a
    // `read_error`. What this case forbids is the OWNER build, so it pins the
    // one call to the published-only predicate, by identity.
    expect(vi.mocked(probeFactsheetBuildable)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchAndBuildPayloadWithReason)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchAndBuildPayloadWithReason).mock.calls[0][1]).toBe(withPublishedOnly);
  });
});

// --- Task 3 helpers ---------------------------------------------------------

/** A buildable admin row (the same 10-point cash series the owner-lane suite
 *  builds from), so the owner lane takes the FULL render. */
function buildableAdminRow() {
  const daily = [0.01, -0.02, 0.015, 0.005, -0.01, 0.02, -0.005, 0.03, -0.015, 0.01].map(
    (value, i) => ({ date: `2025-08-${String(i + 1).padStart(2, "0")}`, value }),
  );
  return {
    id: STRATEGY_ID,
    name: STRATEGY_NAME,
    codename: null,
    disclosure_tier: "exploratory",
    status: "draft",
    markets: ["BTC"],
    strategy_types: ["options"],
    description: null,
    subtypes: [],
    supported_exchanges: ["deribit"],
    leverage_range: null,
    aum: null,
    max_capacity: null,
    avg_daily_turnover: null,
    start_date: null,
    benchmark: null,
    asset_class: "crypto",
    returns_denominator_config: null,
    strategy_analytics: {
      daily_returns: daily,
      returns_series: null,
      computed_at: "2026-09-01T00:00:00.000Z",
      data_quality_flags: {},
      metrics_json_by_basis: null,
      computation_status: "complete",
    },
  };
}

/** Depth-first search of an RSC element tree for the FactsheetView payload. */
function findViewPayload(node: unknown): unknown {
  if (node == null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findViewPayload(child);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as { props?: { payload?: unknown; children?: unknown } };
  if (el.props?.payload != null) return el.props.payload;
  return findViewPayload(el.props?.children ?? null);
}

// ---------------------------------------------------------------------------
// Phase 199 plan 18 (D-04, SC-4): the state line is registered. The section carries the id of the
// registry entry that matches the line printed, and the words on screen (state line, then the
// remedy) are the registry entry's words, so the registry cannot drift from the page.
// ---------------------------------------------------------------------------
describe("199-18 — the owner state section carries its registered id, and its words are the registry's", () => {
  const markerOf = (section: Element | null) => section?.getAttribute("data-degrade-id") ?? null;
  const printed = (stateLine: Element | null, remedyLine: Element | null) =>
    `${stateLine!.textContent} ${remedyLine!.textContent}`;

  it("a failed computation with a readable day: the dated entry, and the printed words ARE its words", async () => {
    givenOwnerPendingDraft();
    givenJobs(TRIGGER_ROWS);
    const { section, stateLine, remedyLine } = await renderOwnerPending();
    expect(markerOf(section)).toBe("factsheet.owner-state-dated");
    expect(printed(stateLine, remedyLine)).toBe(
      degradePlainText(
        degradeSegments("factsheet.owner-state-dated", {
          state: { state: "failed", errorKind: "permanent" },
          day: "2026-09-24",
          action: "A-CONTACT-RESOLVE",
        }),
      ),
    );
  });

  it("a stalled composite: the dated entry, ending on the composite remedy's registered words", async () => {
    givenOwnerPendingDraft();
    STATE.memberCountResult = { count: 3, error: null };
    givenJobs([stitchRunning(["successful", "in_process", "waiting"], 13)]);
    const { section, stateLine, remedyLine } = await renderOwnerPending();
    expect(markerOf(section)).toBe("factsheet.owner-state-dated");
    expect(printed(stateLine, remedyLine)).toBe(
      degradePlainText(
        degradeSegments("factsheet.owner-state-dated", {
          state: { state: "stalled" },
          day: "2026-09-24",
          action: "A-COMPOSITE-CONTACT",
        }),
      ),
    );
  });

  it("a failed computation whose job stamp does not parse: the shipped sentence with no day, and the undated entry", async () => {
    givenOwnerPendingDraft();
    givenJobs([
      job({ kind: "derive_broker_dailies", status: "failed_final", error_kind: "permanent", created_at: "garbage" }),
    ]);
    const { section, stateLine, remedyLine } = await renderOwnerPending();
    expect(markerOf(section)).toBe("factsheet.owner-state-undated");
    expect(stateLine!.textContent).toBe("The last computation stopped on a problem that retrying alone will not resolve.");
    expect(stateLine!.textContent).not.toContain(", on ");
    expect(printed(stateLine, remedyLine)).toBe(
      degradePlainText(
        degradeSegments("factsheet.owner-state-undated", {
          state: { state: "failed", errorKind: "permanent" },
          action: "A-CONTACT-RESOLVE",
        }),
      ),
    );
  });

  it("a job read that fails: the unreadable line, undated, with the read-again remedy", async () => {
    givenOwnerPendingDraft();
    STATE.rpcResult = { data: null, error: { message: "boom", code: "XX000" } };
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { section, stateLine, remedyLine } = await renderOwnerPending();
      expect(markerOf(section)).toBe("factsheet.owner-state-undated");
      expect(printed(stateLine, remedyLine)).toBe(
        degradePlainText(
          degradeSegments("factsheet.owner-state-undated", { state: { state: "unreadable" }, action: "A-RELOAD" }),
        ),
      );
    } finally {
      errSpy.mockRestore();
    }
  });

  it("a queued, retrying or running line is in progress, marked as such and dateless", async () => {
    givenOwnerPendingDraft();
    givenJobs([chainJob("process_key_long", "running")]);
    const running = await renderOwnerPending();
    expect(markerOf(running.section)).toBe("factsheet.owner-state-working");
    expect(running.stateLine!.textContent).not.toContain(", on ");
  });

  it("a finished computation (the build could not be made): the undated entry and the contact-check remedy", async () => {
    givenOwnerPendingDraft();
    givenJobs([chainJob("compute_analytics_from_csv", "done")]);
    const { section, stateLine, remedyLine } = await renderOwnerPending();
    expect(markerOf(section)).toBe("factsheet.owner-state-undated");
    expect(printed(stateLine, remedyLine)).toBe(
      degradePlainText(
        degradeSegments("factsheet.owner-state-undated", { state: { state: "finished" }, action: "A-CONTACT-CHECK" }),
      ),
    );
  });
});
