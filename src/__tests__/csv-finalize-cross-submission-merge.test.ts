/**
 * CR-01 — the CSV finalize path must not merge two different submissions into
 * one strategy and report success.
 *
 * ⚠️ RE-POINTED BY PHASE 145 (D-09). The fence these five arms guard MOVED:
 * the fold (`finalize_csv_strategy_with_returns`, migration 20260819120000)
 * deleted the standalone merge-writing persist upsert, so the fabrication
 * mechanism the original fence blocked no longer exists. What remains is the
 * REPORTING hazard, decided in the route's 23505 resolve arm
 * (`resolveExistingStrategyOrRefuse`): a 23505 now means a PRIOR attempt for
 * this (user, wizard_session, source='csv') FULLY committed, and the arm must
 * verify — name first, then range, both as READS, both BEFORE any metadata
 * write — that THIS submission is the same one, or refuse.
 *
 * THE DEFECT CLASS, still in one sentence: `wizard_session_id` identifies a
 * SESSION, not a SUBMISSION, and it survives a failed submit
 * (`localStorage.ts:390-393` states that as load-bearing). So:
 *
 *   1. name "Alpha", upload 2024.csv, submit → strategy S fully committed
 *   2. the response is lost (window A). `CSV_SUBMIT_FAILED` says submit again.
 *   3. the user uploads 2025.csv under the SAME name and session
 *   4. 23505 → a naive resolve echoes S → the caller applies THIS request's
 *      metadata to S and reports success for a file S does not hold.
 *
 * THE ECONOMIC ORACLE (D-09, pinned here — never the implementation's own
 * predicate): a strategy's persisted series equals exactly the file that was
 * submitted. On a refusal, NOTHING of the refused submission may be written —
 * which after the fold means exactly one thing is left to block: the metadata
 * UPDATE. Every refusal arm asserts it did not run; the positive arms assert
 * it did (so the oracle is proven able to fire).
 *
 * ⚠️ THE POSITIVE COUNTERPARTS ARE LOAD-BEARING. A resolve arm that refused
 * every 23505 would satisfy the merge assertion while dead-ending the
 * instructed retry — re-opening C-2's dead end from the other side.
 */

// @vitest-environment node

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/api/withAuth", () => ({
  withAuth:
    <H extends (req: unknown, user: unknown) => unknown>(handler: H) =>
    async (req: unknown) =>
      handler(req, { id: "00000000-0000-0000-0000-000000000abc" }),
}));

const checkLimitMock = vi.hoisted(() =>
  vi.fn(async () => ({ success: true, retryAfter: 0 })),
);
vi.mock("@/lib/ratelimit", () => ({
  csvValidateLimiter: {},
  csvFinalizeLimiter: {},
  checkLimit: checkLimitMock,
}));

const USER_ID = "00000000-0000-0000-0000-000000000abc";
const EXISTING_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
/** 146.2-01 / R1 — a discovery category. A UUID because `parseCsvMetadata`
 * accepts `category_id` only when `isUuid()` passes; any other string is
 * silently dropped, which would make the REQUEST side absent instead of
 * present and quietly defuse the arms below. */
const CATEGORY_ID = "cccccccc-cccc-cccc-cccc-cccccccccccc";
/** A DIFFERENT category — the conflict arm's "present and different" value. */
const OTHER_CATEGORY_ID = "dddddddd-dddd-dddd-dddd-dddddddddddd";

/** The resolve arm's strategies re-fetch: row + error + recorded filters.
 *
 * 146.2-01 / R1 — the row shape now carries the two CLASSIFICATION columns the
 * resolve arm reads. They are OPTIONAL on purpose: a fixture that omits them
 * models an ABSENT reading (the column did not come back), which is a different
 * fact from `category_id: null` (the column came back and holds SQL NULL). Only
 * the arms that need one of those two facts declare them. */
const resolveFetch = vi.hoisted(() => ({
  row: null as {
    id: string;
    name?: string;
    status?: string;
    category_id?: string | null;
    asset_class?: string;
  } | null,
  error: null as { code?: string; message?: string } | null,
  /** Every eq-filter set the arm re-fetched with, so C-08 scope is assertable. */
  filters: [] as Array<Record<string, unknown>>,
}));

/** The committed series the resolved strategy ALREADY holds, per test.
 * Red-team fix 2026-08-18: the arm now reads COUNT + BOUNDARIES (two ordered
 * reads) instead of an outside-range probe, so the fixture models the
 * committed series shape rather than a probe result. */
const seriesProbe = vi.hoisted(() => ({
  count: 0,
  minDate: null as string | null,
  maxDate: null as string | null,
  error: null as { code?: string; message?: string } | null,
  /** Every ordered read the route made ('asc' | 'desc'), so coverage of both
   * boundary reads is assertable. */
  reads: [] as string[],
}));

/**
 * 146.2-01 / R1 — the CLOCK-SAFETY GUARD's read of `strategy_analytics`.
 *
 * The guard fires only on an EMPTY-series (fmt='trades') echo, where no
 * recompute is enqueued and so nothing would reconcile a moved annualization
 * clock. `row: null` is the DEFAULT and it is a MEASURED absence — the read
 * happened and returned no row — which is why every pre-existing arm in this
 * file is untouched by the branch's arrival.
 */
const analyticsProbe = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  error: null as { code?: string; message?: string } | null,
  /** Every strategy_id the guard read with, so "the read happened" is assertable. */
  reads: [] as string[],
  /**
   * Phase 166 (D-18) — every column list the guard passed to `.select()`, so
   * the projection's BYTES are assertable, not only that a read happened.
   */
  selects: [] as string[],
}));

/** Metadata UPDATE recorder — the economic oracle's write vector.
 *
 * 159-06 / RANK-07 — each entry now also carries the FILTERS the route built the
 * chain with, split by kind. `isFilters` is what makes the compare-and-set
 * assertable AT THE ROUTE rather than in the mock: only the route can put
 * `category_id: null` in there. */
const updateCalls = vi.hoisted(
  () =>
    [] as Array<{
      payload: Record<string, unknown>;
      eqFilters: Record<string, unknown>;
      isFilters: Record<string, unknown>;
    }>,
);

/**
 * 146.2-02 / BL-01 — what PostgREST answers the metadata UPDATE with. It was
 * hardwired to `{ error: null }`, so NO case in this file could reach the
 * failure path, and the FILL arm's 200-over-a-failed-write was invisible to
 * every assertion here. `error: null` stays the default, so every pre-existing
 * arm is untouched.
 */
const updateOutcome = vi.hoisted(
  () => ({ error: null as { code?: string; message?: string } | null }),
);

/**
 * 159-06 / RANK-07 — the committed row's `category_id` AS THE DATABASE HOLDS IT,
 * so the mocked UPDATE can arbitrate a race the way SQL does. `isNull` starts
 * true (the FILL premise every case here arms) and the first CAS-filtered UPDATE
 * that matches flips it; every later CAS-filtered UPDATE then matches ZERO rows
 * — which PostgREST answers with `data: []` AND `error: null`, the shape that
 * makes a raced-out writer indistinguishable from a winner unless the route
 * counts rows.
 */
const casRow = vi.hoisted(() => ({ categoryIdIsNull: true, publishedMeanwhile: false }));

/**
 * 159-06 / RANK-07 — the metadata UPDATE builder.
 *
 * ⚠️ IT ANSWERS BOTH CHAIN SHAPES ON PURPOSE: `.eq().eq()` (pre-CAS, awaited
 * directly) and `.eq().eq().is().select("id")` (post-CAS). That is not
 * generosity — it is what makes the race case a HONEST RED against the pre-fix
 * route and what makes the neuter drill (delete `.is` from the route's chain)
 * fail on the ASSERTION instead of dying with "is is not a function". A mock
 * that only understood the new shape would red for the wrong reason and prove
 * nothing about the route.
 */
const makeUpdateChain = vi.hoisted(() => (payload: Record<string, unknown>) => {
  const eqFilters: Record<string, unknown> = {};
  const isFilters: Record<string, unknown> = {};
  let settled = false;
  const settle = () => {
    if (settled) return { data: null, error: null };
    settled = true;
    updateCalls.push({
      payload,
      eqFilters: { ...eqFilters },
      isFilters: { ...isFilters },
    });
    if (updateOutcome.error) return { data: null, error: updateOutcome.error };
    // The CAS predicate, enforced the way SQL would: a chain carrying
    // `.is("category_id", null)` matches only while the row still reads NULL.
    const casFiltered = Object.prototype.hasOwnProperty.call(
      isFilters,
      "category_id",
    );
    // Published after the read: only an UPDATE that names the status it expects misses the row.
    if (casRow.publishedMeanwhile && eqFilters.status !== undefined) return { data: [], error: null };
    if (casFiltered && !casRow.categoryIdIsNull) {
      // Raced out. NOTE THE `error: null` — this is the whole hazard.
      return { data: [], error: null };
    }
    // A matched UPDATE that writes the classification is what closes the
    // window for everyone behind it.
    if (payload.category_id !== undefined) casRow.categoryIdIsNull = false;
    return { data: [{ id: EXISTING_ID }], error: null };
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {};
  const thenOn = (
    res: (v: unknown) => unknown,
    rej?: (e: unknown) => unknown,
  ) => Promise.resolve(settle()).then(res, rej);
  chain.eq = (col: string, val: unknown) => {
    eqFilters[col] = val;
    return chain;
  };
  chain.is = (col: string, val: unknown) => {
    isFilters[col] = val;
    return chain;
  };
  chain.select = (_cols: string) => ({ then: thenOn });
  chain.then = thenOn;
  return chain;
});

const rpcMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "test-user-jwt" } },
      }),
    },
    rpc: (name: string, args: Record<string, unknown>) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (rpcMock as any)(name, args),
    from: (table: string) => ({
      select: (cols: string) => {
        if (table === "strategy_analytics") {
          // 146.2-01 / R1 — the clock-safety guard's read:
          // .select(<the 7 ranked KPI columns>).eq(strategy_id).maybeSingle().
          // Without this branch the guard would fall into the series-probe
          // shape below, whose table assertion would fail it.
          analyticsProbe.selects.push(cols);
          return {
            eq: (_col: string, val: string) => ({
              maybeSingle: async () => {
                analyticsProbe.reads.push(val);
                return { data: analyticsProbe.row, error: analyticsProbe.error };
              },
            }),
          };
        }
        // The CR-01 series-equality check (READ) against committed dailies:
        // .select("date", {count}).eq(strategy_id).order(date, asc).limit(1)
        // then .select("date").eq(strategy_id).order(date, desc).limit(1).
        return {
          eq: (_col: string, _val: string) => ({
            order: (_ocol: string, opts: { ascending: boolean }) => ({
              limit: async (_n: number) => {
                expect(
                  table,
                  "the series check must read the series table, not another one",
                ).toBe("csv_daily_returns");
                seriesProbe.reads.push(opts.ascending ? "asc" : "desc");
                if (seriesProbe.error) {
                  return { data: null, count: null, error: seriesProbe.error };
                }
                const boundary = opts.ascending
                  ? seriesProbe.minDate
                  : seriesProbe.maxDate;
                return {
                  data: boundary === null ? [] : [{ date: boundary }],
                  count: seriesProbe.count,
                  error: null,
                };
              },
            }),
          }),
        };
      },
    }),
  }),
}));

const adminFromMock = vi.hoisted(() => vi.fn());
/**
 * 146.1-05 / A4 — the analytics enqueue's ACTUAL rpc, hoisted so it is STABLE
 * across `createAdminClient()` calls. The previous inline `vi.fn()` was minted
 * fresh on every call, so nothing could observe whether the enqueue ran at
 * all. A4 changes one post-outcome side effect (the metadata UPDATE) and must
 * prove it did NOT change the other.
 */
const enqueueRpcMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: (name: string, rpcArgs: Record<string, unknown>) =>
      enqueueRpcMock(name, rpcArgs),
    from: (table: string) => ({
      ...adminFromMock(table),
      // The metadata UPDATE — must run ONLY after a successful create or a
      // successful resolve (Pitfall 6). On the admin client since Phase 305.
      ...(table === "strategies" && {
        update: (payload: Record<string, unknown>) => makeUpdateChain(payload),
        // The resolve arm's C-08 scoped re-fetch, on the admin client since Phase 305:
        // .eq(user_id).eq(wizard_session_id).eq(source).maybeSingle()
        select: (_cols: string) => {
          const filters: Record<string, unknown> = {};
          const chain = {
            eq: (col: string, val: unknown) => {
              filters[col] = val;
              return chain;
            },
            maybeSingle: async () => {
              resolveFetch.filters.push({ ...filters });
              return { data: resolveFetch.row, error: resolveFetch.error };
            },
          };
          return chain;
        },
      }),
    }),
  }),
}));

// (Phase 146.1-07, cosmetic batch) An orphaned `process.env.INTERNAL_API_TOKEN`
// set lived here from when csv-finalize proxied to the Python service. It was
// removed after verifying the route reads no such variable — the only mention
// left in `csv-finalize/route.ts` is the docblock explaining why a direct RPC
// needs NO internal token. Removing it was checked by re-running this suite,
// not assumed.

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

// Phase 304 D-15 — the scheduled callbacks are run here; the founder alert
// among them must not reach the real helper.
vi.mock("@/lib/founder-alert", () => ({
  sendFounderAlert: async () => true,
}));

/**
 * 146.1-05 / A4 — `after()` callbacks are RECORDED rather than dropped. This
 * mock was a no-op, which made the enqueue side effect invisible to every
 * case in this file. Recording is behaviourally identical by default (the
 * callback still does not run unless a test calls `flushAfter()`), and it
 * makes "was the compute job actually enqueued?" assertable.
 */
const afterCallbacks = vi.hoisted(() => [] as Array<() => unknown>);
vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>(
    "next/server",
  );
  return {
    ...actual,
    after: (fn: () => unknown) => {
      afterCallbacks.push(fn);
    },
  };
});

import { NextRequest } from "next/server";
import { captureToSentry } from "@/lib/sentry-capture";
import { POST } from "@/app/api/strategies/csv-finalize/route";

const SESSION = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

/**
 * Run every `after()` callback the request scheduled, to completion, then
 * clear the queue. Awaiting here is what makes the enqueue assertions
 * deterministic (the callback awaits `import()` + `admin.rpc` internally).
 */
async function flushAfter(): Promise<void> {
  const pending = afterCallbacks.splice(0, afterCallbacks.length);
  for (const cb of pending) {
    await cb();
  }
}

/** The exact PostgREST shape the session index's 23505 surfaces as. */
const DUP_KEY_ERROR = {
  code: "23505",
  message:
    'duplicate key value violates unique constraint "strategies_user_wizard_session_source_uniq"',
};

/** Jan–Mar 2024 — "2024.csv". */
const SERIES_2024 = [
  { date: "2024-01-31", daily_return: 0.01 },
  { date: "2024-02-29", daily_return: 0.02 },
  { date: "2024-03-29", daily_return: 0.03 },
];

/** Jan–Mar 2025 — "2025.csv". Disjoint from the above. */
const SERIES_2025 = [
  { date: "2025-01-31", daily_return: -0.01 },
  { date: "2025-02-28", daily_return: -0.02 },
  { date: "2025-03-31", daily_return: -0.03 },
];

function post(series: Array<{ date: string; daily_return: number }>) {
  return POST(
    new NextRequest("http://localhost:3000/api/strategies/csv-finalize", {
      method: "POST",
      body: JSON.stringify({
        wizard_session_id: SESSION,
        fmt: "daily_returns",
        strategy_name: "Alpha",
        daily_returns_series: series,
        // Metadata ARMS the economic oracle: a successful outcome applies it
        // (updateCalls grows), a refusal must not. Without a metadata field
        // the "nothing was written" assertions would be vacuously true.
        // 146.2-03 / G2 — the `category_id` is not decoration. A metadata blob
        // that would run an UPDATE without one is now a 400 at the route
        // boundary, and a 400 never reaches the resolve arm these cases are
        // about. The committed-row fixtures below leave `category_id` OUT
        // (an ABSENT reading), so this request-side value changes nothing
        // about which classification branch runs.
        metadata: {
          category_id: CATEGORY_ID,
          description: "cr01 oracle marker",
        },
      }),
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
      },
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) as any;
}

function foldCalls() {
  return rpcMock.mock.calls.filter(
    (c) => c[0] === "finalize_csv_strategy_with_returns",
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveFetch.row = null;
  resolveFetch.error = null;
  resolveFetch.filters.length = 0;
  seriesProbe.count = 0;
  seriesProbe.minDate = null;
  seriesProbe.maxDate = null;
  seriesProbe.error = null;
  seriesProbe.reads.length = 0;
  analyticsProbe.row = null;
  analyticsProbe.error = null;
  analyticsProbe.reads.length = 0;
  analyticsProbe.selects.length = 0;
  updateCalls.length = 0;
  updateOutcome.error = null;
  // 159-06 / RANK-07 — every case starts from the FILL premise: the committed
  // row's `category_id` still reads SQL NULL, so the first CAS-filtered UPDATE
  // matches.
  casRow.categoryIdIsNull = true;
  casRow.publishedMeanwhile = false;
  afterCallbacks.length = 0;
  // `vi.clearAllMocks()` above strips the implementation, and the enqueue
  // callback destructures the result — restore it every test.
  enqueueRpcMock.mockResolvedValue({ error: null });
  checkLimitMock.mockResolvedValue({ success: true, retryAfter: 0 });
  // Default: the fold succeeds and returns a fresh id.
  rpcMock.mockImplementation(async (name: string) => {
    if (name === "finalize_csv_strategy_with_returns") {
      return { data: EXISTING_ID, error: null };
    }
    return { data: null, error: null };
  });
  adminFromMock.mockReturnValue({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    upsert: async () => ({ error: null }),
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Drive the fold into its 23505 arm with a resolvable committed row. */
function arm23505(
  row: {
    id: string;
    name?: string;
    status?: string;
    category_id?: string | null;
    asset_class?: string;
  } | null,
) {
  rpcMock.mockImplementation(async (name: string) => {
    if (name === "finalize_csv_strategy_with_returns") {
      return { data: null, error: DUP_KEY_ERROR };
    }
    return { data: null, error: null };
  });
  resolveFetch.row = row;
}

describe("[140.4-16 / CR-01, re-pointed by 145] the 23505 resolve arm refuses a cross-submission echo", () => {
  it("🔴 THE MERGE CASE: a 2025 payload is refused when the committed strategy already holds 2024", async () => {
    // A prior attempt FULLY committed S with 2024's series (the fold is
    // all-or-nothing, so 23505 ⇒ S has its dailies). Same name — the range
    // check is the only fence that can see the changed FILE.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    seriesProbe.count = 3;
    seriesProbe.minDate = "2024-01-31";
    seriesProbe.maxDate = "2024-03-29";

    const res = await post(SERIES_2025);

    expect(
      res.status,
      "the route reported success for a submission whose file the committed " +
        "strategy does not hold — the user is told 2025.csv saved while S " +
        "carries 2024's rows, on a product whose value is a verified track record",
    ).not.toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_SESSION_REUSED");

    // The economic oracle: NOTHING of the refused submission was written.
    // After the fold the only write vector left on this path is the metadata
    // UPDATE — Pitfall 6's whole point is that it runs AFTER the checks.
    expect(
      updateCalls,
      "the metadata UPDATE ran before/despite the refusal — the 409's " +
        "'refused before writing anything of this submission' copy is a lie",
    ).toEqual([]);
  });

  it("reads BOTH committed boundaries (asc + desc) before echoing, so equality means the committed series", async () => {
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    seriesProbe.count = 3;
    seriesProbe.minDate = "2025-01-31";
    seriesProbe.maxDate = "2025-03-31";

    await post(SERIES_2025);

    expect(seriesProbe.reads).toEqual(["asc", "desc"]);
    // C-08: the re-fetch that precedes the range check carries the full
    // tenant scope — user_id AND wizard_session_id AND source — never the
    // session id alone.
    expect(resolveFetch.filters).toEqual([
      { user_id: USER_ID, wizard_session_id: SESSION, source: "csv" },
    ]);
  });

  it("POSITIVE: a FIRST submit (no 23505) creates through the fold and never runs the resolve arm", async () => {
    // Without this the fence above is satisfied by an arm that refuses
    // everything, which breaks every CSV upload on the product.
    const res = await post(SERIES_2024);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.strategy_id).toBe(EXISTING_ID);
    // Exactly one fold call, carrying the submitted rows as p_rows — the
    // dailies ride the SAME transaction as the strategy row (D-07).
    const calls = foldCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0][1].p_rows).toEqual(SERIES_2024);
    // No resolve reads on the create path.
    expect(resolveFetch.filters).toEqual([]);
    expect(seriesProbe.reads).toEqual([]);
    // The oracle CAN fire: the successful outcome applied the metadata.
    expect(updateCalls).toHaveLength(1);
  });

  it("POSITIVE: the INSTRUCTED retry resolves — same name, committed rows all inside the payload's range", async () => {
    // Window A's recovery: the prior attempt fully committed this very
    // submission; the retry must echo the existing id, not dead-end.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    seriesProbe.count = 3;
    seriesProbe.minDate = "2024-01-31";
    seriesProbe.maxDate = "2024-03-29";

    const res = await post(SERIES_2024);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.strategy_id).toBe(EXISTING_ID);
    // The resolve arm persisted NOTHING itself (the dailies are guaranteed
    // present — the fold committed all-or-nothing): exactly ONE fold call,
    // which rolled back.
    expect(foldCalls()).toHaveLength(1);
    // WARNING 146.1-05 / A4 — CHANGED FROM 1 TO 0, deliberately, and this
    // line WAS the defect A4 closes. An echo is the SAME submission arriving
    // twice; applying THIS request's metadata to the already-committed row is
    // a mutation the user never asked for. See the A4 block at the end of
    // this file for the economic argument.
    expect(updateCalls).toEqual([]);
  });

  it("🔴 RED-TEAM RT-1: a SUPERSET file (appended month) is refused — containment is not identity", async () => {
    // Pre-fix, the outside-range probe passed whenever the committed range
    // sat INSIDE the payload's range — an appended-month re-export was echoed
    // ok:true and its series silently discarded. RED observed against the
    // pre-fix route: this test received the echo (200) instead of the 409.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    seriesProbe.count = 2; // committed Jan–Feb…
    seriesProbe.minDate = "2025-01-31";
    seriesProbe.maxDate = "2025-02-28";

    const res = await post(SERIES_2025); // …payload appends March (3 rows)

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("CSV_SESSION_REUSED");
    expect(updateCalls).toEqual([]);
  });

  it("🔴 RED-TEAM RT-2: a series payload against a ZERO-dailies committed row is refused, never echoed", async () => {
    // The vacuous edge: with zero committed rows, no row can be 'outside'
    // any range, so the pre-fix probe passed and the route echoed ok:true —
    // discarding the series AND enqueueing analytics against an empty
    // strategy (an fmt='trades' row or a pre-fold window-C orphan under a
    // surviving session id). RED observed against the pre-fix route.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    seriesProbe.count = 0;
    seriesProbe.minDate = null;
    seriesProbe.maxDate = null;

    const res = await post(SERIES_2024);

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("CSV_SESSION_REUSED");
    expect(updateCalls).toEqual([]);
  });

  it("an EMPTY payload against a series-bearing committed row is refused (the old fence skipped empty payloads)", async () => {
    // fmt='trades' retry semantics: echo only when the committed series is
    // ALSO empty. A committed 3-row series vs an empty payload is a
    // different file, not the instructed retry.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    seriesProbe.count = 3;
    seriesProbe.minDate = "2024-01-31";
    seriesProbe.maxDate = "2024-03-29";

    // fmt='trades' — an empty daily_returns payload 400s upstream (WR-04),
    // so the trades shape is the only one that reaches the resolve arm empty.
    const res = await POST(
      new NextRequest("http://localhost:3000/api/strategies/csv-finalize", {
        method: "POST",
        body: JSON.stringify({
          wizard_session_id: SESSION,
          fmt: "trades",
          strategy_name: "Alpha",
          daily_returns_series: [],
          // 146.2-03 / G2 — the `category_id` is not decoration. A metadata blob
        // that would run an UPDATE without one is now a 400 at the route
        // boundary, and a 400 never reaches the resolve arm these cases are
        // about. The committed-row fixtures below leave `category_id` OUT
        // (an ABSENT reading), so this request-side value changes nothing
        // about which classification branch runs.
        metadata: {
          category_id: CATEGORY_ID,
          description: "cr01 oracle marker",
        },
        }),
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
      }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ) as any;

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("CSV_SESSION_REUSED");
    expect(updateCalls).toEqual([]);
  });

  it("a FAILED resolve read fails CLOSED — a read we could not make is never read as 'nothing is there'", async () => {
    // supabase-js RESOLVES on a read failure rather than throwing, so an
    // unchecked binding is `null` here and looks exactly like "no stale
    // rows". That is the C-3 defect this fence's original version closed;
    // the moved arm must not re-open it (a fence that cannot run must
    // refuse, not pass).
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    seriesProbe.error = { code: "57014", message: "statement timeout" };

    const res = await post(SERIES_2025);

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(
      updateCalls,
      "the route applied this submission's metadata after failing to " +
        "establish whether resolving was safe",
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 146.1-04 / B3 — WHICH 23505 EARNS THE RESOLVE ARM
// ---------------------------------------------------------------------------

/**
 * The fold's dailies INSERT is a plain INSERT with no `ON CONFLICT`, so a
 * duplicate-date payload raises 23505 on `csv_daily_returns_strategy_date_key`
 * (migration 20260624120000:55-56) — a SECOND, real source of this SQLSTATE on
 * this path. Undiscriminated, it entered the resolve arm, found no committed
 * row and answered 503 "try again shortly": a retry invitation for a permanent
 * input defect that will fail identically forever.
 *
 * ⭐ THE ORACLE IS BEHAVIOURAL. Every case below asserts on whether the
 * `strategies` re-fetch was ISSUED (`resolveFetch.filters`) and on the write
 * vector (`updateCalls`) — never on whether the source contains a particular
 * `if`. A test that asserts the shape of the fix cannot detect a fix that is
 * wired to nothing.
 */

/** The dailies unique index (20260624120000:55-56) — the second 23505 source. */
const DAILIES_DUP_KEY_ERROR = {
  code: "23505",
  message:
    'duplicate key value violates unique constraint "csv_daily_returns_strategy_date_key"',
};

/** The SUPERSEDED session index (20260602190000:52), still listed by the leaf. */
const SUPERSEDED_DUP_KEY_ERROR = {
  code: "23505",
  message:
    'duplicate key value violates unique constraint "strategies_user_wizard_session_uniq"',
};

/** A 23505 carrying no parseable constraint name → `pgConstraintName` = null. */
const UNPARSEABLE_DUP_KEY_ERROR = {
  code: "23505",
  message: "duplicate key value violates a unique constraint",
};

/** Drive the fold into a 23505 carrying an ARBITRARY error shape. */
function arm23505With(
  err: { code?: string; message?: string },
  row: { id: string; name?: string; status?: string } | null,
) {
  rpcMock.mockImplementation(async (name: string) => {
    if (name === "finalize_csv_strategy_with_returns") {
      return { data: null, error: err };
    }
    return { data: null, error: null };
  });
  resolveFetch.row = row;
}

/** Every Sentry step tag captured during the request, in order. */
function sentrySteps(): string[] {
  return vi
    .mocked(captureToSentry)
    .mock.calls.map(
      (c) => (c[1] as { tags?: { step?: string } } | undefined)?.tags?.step ?? "",
    );
}

describe("[146.1-04 / B3] the 23505 branch enters the resolve arm only for a wizard-session fence", () => {
  it("ANTI-REGRESSION: the session constraint STILL resolves — the re-fetch is issued", async () => {
    arm23505With(DUP_KEY_ERROR, {
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
    });
    seriesProbe.count = 3;
    seriesProbe.minDate = "2024-01-31";
    seriesProbe.maxDate = "2024-03-29";

    const res = await post(SERIES_2024);

    expect(res.status).toBe(200);
    expect(
      resolveFetch.filters,
      "B3 narrowed the predicate so far that the ONE 23505 the arm exists " +
        "for no longer reaches it — the instructed retry now dead-ends",
    ).toHaveLength(1);
  });

  it("the SUPERSEDED session constraint name still resolves (older databases)", async () => {
    arm23505With(SUPERSEDED_DUP_KEY_ERROR, {
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
    });
    seriesProbe.count = 3;
    seriesProbe.minDate = "2024-01-31";
    seriesProbe.maxDate = "2024-03-29";

    const res = await post(SERIES_2024);

    expect(res.status).toBe(200);
    expect(resolveFetch.filters).toHaveLength(1);
  });

  it("🔴 THE DAILIES-INDEX 23505 does NOT enter the resolve arm and is not answered with a retry invitation", async () => {
    // A duplicate-date payload that slipped the route boundary raises 23505 on
    // the dailies index. Resolving it is meaningless — there is no committed
    // strategy this session collided with — and the arm's fail-closed 503 tells
    // the user to "try again shortly" for a defect that is permanent.
    arm23505With(DAILIES_DUP_KEY_ERROR, {
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
    });

    const res = await post(SERIES_2024);

    expect(
      resolveFetch.filters,
      "the strategies re-fetch was issued for a 23505 that named the DAILIES " +
        "index — the wrong arm is deciding this request",
    ).toEqual([]);
    expect(seriesProbe.reads).toEqual([]);
    expect(
      res.status,
      "a permanent payload defect was answered with the resolve arm's " +
        "retryable 503 ('try again shortly')",
    ).not.toBe(503);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(
      body.code,
      "the dailies-index 23505 must fall through to the fold-failure arm",
    ).toBe("CSV_FINALIZE_FAIL");
    expect(
      updateCalls,
      "this submission's metadata was written despite the fold rolling back",
    ).toEqual([]);
  });

  it("an UNPARSEABLE 23505 STILL enters the resolve arm — null is UNKNOWN, not 'no constraint'", async () => {
    // `pgConstraintName` returns null when it could not READ a name, not when
    // no constraint was violated. Pre-existing behaviour for UNKNOWN is
    // any-23505 → resolve, and the arm already fails CLOSED (503) when it finds
    // no committed row. Making null bypass the arm converts that fail-closed
    // 503 into a fail-open 500 carrying the wrong copy.
    arm23505With(UNPARSEABLE_DUP_KEY_ERROR, {
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
    });
    seriesProbe.count = 3;
    seriesProbe.minDate = "2024-01-31";
    seriesProbe.maxDate = "2024-03-29";

    const res = await post(SERIES_2024);

    expect(
      resolveFetch.filters,
      "an unparseable 23505 skipped the resolve arm — the leaf's UNKNOWN " +
        "contract was 'simplified' away",
    ).toHaveLength(1);
    expect(res.status).toBe(200);
  });

  it("a NAMED-but-unrecognised constraint is FAIL-LOUD: a distinct Sentry step tag carries the name", async () => {
    // Silence here would bury the arrival of a new constraint on this path
    // inside a generic fold failure. The name is safe to tag: it comes from
    // `message`, which Postgres composes from catalog names only.
    arm23505With(DAILIES_DUP_KEY_ERROR, {
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
    });

    await post(SERIES_2024);

    const steps = sentrySteps();
    expect(
      steps,
      "no capture named the unrecognised constraint — the class is silent",
    ).toContain("finalize-23505-unknown-constraint");
    expect(steps).not.toContain("finalize-resolve-refused");
    expect(steps).not.toContain("finalize-resolve-read-fail");
    const named = vi
      .mocked(captureToSentry)
      .mock.calls.find(
        (c) =>
          (c[1] as { tags?: { step?: string } } | undefined)?.tags?.step ===
          "finalize-23505-unknown-constraint",
      );
    const extra = (named?.[1] as { extra?: Record<string, unknown> } | undefined)
      ?.extra;
    expect(extra?.constraint).toBe("csv_daily_returns_strategy_date_key");
    expect(extra?.pg_code).toBe("23505");
  });
});

// ---------------------------------------------------------------------------
// 146.1-04 / A2 + C4 — TERMINAL STATUS, AND THE TWO FAIL-CLOSED PATHS
// ---------------------------------------------------------------------------

/**
 * A2 — THE CROSS-FLOW ECHO. This is an access-control defect (ASVS V4), not a
 * cosmetic one.
 *
 * The partial unique index the 23505 fires on is
 * `(user_id, wizard_session_id, source) WHERE wizard_session_id IS NOT NULL`
 * (20260728120000:167-169). `status` is NOT in the key. And
 * `src/lib/wizard/localStorage.ts` restores `wizard_session_id`
 * unconditionally from ONE shared storage key, so the manager flow and the
 * CONTRIB-02 contribution flow can arrive carrying the SAME session id.
 *
 * So a manager-flow resubmit (terminal status 'pending_review' — the admin
 * publish queue's membership predicate) could resolve onto a row committed as
 * 'private' and be echoed 200. The row's own status was then echoed back, so
 * the caller was told "saved" for a strategy that will never enter the review
 * queue — and in the other direction an owner-only contribution's id is handed
 * to the manager flow.
 *
 * ⛔ The refusal reuses the EXISTING `refuse()` closure. Minting a code here
 * would move `KNOWN_CSV_FINALIZE_CODES`, `EXPECTED_TABLE_SIZE` and the
 * vocabulary invariant in the same commit, for a state the user cannot act on
 * differently.
 */

/** POST as the CONTRIB-02 contribution flow (terminal status 'private'). */
function postContribution(
  series: Array<{ date: string; daily_return: number }>,
) {
  return POST(
    new NextRequest("http://localhost:3000/api/strategies/csv-finalize", {
      method: "POST",
      body: JSON.stringify({
        wizard_session_id: SESSION,
        fmt: "daily_returns",
        strategy_name: "Alpha",
        daily_returns_series: series,
        // 146.2-03 / G2 — the `category_id` is not decoration. A metadata blob
        // that would run an UPDATE without one is now a 400 at the route
        // boundary, and a 400 never reaches the resolve arm these cases are
        // about. The committed-row fixtures below leave `category_id` OUT
        // (an ABSENT reading), so this request-side value changes nothing
        // about which classification branch runs.
        metadata: {
          category_id: CATEGORY_ID,
          description: "cr01 oracle marker",
        },
        entry_context: "contribution",
      }),
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
      },
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) as any;
}

/** The reason string every `refuse()` capture carries in its Error message. */
function refusalReasons(): string[] {
  return vi
    .mocked(captureToSentry)
    .mock.calls.filter(
      (c) =>
        (c[1] as { tags?: { step?: string } } | undefined)?.tags?.step ===
        "finalize-resolve-refused",
    )
    .map((c) => (c[0] as Error).message);
}

/** The committed series that makes an identical-retry resolve succeed. */
function armCommitted2024() {
  seriesProbe.count = 3;
  seriesProbe.minDate = "2024-01-31";
  seriesProbe.maxDate = "2024-03-29";
}

describe("[146.1-04 / A2] the resolve arm refuses a TERMINAL-STATUS mismatch", () => {
  it("🔴 manager resubmit onto a committed 'private' contribution row is REFUSED", async () => {
    // Without this, the manager flow is handed an owner-only contribution's id
    // and told it was saved — and the strategy never enters the admin review
    // queue, because 'private' is not the queue's membership predicate.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "private" });
    armCommitted2024();

    const res = await post(SERIES_2024);

    expect(
      res.status,
      "a manager-flow submission was answered with a 'private' row's id — a " +
        "cross-flow echo, and the strategy will never reach the review queue",
    ).toBe(409);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_SESSION_REUSED");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(
      updateCalls,
      "this submission's metadata was applied to a row belonging to the " +
        "other flow",
    ).toEqual([]);
    expect(sentrySteps()).toContain("finalize-resolve-refused");
  });

  it("🔴 THE OTHER DIRECTION: a contribution resubmit onto a committed 'pending_review' row is REFUSED", async () => {
    // Both directions, deliberately. One-direction-only coverage lets a
    // half-fix ship green.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    armCommitted2024();

    const res = await postContribution(SERIES_2024);

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("CSV_SESSION_REUSED");
    expect(updateCalls).toEqual([]);
  });

  it("POSITIVE: a contribution retry onto its OWN 'private' row still 200-echoes", async () => {
    // The counterpart that keeps the refusal from being refuse-everything.
    // Without it, A2 is satisfied by an arm that dead-ends every resubmit.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "private" });
    armCommitted2024();

    const res = await postContribution(SERIES_2024);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.strategy_id).toBe(EXISTING_ID);
    expect(body.status).toBe("private");
    // 146.1-05 / A4 — an echo writes no metadata (was 1 before A4).
    expect(updateCalls).toEqual([]);
  });

  it("an ABSENT status column is NOT read as a mismatch — absence is not a value", async () => {
    // The guard mirrors the name check's `typeof === "string" &&` shape for
    // exactly this reason. A guard that refuses every row whose `status` did
    // not come back would ship green without this case.
    //
    // ⚠️ 146.2-01 / A2 RESIDUAL RE-CUT THE OUTCOME, NOT THE RULE. This arm used
    // to assert `200` + `ok:true`, which pinned the echo that the SAME absence
    // then reported as `status: existingRow.status ?? "pending_review"` — a
    // value nobody read. Both halves of A2's discipline are now enforced and
    // they point at DIFFERENT answers: an absent reading is not an observed
    // MISMATCH (so: never the 409 refusal this arm guards), and it is not an
    // observed STATUS either (so: no echo, fail closed). What this arm pins is
    // the first half, and it still discriminates — an A2 check that dropped its
    // `typeof` guard would answer 409 / CSV_SESSION_REUSED here, not 503.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: undefined });
    armCommitted2024();

    const res = await post(SERIES_2024);

    const body = await res.json();
    expect(
      body.code,
      "a row with no readable status was refused as though a mismatch had " +
        "been OBSERVED — absence rendered as a measurement",
    ).not.toBe("CSV_SESSION_REUSED");
    expect(
      sentrySteps(),
      "the resolve arm reported a REFUSAL for a status it never read",
    ).not.toContain("finalize-resolve-refused");
    // The other half: unconfirmable, so nothing is echoed.
    expect(res.status).toBe(503);
    expect(body.code).toBe("CSV_PERSIST_FAIL");
  });

  it("the STATUS comparison runs BEFORE the name check — the reason names the flow, not the name", async () => {
    // A manager request landing on a 'private' row is a wrong-FLOW answer
    // whether or not the names happen to differ too. If the name check spoke
    // first the Sentry reason would send an operator hunting a rename.
    arm23505({ id: EXISTING_ID, name: "Renamed", status: "private" });
    armCommitted2024();

    const res = await post(SERIES_2024);

    expect(res.status).toBe(409);
    const reasons = refusalReasons();
    expect(reasons).toHaveLength(1);
    expect(
      reasons[0],
      "the refusal was attributed to the NAME while the actual fact is that " +
        "two different product flows collided on one session fence",
    ).toMatch(/terminal status/i);
    expect(reasons[0]).not.toMatch(/name mismatch/i);
  });
});

describe("[146.1-04 / C4] both resolve-arm fail-closed paths answer 503 and write NOTHING", () => {
  it("C4a — a FAILED strategies re-fetch fails closed (503) and issues zero metadata updates", async () => {
    // supabase-js RESOLVES on a read failure rather than throwing, so an
    // unchecked binding reads as "no row" — a read we could not make rendered
    // as a measurement. Asserting only the status code would miss a
    // fail-closed path that still issued the metadata UPDATE.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    resolveFetch.error = { code: "57014", message: "statement timeout" };

    const res = await post(SERIES_2024);

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_PERSIST_FAIL");
    expect(
      updateCalls,
      "the route applied this submission's metadata after failing to read " +
        "what is already committed",
    ).toEqual([]);
    expect(sentrySteps()).toContain("finalize-resolve-read-fail");
  });

  it("C4b — a re-fetch that finds NO committed row fails closed (503), never fabricates an echo", async () => {
    // A 23505 with nothing to resolve to: a TOCTOU delete, an RLS hide, or a
    // non-session 23505 that slipped every upstream gate. We cannot establish
    // what exists, so we refuse.
    arm23505(null);

    const res = await post(SERIES_2024);

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("CSV_PERSIST_FAIL");
    expect(updateCalls).toEqual([]);
  });

  it("C4b — a re-fetch row whose id is NOT a uuid fails closed too", async () => {
    arm23505({ id: "not-a-uuid", name: "Alpha", status: "pending_review" });

    const res = await post(SERIES_2024);

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("CSV_PERSIST_FAIL");
    expect(updateCalls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 146.1-04 / C1 — THE ECHO SAYS WHAT WAS COMPARED, AND NOTHING MORE
// ---------------------------------------------------------------------------

/**
 * The resolve arm makes exactly TWO reads of the committed series: its row
 * COUNT and its [min, max] date boundaries. It does not read a single daily
 * value. The residual is documented and ACCEPTED in the route: equal count and
 * equal boundaries with different interior values still echoes 200.
 *
 * ⚖️ FOUNDER CALL (C1): option (b) — honest copy — ships. Option (a), a content
 * hash over the payload, would close the residual but needs persisted state: a
 * third migration in a phase already carrying two, a backfill for every
 * already-committed row, and a nullable-hash fail-open period. It is filed in
 * TODOS.md with that cost.
 *
 * ⭐ THE ASSERTION IS ON ABSENCE. A presence-only check ("does it contain the
 * new sentence?") is satisfied by CONCATENATING the new sentence onto the old
 * over-claiming one — the same hole as the `%5000%` substring failure. Both
 * polarities are asserted here.
 */

/**
 * Claims the arm CANNOT make from a count and two boundary dates. Each is a
 * sentence a reader would act on: "verified" and "confirmed" assert an
 * observation, "identical"/"element by element"/"matches the file you
 * submitted" assert equality of the interior values specifically.
 */
const OVERCLAIM_PHRASES: RegExp[] = [
  /\bverified\b/i,
  /\bconfirmed\b/i,
  /\bidentical\b/i,
  /element[\s-]by[\s-]element/i,
  /matches (?:the )?(?:file|series|track record) you (?:submitted|uploaded)/i,
  /\bevery (?:row|value|daily)\b/i,
];

describe("[146.1-04 / C1] the 200 echo states what was compared and does not over-claim", () => {
  it("the resolve echo carries copy naming BOTH reads and admitting what was not read", async () => {
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    armCommitted2024();

    const res = await post(SERIES_2024);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(
      typeof body.human_message,
      "the 200 echo says nothing about what it compared, so a caller cannot " +
        "tell a fresh save from a resolve onto a row it never re-read",
    ).toBe("string");
    // What it DID read.
    expect(body.human_message).toMatch(/row count/i);
    expect(body.human_message).toMatch(/first and last date/i);
    // ⭐ What it did NOT read — the admission is the whole point of C1.
    expect(
      body.human_message,
      "the echo does not admit that the individual daily values were never " +
        "compared, which is precisely the residual the arm accepts",
    ).toMatch(/not the individual daily values/i);
  });

  it("🔴 ABSENCE: the echo carries NO claim the two reads cannot support", async () => {
    // ⛔ This is the assertion that survives CONCATENATION. Restoring an
    // over-claiming sentence ALONGSIDE the honest one leaves every presence
    // check above green and REDs only here.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    armCommitted2024();

    const res = await post(SERIES_2024);
    const body = await res.json();
    const msg = String(body.human_message ?? "");

    for (const phrase of OVERCLAIM_PHRASES) {
      expect(
        msg,
        `the 200 echo asserts ${phrase} — an observation the arm never made. ` +
          "It read a row count and two boundary dates; it read no daily value " +
          "at all, and a caller acting on this sentence is acting on a claim " +
          "the server cannot support.",
      ).not.toMatch(phrase);
    }
  });

  it("a FRESH create carries no such note — nothing was resolved, so nothing was compared", async () => {
    // The discrimination that keeps the note honest in the other direction: a
    // first submit really did write this payload, and telling that caller
    // "we compared boundaries" would be its own fabricated observation.
    const res = await post(SERIES_2024);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.human_message).toBeUndefined();
  });

  it("BEHAVIOUR UNCHANGED: equal count and boundaries with different interior values still echoes 200", async () => {
    // C1 is a COPY change, not a refusal change. The residual stays open by
    // decision; what changed is that the envelope stops implying it is closed.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    seriesProbe.count = 3;
    seriesProbe.minDate = "2024-01-31";
    seriesProbe.maxDate = "2024-03-29";

    // Same dates, DIFFERENT returns — indistinguishable to a count + boundary
    // read, and accepted as such.
    const res = await post([
      { date: "2024-01-31", daily_return: 0.99 },
      { date: "2024-02-29", daily_return: -0.5 },
      { date: "2024-03-29", daily_return: 0.42 },
    ]);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.strategy_id).toBe(EXISTING_ID);
  });
});

// ---------------------------------------------------------------------------
// 146.1-05 / A4 — AN ECHO MUST NOT REWRITE THE COMMITTED ROW'S METADATA
// ---------------------------------------------------------------------------

/**
 * A 23505 resolve echo means exactly this: a PRIOR attempt for this (user,
 * wizard_session, source='csv') already committed, and THIS attempt's own
 * writes rolled back completely. The route nevertheless ran
 * `applyCsvMetadataUpdate` with THIS request's metadata against the committed
 * row.
 *
 * THE ECONOMIC ORACLE — why this is money math, not hygiene. `asset_class`
 * decides the annualization clock: sqrt(365) for crypto, sqrt(252) for
 * traditional (#597 part 2), and `buildMetadataUpdatePayload` persists the
 * picker choice VERBATIM. The KPIs — Sharpe, Sortino, Calmar, CAGR — are
 * computed by the analytics worker from the dailies the FIRST submission
 * committed, under the clock THAT submission declared. So a retry that flips
 * `asset_class` rewrote the label while the stored numbers kept the old
 * convention: a Sharpe computed on 252 and displayed as a 365 crypto track
 * record. Nothing in the system reconciles the two. For `fmt='trades'` the
 * enqueue gate (`dailyReturnsSeries.length > 0`) means no recompute is even
 * scheduled, so the mismatch is permanent — on a product whose whole value is
 * a verified track record.
 *
 * THE ORACLE IS THE WRITE VECTOR, NEVER THE RETURN VALUE. Every case below
 * drives the real route and watches `updateCalls`. Asserting `fresh === false`
 * on `FinalizeAtomicOutcome` would pass with the field wired to nothing at
 * all — testing the helper instead of the wiring.
 */

/** POST carrying an ARBITRARY metadata block (the A4 cases need asset_class). */
function postWithMetadata(
  series: Array<{ date: string; daily_return: number }>,
  metadata: Record<string, unknown>,
) {
  return POST(
    new NextRequest("http://localhost:3000/api/strategies/csv-finalize", {
      method: "POST",
      body: JSON.stringify({
        wizard_session_id: SESSION,
        fmt: "daily_returns",
        strategy_name: "Alpha",
        daily_returns_series: series,
        metadata,
      }),
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
      },
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) as any;
}

/** Every rpc name the flushed `after()` callbacks issued on the admin client. */
function enqueuedRpcNames(): string[] {
  return enqueueRpcMock.mock.calls.map((c) => String(c[0]));
}

describe("[146.1-05 / A4] the metadata UPDATE belongs to the create, never to its echo", () => {
  it("POSITIVE: a FRESH create still applies this submission's asset_class", async () => {
    // Load-bearing. Without it, "skip the UPDATE on an echo" is
    // indistinguishable from "never UPDATE at all", and never-updating would
    // silently drop every CSV strategy's category, markets, description AND
    // its annualization clock.
    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      // 146.2-03 / G2 — a category-less blob that would run an UPDATE is a 400
      // at the boundary now, so the classification this case is about would
      // never reach the resolve arm without it.
      category_id: CATEGORY_ID,
    });

    expect(res.status).toBe(200);
    expect(
      updateCalls,
      "the fresh create stopped writing its metadata — A4 gated the create " +
        "path instead of the echo path",
    ).toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({ asset_class: "crypto" });
  });

  it("RED an echo against a CLASSIFIED row issues NO metadata UPDATE", async () => {
    // 146.2-01 / R1 NARROWED THIS ARM. It used to pin `updateCalls == []` for
    // EVERY echo, which did not merely miss R1 — it ASSERTED it: a row
    // committed with no classification at all could never receive one, so a
    // crypto track record stayed on the sqrt(252) column default forever. The
    // rule A4 actually needs is about a row that ALREADY carries the user's
    // classification: re-applying this request's metadata there would honour a
    // mutation the user never asked for.
    //
    // `category_id` is the never-classified discriminator (the fixture declares
    // a real UUID here, and the request sends the SAME one — `parseCsvMetadata`
    // drops a non-UUID category_id, which would make the request side absent
    // rather than matching).
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: CATEGORY_ID,
      asset_class: "crypto",
    });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(
      updateCalls,
      "the echo rewrote the already-committed row with THIS request's " +
        "metadata — a mutation applied to a row the user had already " +
        "committed, on a submission the route itself reports as 'nothing " +
        "new was written'",
    ).toEqual([]);
  });

  it("RED ECONOMIC ORACLE: a retry that FLIPS asset_class cannot rewrite the annualization clock", async () => {
    // The committed row was saved as a TRADITIONAL track record and its
    // stored KPIs were computed on sqrt(252). This retry declares 'crypto'
    // (sqrt(365)). If the UPDATE lands, the row claims 365 while every
    // persisted Sharpe/Sortino/CAGR still carries 252 — and no recompute
    // reconciles them (for fmt='trades' none is even enqueued).
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    armCommitted2024();

    await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      // 146.2-03 / G2 — a category-less blob that would run an UPDATE is a 400
      // at the boundary now, so the classification this case is about would
      // never reach the resolve arm without it.
      category_id: CATEGORY_ID,
    });

    const clockWrites = updateCalls.filter((c) => "asset_class" in c.payload);
    expect(
      clockWrites,
      "a retry rewrote the committed strategy's annualization clock while " +
        "its stored KPIs keep the OLD convention — a Sharpe computed on 252 " +
        "presented as a 365 crypto track record",
    ).toEqual([]);
    expect(updateCalls).toEqual([]);
  });

  it("the analytics enqueue STILL fires on a FRESH create", async () => {
    // A4 gates ONE side effect. This is the arm that reds if it gated the
    // fan-out wholesale, which would leave the strategy polling forever.
    await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      // 146.2-03 / G2 — a category-less blob that would run an UPDATE is a 400
      // at the boundary now, so the classification this case is about would
      // never reach the resolve arm without it.
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(enqueuedRpcNames()).toContain("enqueue_compute_job");
  });

  it("the analytics enqueue STILL fires on an ECHO — A4 gates the UPDATE, not the enqueue", async () => {
    // Deliberate: re-enqueueing an echo is harmless-to-good (Phase 143's
    // sweep would do it anyway), and a series-bearing echo whose first
    // attempt lost its enqueue is exactly the case that needs it.
    arm23505({ id: EXISTING_ID, name: "Alpha", status: "pending_review" });
    armCommitted2024();

    await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      // 146.2-03 / G2 — a category-less blob that would run an UPDATE is a 400
      // at the boundary now, so the classification this case is about would
      // never reach the resolve arm without it.
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(
      enqueuedRpcNames(),
      "A4 skipped the enqueue along with the UPDATE — an echo whose first " +
        "attempt lost its enqueue now never computes",
    ).toContain("enqueue_compute_job");
  });
});

// ---------------------------------------------------------------------------
// 146.2-01 / R1 — THE ECHO PATH MUST NOT SILENTLY DROP THE CLASSIFICATION
// ---------------------------------------------------------------------------

/**
 * The recovery A3's own copy instructs ("submit the same file again — an
 * unchanged resubmit from this wizard resolves to the strategy you already
 * started") lands on the 23505 resolve arm. When the FIRST attempt committed
 * the row but died before the metadata UPDATE, that row carries NO
 * classification at all — and A4's echo gate skipped the UPDATE, so the user's
 * choice was dropped for good: `asset_class` stayed at the column default
 * ('traditional' ⇒ sqrt(252)) while the file was a crypto track record, and
 * `category_id` stayed NULL so the row never entered discovery. There is no
 * post-creation editor for either field, so the user cannot repair it.
 *
 * ⭐ THE DISCRIMINATOR IS `category_id IS NULL`, NEVER `asset_class`.
 * `strategies.asset_class` is `NOT NULL DEFAULT 'traditional'`
 * (20260709130000:26-27), so on that column "never classified" and "the user
 * chose traditional" are the SAME stored value — filling there would overwrite
 * a legitimate choice, which is precisely what the ECONOMIC ORACLE above
 * forbids. `category_id` has no default and the fold's INSERT never writes it,
 * while `applyCsvMetadataUpdate` writes BOTH fields in one atomic UPDATE — so a
 * committed NULL is observable proof that UPDATE never ran.
 *
 * ⭐ THE CLOCK-SAFETY GUARD (the empty-series arms). Filling `asset_class` MOVES
 * the annualization clock. On a series-bearing echo that is safe because the
 * enqueue still fires after the awaited UPDATE, so the stored KPIs recompute
 * under the filled clock. On an fmt='trades' echo NO recompute is scheduled
 * (the enqueue is gated on `dailyReturnsSeries.length > 0`), so the route must
 * MEASURE — on this request, against this strategy — whether stored KPIs
 * already exist, and refuse if they do. The measured columns are exactly the
 * seven `PERCENTILE_METRICS` (percentile-core.ts) that rankings fold — the
 * array queries.ts's `PERCENTILE_ANALYTICS_COLUMNS` derives from too.
 * A refusal writes NOTHING: a `category_id`-only partial fill would promote the
 * row into discovery and make KPIs computed under a DIFFERENT clock reachable
 * in listings and percentile ranks.
 */

/** POST an fmt='trades' submission — the format that produces NO series, and
 * therefore the echo on which no recompute will follow the clock. */
function postTradesWithMetadata(metadata: Record<string, unknown>) {
  return POST(
    new NextRequest("http://localhost:3000/api/strategies/csv-finalize", {
      method: "POST",
      body: JSON.stringify({
        wizard_session_id: SESSION,
        fmt: "trades",
        strategy_name: "Alpha",
        daily_returns_series: [],
        metadata,
      }),
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
      },
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) as any;
}

/** The measured PROD shape of the historical failed-with-KPIs class: 7 of the
 * 22 csv strategies with zero dailies carry a non-null `sharpe` AND `cagr` on a
 * `computation_status='failed'` analytics row, computed 2026-05-27 under
 * sqrt(252). Their KPIs are read UNGATED by the discovery listing
 * (StrategyTable.tsx:1091) and folded into percentile ranks
 * (getPercentiles, queries.ts). */
const PROD_FAILED_WITH_KPIS = {
  cagr: 0.32,
  sharpe: 1.41,
  sortino: null,
  calmar: null,
  max_drawdown: null,
  volatility: null,
  cumulative_return: null,
  computation_status: "failed",
};

describe("[146.2-01 / R1] an echo FILLS an absent classification and REFUSES a conflicting one", () => {
  it("RED FILL: an echo against a row committed with NO classification lands this request's clock", async () => {
    // The R1 chain: the fold committed, the connection died before the metadata
    // UPDATE, and the user did what the failure copy told them to do.
    // `category_id: null` is the proof that UPDATE never ran; `asset_class`
    // reads the column DEFAULT, which is not a user choice.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(res.status).toBe(200);
    expect(
      updateCalls,
      "the recovery resubmit dropped the user's classification — the crypto " +
        "track record keeps the 'traditional' column default, so its KPIs are " +
        "annualized sqrt(252) and published as 'Verified', with no editor " +
        "anywhere in the product that could repair it",
    ).toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    // THE ECONOMIC PAIR: the clock lands AND the recompute rides it. A FILL
    // without the enqueue would relabel the row as crypto while every stored
    // Sharpe/Sortino/CAGR kept the sqrt(252) convention.
    expect(
      enqueuedRpcNames(),
      "the clock moved but nothing recomputes the KPIs under it — the same " +
        "mismatch the ECONOMIC ORACLE forbids, arrived at from the other side",
    ).toContain("enqueue_compute_job");
  });

  // ⚖️ 146.2-03 / G3b (2026-08-20) — THE CONFLICT CASE IS NOW TWO CASES, EACH
  // VARYING ONE FIELD. It used to vary BOTH `asset_class` AND `category_id` in
  // a single fixture, and the arm implements them as two SEQUENTIAL `if`
  // blocks — so deleting either one left the other still answering 409 and the
  // single case stayed green over half a fence. Each case below moves exactly
  // one field and holds the other EQUAL, so it reds when its own block goes.

  it("RED REFUSE (asset_class alone): the clock differs, the category matches — 409 with zero writes", async () => {
    // The committed row IS classified. This is not a dropped classification to
    // repair — it is a mutation, and the stored KPIs were computed under the
    // committed clock. `category_id` is held EQUAL so only the asset_class
    // block can produce this refusal.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: CATEGORY_ID,
      asset_class: "traditional",
    });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });

    expect(
      res.status,
      "a resubmit flipped the committed row's annualization clock — the " +
        "stored Sharpe/Sortino/CAGR keep sqrt(252) while the label claims " +
        "sqrt(365), and nothing reconciles them",
    ).toBe(409);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_SESSION_REUSED");
    expect(
      updateCalls,
      "a conflicting resubmit rewrote the committed row's classification — " +
        "the 409's 'we refused before writing anything' copy would be a lie",
    ).toEqual([]);
    // SEAMUX-04: the sentence must describe THIS refusal. The default 409
    // sentence talks about "a different track record", which is not what
    // happened here — the file is identical, the CLASSIFICATION is not.
    expect(typeof body.human_message).toBe("string");
    expect(
      String(body.human_message).toLowerCase(),
      "the refusal reused the different-track-record sentence for a " +
        "classification conflict — the user is told the wrong thing about " +
        "their own submission",
    ).toContain("classification");
  });

  it("RED REFUSE (category_id alone): the category differs, the clock matches — 409 with zero writes", async () => {
    // The other block, in isolation. `asset_class` is held EQUAL, so a fix
    // that only guards the clock leaves this case red: re-categorising a
    // committed strategy from an echo is still a mutation the user did not
    // ask for on THIS submission, and it moves the row between discovery
    // listings.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: OTHER_CATEGORY_ID,
      asset_class: "crypto",
    });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });

    expect(
      res.status,
      "an echo re-categorised the already-committed strategy — a mutation " +
        "on a submission the route reports as 'nothing new was written'",
    ).toBe(409);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_SESSION_REUSED");
    expect(updateCalls).toEqual([]);
    expect(String(body.human_message).toLowerCase()).toContain(
      "classification",
    );
  });

  it("RED TRADES FILL (KPIs measured ABSENT): an empty-series echo fills both fields and enqueues nothing", async () => {
    // fmt='trades' produces no series, so no recompute follows this echo. The
    // guard READ the strategy's analytics row on THIS request and found none —
    // a MEASURED absence, not an assumed one. Nothing exists that the missing
    // recompute could leave stale, so the FILL is clock-safe.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });

    const res = await postTradesWithMetadata({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(res.status).toBe(200);
    expect(
      updateCalls,
      "the trades recovery resubmit dropped the classification — same R1 " +
        "defect, on the one fmt where no recompute would ever have healed it",
    ).toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    expect(
      enqueuedRpcNames(),
      "an empty-series submission scheduled a compute job — there are no " +
        "dailies for it to read",
    ).not.toContain("enqueue_compute_job");
    expect(
      analyticsProbe.reads,
      "the FILL happened without the guard ever reading strategy_analytics — " +
        "clock safety was assumed rather than measured",
    ).toEqual([EXISTING_ID]);
  });

  it("BYTE PIN (Phase 159 D-03, Phase 166 D-18): the guard projects exactly the seven ranked KPIs plus computation_status", async () => {
    // The guard's column list is DERIVED from `PERCENTILE_METRICS` (the one KPI
    // array the percentile callers in queries.ts also derive from) plus the
    // RANK-01 gate column. A reorder, rename or separator change there would
    // silently change what the guard measures before it lets a clock move.
    // ⛔ The expected string is written out BY HAND: recomputing it from
    // PERCENTILE_METRICS would make this pin agree with whatever the source
    // says, so it could never fail.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });

    await postTradesWithMetadata({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(analyticsProbe.selects).toEqual([
      "cagr, sharpe, sortino, calmar, max_drawdown, volatility, cumulative_return, computation_status",
    ]);
  });

  it("RED TRADES REFUSE (KPIs measured PRESENT): stored KPIs on an empty-series echo refuse 409 and write nothing", async () => {
    // The historical PROD class: a zero-dailies strategy whose failed analytics
    // row nonetheless carries a sharpe and a cagr computed under sqrt(252).
    // FILLing here would move the clock with no recompute AND promote the row
    // into discovery, where those stale numbers are read ungated.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    analyticsProbe.row = { ...PROD_FAILED_WITH_KPIS };

    const res = await postTradesWithMetadata({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_SESSION_REUSED");
    expect(
      updateCalls,
      "the clock moved over stored KPIs that nothing will recompute, AND the " +
        "category_id write promoted the row into discovery — a Sharpe " +
        "computed on 252 now ranks in the listings under a crypto label",
    ).toEqual([]);
    expect(enqueuedRpcNames()).toEqual([]);
    expect(typeof body.human_message).toBe("string");
  });

  it("RED A2 RESIDUAL: a committed row whose status did not come back fails closed instead of echoing 'pending_review'", async () => {
    // The arm's own comment says "reporting a status we did not read would be
    // fabricating an observation" — while `?? "pending_review"` did exactly
    // that. A contribution ('private') could be reported as being in the admin
    // review queue on the strength of a fallback nobody measured.
    arm23505({ id: EXISTING_ID, name: "Alpha" });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      // 146.2-03 / G2 — a category-less blob that would run an UPDATE is a 400
      // at the boundary now, so the classification this case is about would
      // never reach the resolve arm without it.
      category_id: CATEGORY_ID,
    });

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_PERSIST_FAIL");
    expect(
      JSON.stringify(body),
      "the echo reported a terminal status it never read — the fabricated " +
        "'pending_review' is indistinguishable from a measured one",
    ).not.toContain("pending_review");
    expect(updateCalls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 146.2-02 — REVIEW-BLOCKER CLOSURE ON THE FILL ARM 146.2-01 INTRODUCED
// ---------------------------------------------------------------------------

/**
 * Two data-integrity defects the phase's own code review found in the arm
 * above. Both are about the same thing from two directions: the FILL arm makes
 * a CLAIM it has not established.
 *
 * BL-01 — IT CLAIMS THE REPAIR HAPPENED. `applyCsvMetadataUpdate` answered
 * `null` on a FAILED UPDATE (it logged and captured to Sentry, then returned
 * the same value a success returns), and the call site only tested for a
 * response object. So a 42501 on the fill answered 200 carrying "…so we applied
 * them to it now." A user who is told the repair landed does not retry, and the
 * crypto track record keeps `asset_class 'traditional'` — sqrt(252) on
 * sqrt(365) returns — permanently, with no post-creation editor to fix it. That
 * is strictly worse than the R1 bug it replaced, which said nothing at all.
 *
 * BL-02 — IT CLAIMS THE RECONCILIATION WILL HAPPEN. The series-bearing arm
 * filled unguarded on the premise "the recompute is the reconciliation", while
 * the empty-series arm MEASURED the stored KPIs and refused. But the recompute
 * is an `after()` enqueue — the exact side effect Phase 143's sweep exists
 * because it DROPS. And a drop after a fill is unhealable: the placeholder
 * writer returns early on a terminal success, and the Phase 143 sweep excludes
 * `computation_status IN (…,'complete',…)`. The steady state is a
 * crypto-labelled, discovery-visible, `complete` row whose Sharpe and CAGR were
 * computed on sqrt(252) — precisely what the empty-series arm refuses to
 * create.
 *
 * THE ECONOMIC INVARIANT BOTH ARMS SERVE, stated independently of any
 * implementation: a strategy's stored KPIs and its `asset_class` label must
 * name the SAME annualization clock — sqrt(365) for crypto, sqrt(252) for
 * traditional (#597 part 2). The route may only move that label when it has
 * established that nothing stale is left wearing the old one. "Established" is
 * a measurement or a guarantee; it is never a premise about a scheduled job.
 */
describe("[146.2-02 / BL-01] a FILL that did not land cannot be reported as applied", () => {
  it("🔴 the metadata UPDATE FAILS on the FILL arm — the echo must not answer 200 'we applied them to it now'", async () => {
    // The R1 chain, with the repair itself failing: RLS denies the UPDATE.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();
    updateOutcome.error = {
      code: "42501",
      message: "new row violates row-level security policy",
    };

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    // The write vector, not the return value: the UPDATE was genuinely
    // attempted, so this arm cannot pass by declining to write.
    expect(
      updateCalls,
      "the fill never issued the UPDATE at all — this case is not testing " +
        "the failure path it claims to test",
    ).toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({ asset_class: "crypto" });

    expect(
      res.status,
      "a FAILED classification repair answered 200 — the crypto track record " +
        "keeps the 'traditional' clock (sqrt(252) on sqrt(365) returns) and " +
        "the user, told it was repaired, will never retry",
    ).toBe(503);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_PERSIST_FAIL");
    expect(
      String(body.human_message ?? ""),
      "the refusal reused the FILL's success copy — it still tells the user " +
        "their classification was applied",
    ).not.toContain("so we applied them to it now");
    // SEAMUX-04: state the fact and put a non-destructive next step ahead of
    // the resubmit. The fill is idempotent — `category_id` still reads NULL.
    expect(String(body.human_message ?? "").toLowerCase()).toContain(
      "did not land",
    );
  });

  it("ANTI-REGRESSION: a FAILED UPDATE on a FRESH CREATE is still non-fatal — the persisted row is not rolled back", async () => {
    // Load-bearing counterweight. BL-01's fix must NOT change the long-standing
    // create-path semantics: `finalize_csv_strategy_with_returns` already
    // committed the strategy and its dailies, so answering 503 there would tell
    // the user nothing was saved while a strategy sits in their account. If
    // this arm reds, the fix leaked out of the arm 146.2-01 introduced.
    updateOutcome.error = {
      code: "42501",
      message: "new row violates row-level security policy",
    };

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      // 146.2-03 / G2 — a category-less blob that would run an UPDATE is a 400
      // at the boundary now, so the classification this case is about would
      // never reach the resolve arm without it.
      category_id: CATEGORY_ID,
    });

    expect(res.status).toBe(200);
    expect(updateCalls).toHaveLength(1);
  });

  it("🔴 an echo carrying NO classification is not a FILL — it neither claims one nor mutates the committed row", async () => {
    // `fillClassification` widens the metadata gate. With nothing to fill, that
    // widened gate wrote this request's OTHER metadata onto a row a PRIOR
    // request committed — the mutation-on-an-echo A4 forbids — while the copy
    // told the user their category and asset class had been applied.
    //
    // ⚖️ 146.2-03 / G2 (2026-08-20) — THE BLOB CHANGED, THE RULE DID NOT. This
    // case used to send `{description: "…"}`: a real UPDATE payload with no
    // classification in it. That blob is now refused at the route BOUNDARY
    // (the case below pins it), because it was also the blob that made the
    // FILL discriminator's proof false. What remains reachable — and what the
    // gate must still get right — is an echo whose metadata writes NOTHING:
    // no fill, no UPDATE, and above all no claim that a repair happened.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {});

    expect(res.status).toBe(200);
    expect(
      updateCalls,
      "an echo with no classification to fill still issued a metadata " +
        "UPDATE — A4's rule, breached through the fill arm's gate",
    ).toEqual([]);
    const body = await res.json();
    expect(
      String(body.human_message ?? ""),
      "the echo claimed a classification repair on a request that carried no " +
        "classification",
    ).not.toContain("so we applied them to it now");
  });

  it("🔴 146.2-03 / G2: the blob that made the FILL discriminator's proof false is refused at the boundary", async () => {
    // THE ROUTE-LEVEL HALF of the G2 invariant (the pure-function half lives in
    // csv-finalize-rpc.test.ts). A blob carrying real metadata but NO
    // `category_id` used to run a genuine UPDATE and leave `category_id` NULL —
    // so the resolve arm's "a committed NULL proves the UPDATE never ran" was
    // FALSE, and a later same-session resubmit took the FILL arm and rewrote
    // description/aum/markets/asset_class the user never resubmitted.
    //
    // The oracle is the WRITE VECTOR plus the status: refused before anything
    // was written, and refused as a CALLER error naming the field, not as a
    // 500 and not silently.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      description: "a mutation the user never asked for",
      aum: "1000",
    });

    expect(
      res.status,
      "a metadata blob with no category_id ran a real UPDATE and left " +
        "category_id NULL — the committed NULL no longer proves the UPDATE " +
        "never ran, and the FILL arm's whole discriminator is unsound",
    ).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_INVALID_FORMAT");
    expect(body.debug_context?.field).toBe("metadata.category_id");
    expect(
      updateCalls,
      "the refused blob still reached the metadata UPDATE",
    ).toEqual([]);
    // Refused BEFORE any side effect: the fold never ran either.
    expect(foldCalls()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 159-06 / RANK-07 — THE FILL DISCRIMINATOR IS A TOCTOU UNLESS SQL DECIDES IT
// ---------------------------------------------------------------------------

/**
 * The FILL arm reads `category_id IS NULL` and then, later, writes. Between
 * those two moments sits a whole request: two more reads (count + boundaries),
 * the clock-safety guard's analytics read, and the metadata parse. Two
 * resubmits of the SAME wizard session — a double-clicked "submit", a retry
 * fired while the first was still in flight — both read NULL, both conclude
 * "never classified, safe to fill", and both write.
 *
 * WHAT THAT COSTS, stated as economics and not as hygiene. The two requests do
 * not have to agree: the user can edit the classification between the submit
 * that hung and the retry. Whichever UPDATE lands SECOND silently overwrites
 * the first, and `asset_class` is the ANNUALIZATION CLOCK (#597 part 2). The
 * strategy's stored Sharpe/Sortino/Calmar/CAGR are computed once, from the
 * dailies the fold committed, under whichever clock the worker read — so the
 * surviving label and the surviving numbers can name DIFFERENT clocks, with no
 * post-creation editor anywhere in the product to repair either.
 *
 * AND BOTH WRITERS ARE TOLD IT WORKED — the BL-01 class, arrived at from a new
 * direction. PostgREST reports NO error when an UPDATE matches zero rows, so a
 * raced-out writer receives byte-identically what a winner receives. BL-01 made
 * `applyCsvMetadataUpdate` stop answering "applied" to a FAILED update; a
 * matched-nothing update is the same lie with a different mechanism.
 *
 * THE FIX THESE CASES PIN: the check and the set become ONE statement —
 * `.is("category_id", null)` on the UPDATE chain — and the row count is
 * OBSERVED via `.select("id")`, because that is the only thing that
 * distinguishes the two writers. The loser is then refused honestly, and its
 * remedy is real: resubmitting reads a now-non-NULL `category_id` and takes the
 * ALREADY-CLASSIFIED arm, which echoes 200 when the two agree and 409 naming
 * both values when they do not. Divergence resolves LOUDLY instead of
 * last-writer-wins.
 */

/** Two same-session resubmits, both arriving on a never-classified row. */
async function raceTwoFills() {
  arm23505({
    id: EXISTING_ID,
    name: "Alpha",
    status: "pending_review",
    category_id: null,
    asset_class: "traditional",
  });
  armCommitted2024();

  const responses = await Promise.all([
    postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    }),
    postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    }),
  ]);
  return {
    responses,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    winners: responses.filter((r: any) => r.status === 200),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    losers: responses.filter((r: any) => r.status !== 200),
  };
}

/** The FILL arm's "did not land" warn lines, so the RESULT KIND is assertable
 * (the route interpolates it) — that is where `raced` and `update_failed` stay
 * distinguishable after both funnel into the same refusal. */
function fillDidNotLandWarnings(): string[] {
  return vi
    .mocked(console.warn)
    .mock.calls.map((c) => String(c[0]))
    .filter((line) => line.includes("classification FILL did not land"));
}

/** Sentry captures from the metadata UPDATE step — an INFRASTRUCTURE fault
 * signal. A lost race is not one. */
function metadataUpdateCaptures(): unknown[] {
  return vi
    .mocked(captureToSentry)
    .mock.calls.filter(
      (c) =>
        (c[1] as { tags?: { step?: string } } | undefined)?.tags?.step ===
        "metadata-update",
    );
}

describe("[159-06 / RANK-07] two same-session resubmits race the FILL arm — SQL decides the winner", () => {
  it("🔴 THE RACE: two concurrent FILLs on one never-classified row — exactly ONE may report the repair", async () => {
    const { winners, losers } = await raceTwoFills();
    await flushAfter();

    // Load-bearing precondition: BOTH requests genuinely reached the write.
    // Without this the case could pass by one of them refusing earlier for an
    // unrelated reason, and would prove nothing about the race.
    expect(
      updateCalls,
      "only one request reached the metadata UPDATE — this case is not " +
        "exercising the race it claims to exercise",
    ).toHaveLength(2);

    expect(
      winners.length,
      "BOTH concurrent resubmits were told their classification was applied. " +
        "Only one UPDATE survives, so the other user-visible claim is false — " +
        "and when the two submissions disagree, the loser's asset_class (the " +
        "annualization clock, #597 part 2) is silently overwritten while its " +
        "author is told it landed, on a row whose stored Sharpe and CAGR no " +
        "editor can repair",
    ).toBe(1);
    expect(losers).toHaveLength(1);
  });

  it("a strategy published after the read is not touched, and the submitter is told so (Phase 305)", async () => {
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();
    casRow.publishedMeanwhile = true;
    const res = await postWithMetadata(SERIES_2024, { asset_class: "crypto", category_id: CATEGORY_ID });
    await flushAfter();
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].eqFilters.status).toBe("pending_review");
    expect(res.status).toBe(503);
    expect(casRow.categoryIdIsNull).toBe(true);
  });

  it("🔴 NO FALSE RECEIPT: the raced-out writer gets the refusal, never the FILL's success copy", async () => {
    const { losers } = await raceTwoFills();
    await flushAfter();

    const loser = losers[0];
    expect(
      loser,
      "the raced-out writer received a 200 — PostgREST reports no error on a " +
        "zero-row UPDATE, so without counting rows a loser is byte-identical " +
        "to a winner (the BL-01 false-receipt class, new mechanism)",
    ).toBeDefined();
    expect(loser.status).toBe(503);
    const body = await loser.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_PERSIST_FAIL");
    expect(
      String(body.human_message ?? ""),
      "the raced-out writer was handed the FILL's success sentence — a user " +
        "told the repair happened does not retry, and the retry is the whole " +
        "remedy: it reads the now-non-NULL category_id and adjudicates any " +
        "divergence at the 409",
    ).not.toContain("so we applied them to it now");
    expect(String(body.human_message ?? "").toLowerCase()).toContain(
      "did not land",
    );

    // THE RESULT KIND, not just the status: a lost race and a broken UPDATE
    // share the refusal but must not share the diagnosis.
    expect(
      fillDidNotLandWarnings().join(" | "),
      "the lost race was logged as something other than a race — the operator " +
        "reading this line cannot tell a contention problem from an RLS/SQL " +
        "fault",
    ).toContain("raced");
    expect(
      metadataUpdateCaptures(),
      "a lost race paged Sentry as an infrastructure fault — contention is " +
        "the system working, and alerting on it trains the alert away",
    ).toEqual([]);
  });

  it("CONTROL: a genuine UPDATE error is still update_failed — an error is not a race", async () => {
    // The distinctness pin. Both outcomes end at the same honest 503, so the
    // only thing keeping them apart is the kind the route names and whether it
    // treats the event as an infrastructure fault.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();
    updateOutcome.error = {
      code: "42501",
      message: "new row violates row-level security policy",
    };

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("CSV_PERSIST_FAIL");
    const warnings = fillDidNotLandWarnings().join(" | ");
    expect(
      warnings,
      "an RLS denial was reported as a lost race — the operator chases " +
        "contention that does not exist while the policy stays broken",
    ).toContain("update_failed");
    expect(warnings).not.toContain("raced");
    expect(
      metadataUpdateCaptures(),
      "a real UPDATE failure stopped reaching Sentry — NEW-C14-04's " +
        "alertability was collateral damage of the CAS",
    ).toHaveLength(1);
  });

  it("WIRING PIN: the FILL's UPDATE carries the CAS predicate the route — not the mock — decided", async () => {
    // Neuterable by construction: delete `.is("category_id", null)` from the
    // route's chain and this reds. Only the route can put that filter here.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(res.status).toBe(200);
    expect(updateCalls).toHaveLength(1);
    expect(
      updateCalls[0].isFilters,
      "the FILL's UPDATE went out without the compare-and-set premise — the " +
        "discriminator is re-checked nowhere, so the check and the set are two " +
        "statements again and any concurrent resubmit can slip between them",
    ).toEqual({ category_id: null });
    // The row scope is unchanged: this strategy, this user, and the status it was read with.
    expect(updateCalls[0].eqFilters).toEqual({
      id: EXISTING_ID,
      user_id: USER_ID,
      status: "pending_review",
    });
  });

  it("ANTI-REGRESSION: the CAS does not refuse a FRESH create — a fresh row's category_id is NULL too", async () => {
    // T-159-20. The fresh arm reaches the same UPDATE, and the fold's INSERT
    // never writes `category_id`, so the predicate matches there by
    // construction. If this reds, the CAS started refusing legitimate first
    // writes — the strategy persists with no classification at all and the
    // route says so, which is worse than the race it was closing.
    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(res.status).toBe(200);
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
  });

  it("🔴 INVERTED ROLES: the FRESH arm loses the CAS too — a raced-out fresh writer must not get `ok: true`", async () => {
    // Red-team of RANK-07. The CAS predicate rides BOTH arms, but the refusal
    // was qualified on `outcome.fillClassification`, so a raced FRESH writer
    // fell straight through to the 200 success envelope — a false receipt in
    // exactly the double-submit scenario this phase closes, with the loser's
    // category_id and asset_class (the annualization clock, #597 part 2)
    // silently discarded.
    //
    // Roles inverted relative to raceTwoFills(): writer B takes the FILL arm
    // and its CAS lands first; writer A believes it is the fresh writer and
    // matches zero rows. Driven sequentially on purpose — the hazard is the
    // committed DB STATE A's UPDATE meets, and sequencing makes which writer
    // loses deterministic instead of interleaving-dependent.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();
    const bRes = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    // Load-bearing precondition: B genuinely won the CAS. Without this, A
    // could be refused for some unrelated reason and this case would prove
    // nothing.
    expect(bRes.status).toBe(200);
    expect(casRow.categoryIdIsNull).toBe(false);

    // Writer A: the fold succeeds for it (no 23505), so the route takes the
    // FRESH arm — and its CAS still matches zero rows.
    rpcMock.mockImplementation(async (name: string) => {
      if (name === "finalize_csv_strategy_with_returns") {
        return { data: EXISTING_ID, error: null };
      }
      return { data: null, error: null };
    });

    const aRes = await postWithMetadata(SERIES_2024, {
      asset_class: "traditional",
      category_id: OTHER_CATEGORY_ID,
    });
    await flushAfter();

    expect(updateCalls, "writer A never reached the metadata UPDATE").toHaveLength(2);
    expect(
      aRes.status,
      "the raced-out FRESH writer was told its submission succeeded while its " +
        "asset_class — the annualization clock — was discarded by the CAS. " +
        "PostgREST reports no error on a zero-row UPDATE, so nothing else in " +
        "the response distinguishes this from a real success (BL-01: no false " +
        "receipts)",
    ).not.toBe(200);
    const body = await aRes.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_PERSIST_FAIL");
    // The copy must be HONEST for this arm: the fill arm's "nothing was
    // changed" is false here — writer A's strategy row is committed.
    expect(String(body.human_message ?? "")).not.toContain("nothing was changed");
    expect(String(body.human_message ?? "").toLowerCase()).toContain("saved");
    // Contention is not an outage: no Sentry page for the lost race (B's
    // successful write left no capture either).
    expect(metadataUpdateCaptures()).toEqual([]);
  });

  it("CONTROL: a fresh writer that wins the CAS is untouched — and a fresh 'noop'/failed metadata write still 200s", async () => {
    // The anti-overreach pin for the fix: only 'raced' may refuse on the fresh
    // arm. `update_failed` answering 200 on a fresh create is the deliberate
    // long-standing call (the strategy row persisted; failing the request over
    // a metadata write is worse), and dropping the arm qualifier wholesale
    // would have flipped it.
    updateOutcome.error = {
      code: "42501",
      message: "new row violates row-level security policy",
    };

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(
      res.status,
      "a FAILED metadata write on a FRESH create started rolling the request " +
        "back — the persisted strategy is not un-persisted by a 503",
    ).toBe(200);
  });
});

describe("[146.2-02 / BL-02] the series-bearing FILL measures the clock safety it used to assume", () => {
  it("🔴 THE ECONOMIC CASE: a series-bearing fill over COMPLETE, sqrt(252)-computed KPIs is refused", async () => {
    // The committed row is never-classified (`category_id` NULL ⇒ the first
    // attempt's metadata UPDATE never ran) AND the worker already finished it:
    // `computation_status: 'complete'` with a real sharpe and cagr, computed
    // under the column default 'traditional' ⇒ sqrt(252).
    //
    // This request declares crypto ⇒ sqrt(365). Filling moves the LABEL. The
    // only thing that would move the NUMBERS is the `after()` enqueue, which is
    // not guaranteed to run — and if it drops, nothing heals it: the
    // placeholder writer returns early on a terminal success and the Phase 143
    // sweep excludes 'complete'. The row would sit crypto-labelled and
    // discovery-visible with sqrt(252) numbers, which is the exact state the
    // empty-series arm refuses to create.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();
    analyticsProbe.row = {
      ...PROD_FAILED_WITH_KPIS,
      computation_status: "complete",
    };

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(
      analyticsProbe.reads,
      "the series-bearing fill never READ strategy_analytics — clock safety " +
        "was assumed from the arm it arrived on, not measured on this request",
    ).toEqual([EXISTING_ID]);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("CSV_SESSION_REUSED");
    expect(
      updateCalls,
      "the clock moved to crypto (sqrt(365)) over stored KPIs computed on " +
        "sqrt(252), on the strength of an after() enqueue that is not " +
        "guaranteed to run — and the category_id write promoted the row into " +
        "discovery, where those numbers are read ungated",
    ).toEqual([]);
    expect(
      enqueuedRpcNames(),
      "a refusal that writes nothing still scheduled a recompute",
    ).toEqual([]);
  });

  it("SYMMETRY: the empty-series arm still refuses the same state — the fix moved the guard UP, never down", async () => {
    // Non-negotiable direction check. If BL-02 had been "closed" by removing
    // the empty-series guard so the two arms agreed, this arm would go green
    // at 200 and the whole clock-safety rule would be gone.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    analyticsProbe.row = { ...PROD_FAILED_WITH_KPIS };

    const res = await postTradesWithMetadata({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });

    expect(res.status).toBe(409);
    expect(updateCalls).toEqual([]);
  });

  it("POSITIVE: a series-bearing fill over MEASURED-ABSENT KPIs still lands the clock and rides the recompute", async () => {
    // The guard is a measurement, not a blanket refusal. `analyticsProbe.row`
    // is null — the read HAPPENED and found nothing — so no stored number
    // carries the old convention and the fill is clock-safe. Without this arm,
    // "refuse everything" would pass BL-02 while destroying R1's repair.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(res.status).toBe(200);
    expect(analyticsProbe.reads).toEqual([EXISTING_ID]);
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    expect(enqueuedRpcNames()).toContain("enqueue_compute_job");
  });

  it("a FAILED clock-safety read on the SERIES-BEARING arm fails CLOSED — an unmeasurable clock is never moved", async () => {
    // The empty-series arm already had this. Symmetry means the series-bearing
    // arm gets it too: a read we could not make is never read as "nothing is
    // there", because that reading is exactly the licence to move the clock.
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: null,
      asset_class: "traditional",
    });
    armCommitted2024();
    analyticsProbe.error = { code: "PGRST301", message: "JWT expired" };

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("CSV_PERSIST_FAIL");
    expect(updateCalls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 146.2-03 / G1 — THE CLOCK-SAFETY GUARD IS A TRUTH TABLE, NOT A PRESENCE TEST
// ---------------------------------------------------------------------------

/**
 * BL-02 gave the series-bearing fill a guard. G1 is about the ROW THAT GUARD
 * CANNOT SEE: an analytics row that EXISTS with every ranked KPI column NULL.
 * Every fixture in this file before now supplied either `row: null` or a
 * KPI-BEARING row, so the guard could be degraded all the way down to
 * `storedKpis !== null` — or left as it shipped — and no case here would move.
 *
 * ⭐ THE TRUTH TABLE, and why all-null-KPI is TWO different facts:
 *
 *   1. no row at all                          → FILL is safe
 *   2. any KPI column non-null                → REFUSE
 *   3. all KPIs null AND status 'computing'   → FILL (Phase 269, DEBT-12)
 *   4. all KPIs null AND any other status     → FILL is safe
 *
 * ⚖️ PHASE 269 (DEBT-12, founder ruling 2026-12-09) — CASE 3 USED TO REFUSE and
 * the two cases below that pinned the refusal are now fill tests. The history,
 * kept as lineage: mid-compute every KPI reads NULL, and the recompute a fill
 * leans on can be ABSORBED, not scheduled — `_enqueue_compute_job_internal`
 * dedupes onto the job already running and returns its id, and this route's
 * enqueue carries no idempotency key. That job snapshotted
 * `strategies.asset_class` BEFORE the fill, so it could write sqrt(252) numbers
 * onto a row the fill just relabelled 'crypto' and mark it 'complete', which
 * the Phase 143 sweep excludes (Sharpe understated by sqrt(365/252) ≈ 1.204x).
 *
 * What reconciles a case-3 fill now is two things, one per half of the race:
 * the fill arm's enqueue is AWAITED after the classification UPDATE (a job that
 * has already finished is re-run on the new clock, and a failure is a loud 503),
 * and the worker's post-done class check (plan 05) reconciles a job still in
 * flight whichever way the race falls. The one residual the ruling names — the
 * worker dying between its done-mark and that check while a fill lands — is
 * recorded, not swept.
 *
 * ⛔ CASE 4 IS THE COUNTERWEIGHT AND IT IS LOAD-BEARING.
 * `writeFailedStrategyAnalyticsPlaceholder` writes exactly that row — status,
 * error and flags, NO KPI columns — and it is the PRIMARY population the R1
 * repair exists for. A guard "fixed" by refusing whenever a row exists passes
 * case 3 and destroys the repair this phase ships, which is why both arms are
 * asserted here.
 *
 * ⚖️ THE ECONOMIC INVARIANT, stated independently of the implementation: a
 * strategy's stored KPIs and its `asset_class` label must name the SAME
 * annualization clock. The route may move that label only when it has
 * established that nothing stale is left wearing the old one — and "the KPI
 * columns are empty right now" is not that establishment while a worker is
 * mid-flight holding the old label in a local variable.
 */

/** A `strategy_analytics` row that EXISTS with every ranked KPI column NULL. */
function analyticsRowAllNull(
  computationStatus: string,
): Record<string, unknown> {
  return {
    cagr: null,
    sharpe: null,
    sortino: null,
    calmar: null,
    max_drawdown: null,
    volatility: null,
    cumulative_return: null,
    computation_status: computationStatus,
  };
}

/** The never-classified committed row every case below resolves onto. */
function armNeverClassifiedRow() {
  arm23505({
    id: EXISTING_ID,
    name: "Alpha",
    status: "pending_review",
    category_id: null,
    asset_class: "traditional",
  });
}

describe("[146.2-03 / G1] an all-null-KPI analytics row is TWO facts, and only one of them is fillable", () => {
  it("[269 / DEBT-12] CASE 3: a 'computing' all-null row FILLS, and the fill's enqueue is awaited after the UPDATE", async () => {
    // The row exists, every ranked KPI is NULL, and the worker may be mid-flight
    // holding the PRE-FILL asset_class. Phase 269 (DEBT-12, founder ruling
    // 2026-12-09) removed the refusal: the fill lands, its enqueue is AWAITED
    // (so it is observable before any after() callback runs), and the worker's
    // post-done class check reconciles a job that absorbed the enqueue.
    armNeverClassifiedRow();
    armCommitted2024();
    analyticsProbe.row = analyticsRowAllNull("computing");

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });

    // Every assertion below runs BEFORE flushAfter(): the fill arm awaited its
    // enqueue, so nothing here may depend on an after() callback.
    expect(
      analyticsProbe.reads,
      "the guard never read strategy_analytics at all",
    ).toEqual([EXISTING_ID]);
    expect(
      res.status,
      "a classification fill arriving while a recompute is in flight was " +
        "refused again (DEBT-12 acceptance (a): the fill is never refused)",
    ).toBe(200);
    expect(
      updateCalls,
      "the fill did not issue exactly one classification UPDATE",
    ).toHaveLength(1);
    expect(
      updateCalls[0].payload,
      "the UPDATE did not carry the requested classification",
    ).toMatchObject({ asset_class: "crypto", category_id: CATEGORY_ID });
    expect(
      enqueueRpcMock,
      "the fill arm's enqueue was not awaited: it is observable only after " +
        "flushAfter(), so a dropped after() callback would be silent",
    ).toHaveBeenCalledTimes(1);
    expect(enqueueRpcMock.mock.calls[0][0]).toBe("enqueue_compute_job");
    expect(enqueueRpcMock.mock.calls[0][1]).toMatchObject({
      p_kind: "compute_analytics_from_csv",
    });
    await flushAfter();
    expect(
      enqueueRpcMock,
      "the fill arm enqueued a SECOND time from an after() callback",
    ).toHaveBeenCalledTimes(1);
  });

  it("⛔ CASE 4: the SAME all-null row marked 'failed' still FILLS — this is the primary R1 recovery population", async () => {
    // THE COUNTERWEIGHT. `writeFailedStrategyAnalyticsPlaceholder` writes
    // exactly this row (status/error/flags, no KPI columns) whenever the
    // enqueue drops, which is the state the R1 repair exists for. A guard
    // hardened into "refuse whenever a row exists" would pass the case above
    // and silently delete this phase's whole reason to exist.
    armNeverClassifiedRow();
    armCommitted2024();
    analyticsProbe.row = analyticsRowAllNull("failed");

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(
      res.status,
      "the guard refused a row with NO stored KPI at all — the clock-safety " +
        "rule became 'never repair', and a crypto track record keeps the " +
        "sqrt(252) column default with no editor anywhere that could fix it",
    ).toBe(200);
    expect(analyticsProbe.reads).toEqual([EXISTING_ID]);
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    // The economic pair: the clock lands AND the recompute rides it.
    expect(enqueuedRpcNames()).toContain("enqueue_compute_job");
  });

  it("⛔ CASE 4, second reading: an all-null row still 'pending' FILLS — the worker has not snapshotted anything yet", async () => {
    // The discrimination that keeps case 3 keyed on 'computing' rather than on
    // "not terminal". A 'pending' row means the job has not STARTED, so it has
    // not read `asset_class` yet and will read the POST-fill value. Refusing
    // here would strand every user whose worker is merely busy.
    armNeverClassifiedRow();
    armCommitted2024();
    analyticsProbe.row = analyticsRowAllNull("pending");

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(res.status).toBe(200);
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({ asset_class: "crypto" });
  });

  it("[269 / DEBT-12] CASE 3 on the EMPTY-SERIES arm too: it FILLS, and no enqueue is issued (there is no series to recompute)", async () => {
    // Symmetry, in the direction BL-02 established: the series-bearing arm and
    // the empty-series arm answer case 3 the same way. The empty-series arm has
    // no dailies, so there is no enqueue to await or schedule; the worker's
    // post-done class check is what reconciles a job already in flight.
    armNeverClassifiedRow();
    analyticsProbe.row = analyticsRowAllNull("computing");

    const res = await postTradesWithMetadata({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });

    expect(
      res.status,
      "a case-3 fill on the empty-series arm was refused (DEBT-12: the fill " +
        "is never refused)",
    ).toBe(200);
    expect(updateCalls, "the fill did not issue its classification UPDATE").toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    expect(analyticsProbe.reads).toEqual([EXISTING_ID]);
    expect(
      enqueuedRpcNames(),
      "the empty-series fill enqueued a recompute before the response",
    ).toEqual([]);
    await flushAfter();
    expect(
      enqueuedRpcNames(),
      "the empty-series fill scheduled a recompute from an after() callback",
    ).toEqual([]);
  });

  /**
   * Phase 269 — drive the admin client so a `strategy_analytics` placeholder
   * upsert is OBSERVABLE (the default admin mock swallows it). The returned spy
   * is what the no-placeholder assertions read.
   */
  function armPlaceholderSpy() {
    const upsertSpy = vi.fn(async () => ({ error: null }));
    adminFromMock.mockReturnValue({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
      }),
      upsert: upsertSpy,
    });
    return upsertSpy;
  }

  async function post503Body(res: Response) {
    const body = await res.json();
    expect(body.ok, "the 503 envelope must carry ok:false").toBe(false);
    expect(body.code).toBe("CSV_PERSIST_FAIL");
    return body as { human_message: string; debug_context: { strategy_id: string } };
  }

  it("[269 / DEBT-12] a FILL whose awaited enqueue FAILS is a loud 503 that says the classification WAS applied, and writes no placeholder", async () => {
    // The enqueue errors on every attempt. Before Phase 269 the fill answered
    // 200 and the failure lived in an after() callback nobody observed.
    armNeverClassifiedRow();
    armCommitted2024();
    analyticsProbe.row = analyticsRowAllNull("computing");
    enqueueRpcMock.mockResolvedValue({
      error: { code: "XX000", message: "enqueue boom" },
    });
    const upsertSpy = armPlaceholderSpy();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    const body = await post503Body(res);
    await flushAfter();

    expect(
      res.status,
      "a failed fill-arm enqueue was answered as a success: the dropped " +
        "recompute is silent again",
    ).toBe(503);
    expect(
      res.headers.get("cache-control"),
      "the 503 must carry NO_STORE_HEADERS like every other envelope here",
    ).toMatch(/no-store/);
    expect(
      updateCalls,
      "the 503 copy says the classification was applied, so the UPDATE must " +
        "have run",
    ).toHaveLength(1);
    expect(body.human_message.toLowerCase()).toContain("applied");
    expect(
      body.human_message.toLowerCase(),
      "the copy must say the recalculation was NOT queued",
    ).toContain("could not be queued");
    expect(body.debug_context).toEqual({ strategy_id: EXISTING_ID });
    expect(
      upsertSpy,
      "a 'failed' placeholder was written over a row a live job may be " +
        "computing, and rebuilt its data_quality_flags wholesale",
    ).not.toHaveBeenCalled();
    expect(captureToSentry).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        tags: expect.objectContaining({ step: "csv-analytics-enqueue" }),
      }),
    );
  });

  it("[269 / DEBT-12] a 40001 that loses its single retry on the FILL arm is also a 503 with no placeholder", async () => {
    armNeverClassifiedRow();
    armCommitted2024();
    analyticsProbe.row = analyticsRowAllNull("computing");
    enqueueRpcMock.mockResolvedValue({
      error: { code: "40001", message: "could not serialize access" },
    });
    const upsertSpy = armPlaceholderSpy();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await post503Body(res);
    await flushAfter();

    expect(res.status).toBe(503);
    expect(
      enqueueRpcMock,
      "the 164.6 retry-once on a 40001 was lost in the extraction",
    ).toHaveBeenCalledTimes(2);
    expect(upsertSpy, "a placeholder was written on the fill arm").not.toHaveBeenCalled();
  });

  it("[269 / DEBT-12] the unmeasured-status corner (no computation_status came back) still REFUSES, and its copy does not claim a compute is running", async () => {
    // Absence of a measurement never licenses moving the clock. The column is
    // NOT NULL DEFAULT 'pending', so a measured reading is always a string.
    armNeverClassifiedRow();
    armCommitted2024();
    const row = analyticsRowAllNull("computing");
    delete row.computation_status;
    analyticsProbe.row = row;

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(
      res.status,
      "a fill landed on a row whose computation_status was never measured",
    ).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("CSV_SESSION_REUSED");
    expect(updateCalls, "a refusal wrote the classification").toEqual([]);
    expect(enqueuedRpcNames(), "a refusal scheduled a recompute").toEqual([]);
    const copy = String(body.human_message).toLowerCase();
    expect(copy).toContain("could not confirm");
    expect(
      copy,
      "the old case-3 sentence claimed a compute is running; this corner " +
        "measured no such thing",
    ).not.toContain("being computed right now");
  });

  it("[269 / DEBT-12] CASE 2 is unchanged: a stored KPI on a 'computing' row still REFUSES", async () => {
    armNeverClassifiedRow();
    armCommitted2024();
    analyticsProbe.row = { ...analyticsRowAllNull("computing"), sharpe: 1.1 };

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(
      res.status,
      "removing the case-3 refusal also let a KPI-bearing row be relabelled",
    ).toBe(409);
    expect(updateCalls).toEqual([]);
    expect(enqueuedRpcNames()).toEqual([]);
  });

  it("[269 / DEBT-12] a FRESH create still enqueues ONLY through after(), and an enqueue failure there still writes the placeholder", async () => {
    const upsertSpy = armPlaceholderSpy();
    enqueueRpcMock.mockResolvedValue({
      error: { code: "XX000", message: "enqueue boom" },
    });

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });

    expect(res.status, "a fresh create must stay a 200 on an enqueue drop").toBe(200);
    expect(
      enqueueRpcMock,
      "the fresh path awaited its enqueue: only the FILL arm may",
    ).not.toHaveBeenCalled();
    await flushAfter();
    expect(enqueuedRpcNames()).toContain("enqueue_compute_job");
    expect(
      upsertSpy,
      "the fresh path lost its failed-placeholder behaviour",
    ).toHaveBeenCalledTimes(1);
  });

  it("[269 / DEBT-12] a plain ECHO (already classified, same choices) still enqueues ONLY through after()", async () => {
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: CATEGORY_ID,
      asset_class: "crypto",
    });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });

    expect(res.status).toBe(200);
    expect(updateCalls, "an echo ran the metadata UPDATE").toEqual([]);
    expect(
      enqueueRpcMock,
      "the echo path awaited its enqueue: only the FILL arm may",
    ).not.toHaveBeenCalled();
    await flushAfter();
    expect(enqueuedRpcNames()).toContain("enqueue_compute_job");
  });
});

describe("[146.2-03 / G3c] the FILL gate is an OR — a category alone is enough to repair", () => {
  it("🔴 a request carrying ONLY a category_id still FILLS the never-classified row", async () => {
    // ⭐ THE GATE UNDER TEST: `requestedCategoryId !== null ||
    // requestedAssetClass !== null`. Every other fixture in this file sends
    // BOTH classification fields or NEITHER, so swapping that `||` for `&&`
    // was invisible — and under `&&` this request would be echoed with the
    // plain "nothing new was written" copy while the category it carries was
    // dropped for the second time, leaving the strategy invisible to discovery
    // with no post-creation editor that could add it.
    //
    // Only this direction is reachable: since 146.2-03 / G2 a blob carrying
    // `asset_class` with no `category_id` is a 400 at the boundary, so the
    // mirror fixture cannot exist.
    armNeverClassifiedRow();
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      category_id: CATEGORY_ID,
    });
    await flushAfter();

    expect(res.status).toBe(200);
    expect(
      updateCalls,
      "the echo dropped the category a second time — the strategy stays out " +
        "of discovery forever, and the user is told nothing happened",
    ).toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({
      category_id: CATEGORY_ID,
    });
    const body = await res.json();
    expect(
      String(body.human_message ?? ""),
      "the fill landed but the echo reported the plain 'nothing new was " +
        "written' sentence",
    ).toContain("so we applied them to it now");
  });
});

describe("[146.2-03 / G4] the classification refusals name a control the user can actually take", () => {
  /**
   * ⚠️ THE INSTRUCTION USED TO BE UNCARRYABLE. Both sentences said "Start a new
   * strategy to upload THIS FILE", and both refusals burn the wizard session id
   * against the content being submitted — while `WizardClient` re-mints only on
   * a MATERIAL CONTENT CHANGE. So a user who did exactly what the sentence said,
   * re-uploading the same file, replayed the spent id and took the identical
   * 409 forever.
   *
   * 146.2-08 / B1 adds a clickable escape labelled `START_NEW_STRATEGY_LABEL`
   * in `CsvSubmitStep.tsx` that mints a fresh id and keeps the uploaded series.
   * The label is duplicated in the route (it cannot import a "use client"
   * module), so these assertions are the thing that keeps the two in step: if
   * either side is renamed alone, the server's instruction points at a control
   * that does not exist and this reds.
   */
  const CONTROL_LABEL = "Start a new strategy";

  it("🔴 the CLASSIFICATION-CONFLICT 409 points at the escape control by its exact label", async () => {
    arm23505({
      id: EXISTING_ID,
      name: "Alpha",
      status: "pending_review",
      category_id: OTHER_CATEGORY_ID,
      asset_class: "crypto",
    });
    armCommitted2024();

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    const msg = String((await res.json()).human_message ?? "");

    expect(res.status).toBe(409);
    expect(
      msg,
      "the refusal does not name the escape control, so the user is left " +
        "with an instruction the wizard cannot carry out",
    ).toContain(CONTROL_LABEL);
    expect(
      msg,
      "the sentence still tells the user to start a new strategy TO UPLOAD " +
        "THIS FILE without naming the control that keeps the file — the " +
        "un-carryable instruction is back",
    ).not.toContain(`${CONTROL_LABEL} to upload`);
  });

  it("🔴 the CLOCK-SAFETY 409 (stored KPIs) points at the same control", async () => {
    armNeverClassifiedRow();
    armCommitted2024();
    analyticsProbe.row = { ...PROD_FAILED_WITH_KPIS };

    const res = await postWithMetadata(SERIES_2024, {
      asset_class: "crypto",
      category_id: CATEGORY_ID,
    });
    const msg = String((await res.json()).human_message ?? "");

    expect(res.status).toBe(409);
    expect(msg).toContain(CONTROL_LABEL);
    expect(msg).not.toContain(`${CONTROL_LABEL} to upload`);
  });
});
