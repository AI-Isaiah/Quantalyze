/**
 * GDPR export tests — Sprint 6 closeout Task 7.3.
 *
 * Two layers:
 *
 *   1. Pure unit tests against `collectUserExportBundle` with a mocked
 *      Supabase client. Asserts the function enumerates every table in
 *      the manifest and handles both direct + indirect shapes. These
 *      run in every CI pass.
 *   2. Live-DB integration test (skipped when SUPABASE_URL/service key
 *      are missing) that seeds a user with representative rows across
 *      the covered tables, invokes the real export route's assembler,
 *      and asserts each seeded table has rows in the bundle.
 *
 * The manifest itself is tested for shape invariants:
 *   - no duplicate table names
 *   - every `indirect` entry references a valid `parent_table`
 *   - the list is non-empty and alphabetical within groups (regression
 *     guard against accidental re-orderings).
 */

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// gdpr-export.ts imports "server-only" which throws under vitest+jsdom.
// Matches the audit.test.ts and rbac-matrix.test.ts mock pattern.
vi.mock("server-only", () => ({}));

import {
  USER_EXPORT_TABLES,
  collectUserExportBundle,
  encodeExportBundle,
  rowsForTable,
  projectedRowsForTable,
  totalOrderFor,
  EXPORT_PER_TABLE_ROW_CAP,
  EXPORT_SIZE_CAP_BYTES,
  EXPORT_PARENT_ID_IN_CHUNK,
  REDACTED_PLACEHOLDER,
  type ExportBundle,
  type UserExportTable,
} from "@/lib/gdpr-export";
import {
  createPostgrestPages,
  type PostgrestTableSeed,
} from "@/test/helpers/postgrest-pages";
import {
  HAS_LIVE_DB,
  createLiveAdminClient,
  createTestUser,
  createTestApiKey,
  cleanupLiveDbRow,
  advertiseLiveDbSkipReason,
} from "@/lib/test-helpers/live-db";

describe("USER_EXPORT_TABLES manifest invariants", () => {
  it("is non-empty and has >= 15 entries", () => {
    // Should cover the 14 migration-declared user-owned tables plus
    // several indirect (strategy-scoped, portfolio-scoped) entries.
    expect(USER_EXPORT_TABLES.length).toBeGreaterThanOrEqual(15);
  });

  it("has no duplicate table names", () => {
    const names = USER_EXPORT_TABLES.map((t) => t.table);
    const uniq = new Set(names);
    expect(uniq.size).toBe(names.length);
  });

  it("every 'indirect' entry references a valid parent_table that also appears in the manifest", () => {
    const directNames = new Set(
      USER_EXPORT_TABLES.filter((t) => t.kind === "direct").map(
        (t) => t.table,
      ),
    );
    for (const entry of USER_EXPORT_TABLES) {
      if (entry.kind === "indirect") {
        expect(directNames).toContain(entry.parent_table);
      }
    }
  });

  it("lists direct entries alphabetically (regression guard)", () => {
    const directs = USER_EXPORT_TABLES.filter((t) => t.kind === "direct").map(
      (t) => t.table,
    );
    const sorted = [...directs].sort();
    expect(directs).toEqual(sorted);
  });

  it("EXPORT_PER_TABLE_ROW_CAP and EXPORT_SIZE_CAP_BYTES are sane", () => {
    expect(EXPORT_PER_TABLE_ROW_CAP).toBeGreaterThanOrEqual(1000);
    expect(EXPORT_SIZE_CAP_BYTES).toBe(100 * 1024 * 1024);
  });

  it("NEW-C16-04: positions + position_snapshots are strategy-scoped indirect export entries (not dropped)", () => {
    // Both FK strategy_id NOT NULL -> strategies — the same indirect
    // shape as trades. Pre-fix they were EXCLUDED with a factually-wrong
    // "portfolio-scoped" rationale and a user's live positions +
    // historical snapshots (Art. 15 trading data) were entirely absent.
    for (const table of ["positions", "position_snapshots"] as const) {
      const entry = USER_EXPORT_TABLES.find((t) => t.table === table);
      expect(entry, `${table} missing from USER_EXPORT_TABLES`).toBeDefined();
      expect(entry!.kind).toBe("indirect");
      if (entry!.kind === "indirect") {
        expect(entry!.via_column).toBe("strategy_id");
        expect(entry!.parent_table).toBe("strategies");
        expect(entry!.parent_user_column).toBe("user_id");
      }
    }
  });

  it("NEW-C16-04: positions + position_snapshots are no longer in the coverage-hook EXCLUDED_TABLES", async () => {
    // The CI hook's EXCLUDED_TABLES must NOT still suppress these — a
    // stale exclusion would re-open the gap (the hook can't flag a
    // strategy_id-scoped table on its own; see NEW-C16-06).
    const { EXCLUDED_TABLES } = await import(
      "../../scripts/check-gdpr-export-coverage"
    );
    expect(EXCLUDED_TABLES).not.toHaveProperty("positions");
    expect(EXCLUDED_TABLES).not.toHaveProperty("position_snapshots");
  });
});

/**
 * The admin client under test is the cap-honouring PostgREST double
 * (`createPostgrestPages`, Phase 277). It applies PostgREST's 1000-row
 * `max_rows` to EVERY response, sorts by `.order()`, honours `.range()` and
 * applies the plain-column filters (`.eq`, `.in`), so a read that stops at its
 * first page gets 1000 rows here and its test goes RED. The hand-rolled
 * `.order().limit()` mocks this file used before could not do that, and a
 * mock without `.range()` would now make every read throw, which
 * `Promise.allSettled` turns into a quiet `fetch_error`: those tests would
 * have passed while testing nothing.
 *
 * Because the double filters, seeded rows must carry the column the read
 * filters on (`user_id` for direct tables, the via column for children).
 * `.or(...)` is recorded in `calls` and not applied (the double's documented
 * limit), so a projected spec with an `or_filter` returns the whole seed.
 *
 * `calls` holds one record per executed page: table, select string, filters,
 * order and range. `visited` is gone; `calls.map(c => c.table)` is its twin.
 */
type SeedRow = Record<string, unknown>;
type TableSeed = SeedRow[] | PostgrestTableSeed;
const POSTGREST_MAX_ROWS = 1000;

function makeMockClient(
  tables: Record<string, TableSeed> = {},
  opts: { maxRows?: number } = {},
) {
  const seeds: Record<string, PostgrestTableSeed> = {};
  for (const [name, seed] of Object.entries(tables)) {
    seeds[name] = Array.isArray(seed) ? { rows: seed } : seed;
  }
  // PostgREST's `max_rows` (1000 on the hosted project and the local stack):
  // the cap the production reads must page past.
  const pages = createPostgrestPages({
    tables: seeds,
    maxRows: opts.maxRows ?? POSTGREST_MAX_ROWS,
  });
  return {
    calls: pages.calls,
    from: (table: string) => pages.client.from(table),
  };
}

/** Zero-padded parent id: ascending string order equals numeric order. */
function parentId(prefix: string, i: number): string {
  return `${prefix}-${String(i).padStart(4, "0")}`;
}

/** `n` parent rows (strategies / portfolios) owned by `subject`. */
function seedParents(prefix: string, n: number, subject: string): SeedRow[] {
  return Array.from({ length: n }, (_, i) => ({
    id: parentId(prefix, i),
    user_id: subject,
  }));
}

/**
 * Wrap a double so awaiting ANY read first runs `gate(table)`: a delay to model
 * latency, or a throw to model a rejected (not error-valued) fetch. The chain
 * methods keep returning the wrapped builder.
 */
function gated(
  client: { from: (table: string) => object },
  gate: (table: string) => Promise<void>,
) {
  return {
    from: (table: string) => {
      const builder = client.from(table) as PromiseLike<unknown> &
        Record<string | symbol, unknown>;
      const proxy: object = new Proxy(builder, {
        get(target, prop) {
          if (prop === "then") {
            return (
              onFulfilled?: (v: unknown) => unknown,
              onRejected?: (e: unknown) => unknown,
            ) =>
              gate(table)
                .then(() => target as PromiseLike<unknown>)
                .then(onFulfilled, onRejected);
          }
          const value = Reflect.get(target, prop, target);
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            const result = (value as (...a: unknown[]) => unknown).apply(
              target,
              args,
            );
            return result === target ? proxy : result;
          };
        },
      });
      return proxy;
    },
  };
}

describe("collectUserExportBundle — mocked client", () => {
  it("visits every table in the manifest, wiring direct and indirect paths correctly", async () => {
    const TEST_USER_ID = "11111111-1111-1111-1111-111111111111";
    const rowsByTable: Record<string, SeedRow[]> = {
      profiles: [{ id: TEST_USER_ID, display_name: "Alice" }],
      api_keys: [{ id: "k1", user_id: TEST_USER_ID }],
      strategies: [{ id: "s1", user_id: TEST_USER_ID }, { id: "s2", user_id: TEST_USER_ID }],
      trades: [{ id: "t1", strategy_id: "s1" }],
      portfolios: [{ id: "p1", user_id: TEST_USER_ID }],
      portfolio_strategies: [{ portfolio_id: "p1", strategy_id: "s1" }],
    };
    const mock = makeMockClient(rowsByTable);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, TEST_USER_ID);

    // Every manifest table should appear in the bundle.
    const bundleTables = bundle.tables.map((t) => t.table);
    for (const spec of USER_EXPORT_TABLES) {
      expect(bundleTables).toContain(spec.table);
    }

    // Schema shape
    expect(bundle.schema_version).toBe(1);
    expect(bundle.user_id).toBe(TEST_USER_ID);
    expect(bundle.truncated_at_size_cap).toBe(false);
    expect(typeof bundle.generated_at).toBe("string");

    // Direct tables with seeded rows should round-trip
    const apiKeysRow = bundle.tables.find((t) => t.table === "api_keys");
    expect(apiKeysRow?.rows.length).toBe(1);
    expect(apiKeysRow?.row_count).toBe(1);

    const strategiesRow = bundle.tables.find((t) => t.table === "strategies");
    expect(strategiesRow?.rows.length).toBe(2);

    // Indirect: trades should be fetched via strategies parent
    const tradesRow = bundle.tables.find((t) => t.table === "trades");
    expect(tradesRow?.rows.length).toBe(1);
  });

  it("enforces EXPORT_SIZE_CAP_BYTES and sets truncated_at_size_cap", async () => {
    // Craft a single table's payload that bloats past the cap.
    const bigRows = Array.from({ length: 10 }, (_, i) => ({
      id: `row${i}`,
      user_id: "11111111-1111-1111-1111-111111111111",
      blob: "x".repeat(15 * 1024 * 1024), // 15MB each → 150MB total
    }));
    const rowsByTable: Record<string, SeedRow[]> = {
      // Put the bloat under the FIRST manifest table (alphabetically
      // that's allocator_preferences).
      allocator_preferences: bigRows,
    };
    const mock = makeMockClient(rowsByTable);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "11111111-1111-1111-1111-111111111111");
    expect(bundle.truncated_at_size_cap).toBe(true);
    // Total serialized UTF-8 byte size should remain under the cap.
    // We assert against TextEncoder byteLength (not JSON.stringify(...).length)
    // so the test matches the cap enforcement in collectUserExportBundle,
    // which uses TextEncoder to handle non-ASCII content correctly.
    const serializedBytes = new TextEncoder().encode(JSON.stringify(bundle))
      .byteLength;
    expect(serializedBytes).toBeLessThanOrEqual(
      EXPORT_SIZE_CAP_BYTES + 1_000_000, // small grace for the envelope
    );
  });

  it("binary-search trimmer packs optimally — fills the cap without under-packing (I3)", async () => {
    // Regression guard for I3: the prior halving loop stopped at the
    // first pivot that fit, potentially leaving 30-50% of the cap
    // unused. With proper binary search, the fitting row_count should
    // pack the cap tightly.
    //
    // Construct ~10 rows each sized so that 6 rows fit under the cap
    // but 7 don't. A halving-only loop would find `pivot=5` (half of
    // 10) on first try, which fits → it stops, leaving row 6 on the
    // floor. Binary search finds 6. We verify the row_count reflects
    // the tight pack.
    const rowBytes = Math.floor((EXPORT_SIZE_CAP_BYTES / 6) * 0.95);
    const tightlyPackableRows = Array.from({ length: 10 }, (_, i) => ({
      id: `row${i}`,
      user_id: "11111111-1111-1111-1111-111111111111",
      blob: "x".repeat(rowBytes),
    }));
    const mock = makeMockClient({
      allocator_preferences: tightlyPackableRows,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "11111111-1111-1111-1111-111111111111");
    expect(bundle.truncated_at_size_cap).toBe(true);

    const trimmedTable = bundle.tables.find(
      (t) => t.table === "allocator_preferences",
    );
    expect(trimmedTable).toBeDefined();
    // With halving-only logic, row_count would have been 5 (or fewer).
    // Binary search should yield 6 — the exact tight-pack target.
    expect(trimmedTable!.row_count).toBeGreaterThanOrEqual(6);
    expect(trimmedTable!.truncated_at_cap).toBe(true);

    const serializedBytes = new TextEncoder().encode(JSON.stringify(bundle))
      .byteLength;
    expect(serializedBytes).toBeLessThanOrEqual(
      EXPORT_SIZE_CAP_BYTES + 1_000_000,
    );

    // M-0011: the `>= 6` assertion above is coupled to the magic 0.95 sizing
    // fudge — if the envelope JSON overhead grows (a new schema_version field,
    // a per-row metadata block), the chosen rowBytes could silently flip the
    // outcome between 5 and 6 rows and the test would flake or quietly weaken.
    // Encode the WHY of binary search instead: the kept prefix must be
    // MAXIMAL — fitting one MORE full row would breach the cap. We derive the
    // per-row serialized cost from the bundle's OWN trimmed rows (not the
    // guessed constant), so this holds regardless of envelope-shape drift.
    const keptRows = trimmedTable!.rows as Array<{ id: string; blob: string }>;
    expect(keptRows.length).toBe(trimmedTable!.row_count);
    // Marginal cost of one more row of the same shape: ", " separator +
    // the JSON-serialized row object. Use the largest kept row as an upper
    // bound so we never UNDER-estimate the marginal cost (which would make
    // the maximality assertion spuriously strict).
    const maxRowCost = Math.max(
      ...keptRows.map(
        (r) => new TextEncoder().encode(JSON.stringify(r) + ",").byteLength,
      ),
    );
    // Adding one more row would push the serialized bundle past the cap
    // (allowing the same 1MB envelope grace the cap-enforcement uses). A
    // halving-only loop that stopped early would leave headroom > maxRowCost
    // and fail this — which is exactly the I3 regression under guard.
    expect(serializedBytes + maxRowCost).toBeGreaterThan(EXPORT_SIZE_CAP_BYTES);
    // Timeout raised off the 5s default. EXPORT_SIZE_CAP_BYTES is 100 MB, so
    // this case builds ~158 MB of row strings and re-serializes them on every
    // binary-search pivot — measured 1.77s ISOLATED, but >5s under the loaded
    // full suite, where it went red purely from GC/memory-bandwidth
    // contention (2026-08-29, at 848 test files). The cost is inherent to what
    // the case verifies: a tight pack against the real cap. This widens the
    // clock ONLY — every assertion above still bites, verified by neutering
    // the binary search and observing RED.
  }, 30_000);

  it("returns zero rows for a user with no data (happy empty path)", async () => {
    const mock = makeMockClient({});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "22222222-2222-2222-2222-222222222222");
    expect(bundle.total_row_count).toBe(0);
    expect(bundle.truncated_at_size_cap).toBe(false);
    // Every manifest table is present with row_count=0
    for (const spec of USER_EXPORT_TABLES) {
      const entry = bundle.tables.find((t) => t.table === spec.table);
      expect(entry).toBeDefined();
      expect(entry!.row_count).toBe(0);
    }
  });
});

describe("collectUserExportBundle — C-0021 ownership assertion (audit-2026-05-07 security c9)", () => {
  /**
   * Defense-in-depth: this helper runs as service_role and bypasses
   * RLS. A future refactor (admin export wrapper, fan-out worker, CSV
   * aggregator) that wires the helper to an attacker-influenced
   * `userId` would silently exfil any user's full PII bundle. The
   * assertion at function entry hard-refuses non-UUID inputs so the
   * misuse surfaces at the call site rather than as a successful
   * cross-tenant bundle.
   */
  it("throws on empty-string userId (no .eq() filter would scan every row)", async () => {
    const mock = makeMockClient({});
    await expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      collectUserExportBundle(mock as any, ""),
    ).rejects.toThrow(/UUID auth\.users\.id/i);
  });

  it("throws on non-UUID userId (e.g., a request-body string or SQL fragment)", async () => {
    const mock = makeMockClient({});
    await expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      collectUserExportBundle(mock as any, "not-a-uuid"),
    ).rejects.toThrow(/C-0021/);
  });

  it("accepts a valid UUID and proceeds to fetch (regression guard against over-strict regex)", async () => {
    const mock = makeMockClient({});
    const bundle = await collectUserExportBundle(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mock as any,
      "12345678-1234-1234-1234-123456789abc",
    );
    expect(bundle.schema_version).toBe(1);
    expect(bundle.user_id).toBe("12345678-1234-1234-1234-123456789abc");
  });
});

describe("collectUserExportBundle — parallel fetch (P449 regression)", () => {
  /**
   * Pin the bounded-concurrency model. The legacy implementation
   * iterated USER_EXPORT_TABLES with a sequential `await`, so 31
   * fetches at ~100ms each cost ~3.1s of wall time. The new path
   * runs them in batches of EXPORT_FETCH_CONCURRENCY=10 — so total
   * wall time should be ~3 batches × per-batch latency ~= 300ms.
   *
   * Strategy: inject a 50ms artificial delay into every fetch. If
   * the implementation is sequential, 28+ fetches × 50ms > 1400ms.
   * If parallel (cap 10), 3 batches × 50ms ~= 150ms (allow generous
   * scheduler slop; assert < 800ms).
   */
  it("collapses sequential fetches into bounded-concurrency batches", async () => {
    const FETCH_LATENCY_MS = 50;
    // Every read awaits a fixed latency before the double answers.
    const mock = gated(
      makeMockClient({}),
      () => new Promise<void>((resolve) => setTimeout(resolve, FETCH_LATENCY_MS)),
    );

    const t0 = Date.now();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await collectUserExportBundle(mock as any, "33333333-3333-3333-3333-333333333333");
    const elapsedMs = Date.now() - t0;

    // Sequential floor: 28+ tables * 50ms = 1400+ ms.
    // Parallel ceiling (concurrency=10, manifest ~28 entries):
    //   ceil(28/10)=3 batches * 50ms = 150ms + JS overhead.
    // Assert well under the sequential floor.
    expect(elapsedMs).toBeLessThan(800);
  });

  it("uses Promise.allSettled — one rejected fetch does not abort the bundle", async () => {
    // Make one specific table REJECT (a thrown error, not an error value);
    // everything else succeeds.
    const mock = gated(makeMockClient({}), async (table) => {
      if (table === "api_keys") {
        throw new Error("simulated network failure for api_keys");
      }
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "44444444-4444-4444-4444-444444444444");

    // Issue 5 (audit-2026-05-07 follow-up): the bundle survives, but the
    // failed table is now MARKED with a fetch_error string and the
    // bundle's `partial` flag is set — so the route can refuse to mint
    // a signed URL instead of silently substituting `[]`.
    const apiKeysEntry = bundle.tables.find((t) => t.table === "api_keys");
    expect(apiKeysEntry).toBeDefined();
    expect(apiKeysEntry!.row_count).toBe(0);
    expect(apiKeysEntry!.fetch_error).toBeTruthy();
    expect(apiKeysEntry!.fetch_error).toMatch(/api_keys/);
    expect(bundle.partial).toBe(true);
    expect(bundle.failed_tables).toContain("api_keys");
    // Other tables should still be present in the bundle.
    expect(bundle.tables.length).toBeGreaterThan(10);
  });

  it("Issue 5: a PG error (not a rejection) also sets fetch_error + partial", async () => {
    // Simulate a per-table read answering error: { code, message } instead of
    // throwing. This is the path that pre-fix silently substituted [] inside
    // fetchRowsForSpec.
    const mock = makeMockClient({
      profiles: {
        rows: [],
        error: () => ({ code: "57014", message: "statement timeout" }),
      },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "55555555-5555-5555-5555-555555555555");

    const profilesEntry = bundle.tables.find((t) => t.table === "profiles");
    expect(profilesEntry).toBeDefined();
    expect(profilesEntry!.fetch_error).toBeTruthy();
    expect(profilesEntry!.fetch_error).toMatch(/statement timeout/);
    expect(bundle.partial).toBe(true);
    expect(bundle.failed_tables).toContain("profiles");
  });

  it("Issue 5: a fully successful bundle has partial=false and failed_tables=[]", async () => {
    const mock = makeMockClient({});

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "66666666-6666-6666-6666-666666666666");

    expect(bundle.partial).toBe(false);
    expect(bundle.failed_tables).toEqual([]);
    for (const t of bundle.tables) {
      expect(t.fetch_error).toBeNull();
    }
  });
});

describe("collectUserExportBundle — cumulative-size budget (P450 regression)", () => {
  /**
   * Pin the O(n) cumulative-byte-budget behavior. The legacy
   * implementation re-serialized the full bundle inside a binary
   * search at every truncation step — O(log n) full stringifications.
   * The new path stringifies each row at most once.
   *
   * Strategy: instrument JSON.stringify. With ~10 large rows that
   * trigger truncation, the legacy binary search re-serialized the
   * whole bundle ~log2(10) ~= 4 times (each time over a 100MB
   * payload). The new code calls JSON.stringify ONCE per row (10
   * times) plus a small constant. Assert the call count stays under
   * a tight ceiling.
   */
  it("does not re-serialize the full bundle on truncation (O(n) not O(log n))", async () => {
    const ROW_SIZE = 12 * 1024 * 1024; // 12MB per row, 10 rows = 120MB > cap
    const rows = Array.from({ length: 10 }, (_, i) => ({
      id: `r${i}`,
      user_id: "77777777-7777-7777-7777-777777777777",
      blob: "x".repeat(ROW_SIZE),
    }));
    const mock = makeMockClient({ allocator_preferences: rows });

    // Count JSON.stringify calls on objects "shaped like a full
    // bundle WITH DATA" (i.e. having a NON-EMPTY `tables` array). The
    // legacy code's binary-search re-serialized objects of this shape
    // multiple times; the new code only stringifies leaf rows.
    //
    // H-0454 fix (envelope reservation): the cumulative-size budget
    // stringifies an EMPTY bundle skeleton (`tables: []`) ONCE to
    // seed `bytesUsed`. That's an O(1) call, not a re-serialization
    // — the count below excludes empty-tables shapes specifically so
    // the envelope reservation does not trip the legacy-regression
    // guard.
    const originalStringify = JSON.stringify;
    let bundleShapeWithDataStringifyCalls = 0;
    const spied = (value: unknown, ...rest: Parameters<typeof JSON.stringify>) => {
      if (
        value !== null &&
        typeof value === "object" &&
        "tables" in (value as Record<string, unknown>) &&
        Array.isArray((value as { tables: unknown[] }).tables) &&
        (value as { tables: unknown[] }).tables.length > 0
      ) {
        bundleShapeWithDataStringifyCalls += 1;
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return originalStringify(value as any, ...(rest as any));
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (JSON as any).stringify = spied;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const bundle = await collectUserExportBundle(mock as any, "77777777-7777-7777-7777-777777777777");
      expect(bundle.truncated_at_size_cap).toBe(true);
    } finally {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (JSON as any).stringify = originalStringify;
    }

    // The new path never stringifies a populated bundle shape during
    // collection. The legacy binary-search loop did this multiple
    // times. Strict zero is the contract.
    expect(bundleShapeWithDataStringifyCalls).toBe(0);
  });
});

describe("collectUserExportBundle — M-0520 indirect parent error fails loud (not silent [])", () => {
  it("an indirect parent select error sets fetch_error + bundle.partial=true (not silent [])", async () => {
    // Strategies parent select returns an error. The indirect children
    // (trades, strategy_analytics, funding_fees, reconciliation_reports)
    // MUST all report fetch_error+partial — pre-M-0520, they silently
    // reported row_count=0, truncated_at_cap=false (= GDPR compliance
    // claim "complete export" while the data was actually missing).
    const mock = makeMockClient({
      strategies: {
        rows: [],
        error: () => ({ code: "57014", message: "parent timeout" }),
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "88888888-8888-8888-8888-888888888888");
    expect(bundle.partial).toBe(true);

    // Every indirect child of strategies should carry a fetch_error.
    const strategyChildren = [
      "trades",
      "strategy_analytics",
      "funding_fees",
      "reconciliation_reports",
    ];
    for (const childName of strategyChildren) {
      const entry = bundle.tables.find((t) => t.table === childName);
      expect(entry).toBeDefined();
      expect(entry!.fetch_error).toBeTruthy();
      expect(entry!.fetch_error).toMatch(/parent select failed for strategies/);
    }
    // The error tables should all appear in failed_tables.
    for (const childName of strategyChildren) {
      expect(bundle.failed_tables).toContain(childName);
    }
  });
});

describe("collectUserExportBundle — H-0453 parent_id_truncated regression", () => {
  it("sets parent_id_truncated when the parent-id probe hits EXPORT_PARENT_ID_CAP", async () => {
    // Build a mock that returns exactly EXPORT_PARENT_ID_CAP parent rows
    // when queried by `.select("id")`. The function should set the flag
    // on every child table that uses that parent.
    //
    // Indirect manifest entries (strategies parents: strategy_analytics,
    // trades, funding_fees, reconciliation_reports, positions,
    // position_snapshots; portfolios parents: portfolio_strategies,
    // portfolio_analytics, portfolio_alerts, allocation_events,
    // weight_snapshots) — each child should reflect the truncation flag
    // for its parent.
    //
    // Phase 277: the probe is PAGED (PostgREST answers at most 1000 rows per
    // response), so 2000 parents are two full pages plus an empty one. The
    // single-read form returned 1000 ids and could not reach this cap.
    const SUBJECT = "99999999-9999-9999-9999-999999999999";
    const mock = makeMockClient({
      strategies: seedParents("parent", 2000, SUBJECT),
      portfolios: seedParents("pf", 2000, SUBJECT),
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "99999999-9999-9999-9999-999999999999");

    // The indirect children (trades, portfolio_strategies, etc.) should
    // all have parent_id_truncated=true.
    const indirectChildren = bundle.tables.filter((t) =>
      [
        "strategy_analytics",
        "trades",
        "funding_fees",
        "reconciliation_reports",
        "positions",
        "position_snapshots",
        // NEW-C16-09: csv_daily_returns is strategy-scoped indirect.
        "csv_daily_returns",
        "portfolio_strategies",
        "portfolio_analytics",
        "portfolio_alerts",
        "allocation_events",
        "weight_snapshots",
      ].includes(t.table),
    );
    expect(indirectChildren.length).toBeGreaterThan(0);
    for (const entry of indirectChildren) {
      expect(entry.parent_id_truncated).toBe(true);
    }
    // Direct entries should never carry the flag.
    const directEntries = bundle.tables.filter(
      (t) => !indirectChildren.find((c) => c.table === t.table),
    );
    for (const entry of directEntries) {
      expect(entry.parent_id_truncated).toBe(false);
    }
    // Bundle-level summary lists each truncated child.
    expect(bundle.parent_id_truncated_tables.length).toBe(
      indirectChildren.length,
    );
  });

  it("leaves parent_id_truncated=false when parent probe returns < cap", async () => {
    const mock = makeMockClient({
      strategies: [
        { id: "s1", user_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" },
        { id: "s2", user_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" },
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    for (const t of bundle.tables) {
      expect(t.parent_id_truncated).toBe(false);
    }
    expect(bundle.parent_id_truncated_tables).toEqual([]);
  });
});

describe("collectUserExportBundle — H-0454 envelope reservation regression", () => {
  it("final upload byte length stays at or below EXPORT_SIZE_CAP_BYTES (envelope-aware)", async () => {
    // A truncating mix: many tables of medium-size payloads. The legacy
    // budget only counted per-row bytes — adding envelope + per-table
    // wrappers + commas pushed actual stringified bytes ~0.5–2MB over
    // the cap. The fixed budget seeds with the envelope, so total
    // serialized bytes are STRICTLY ≤ EXPORT_SIZE_CAP_BYTES.
    const ROW_SIZE = 10 * 1024 * 1024; // 10MB rows
    const rows = Array.from({ length: 12 }, (_, i) => ({
      id: `row-${i}`,
      user_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      blob: "x".repeat(ROW_SIZE),
    }));
    const mock = makeMockClient({
      allocator_preferences: rows,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    expect(bundle.truncated_at_size_cap).toBe(true);
    const actualBytes = new TextEncoder().encode(JSON.stringify(bundle))
      .byteLength;
    // Strict: the upload size MUST NOT exceed the cap. H-0454 fix.
    expect(actualBytes).toBeLessThanOrEqual(EXPORT_SIZE_CAP_BYTES);
  });
});

describe("collectUserExportBundle — H-0456 ORDER BY determinism regression", () => {
  it("every select chain runs through `.order(col)` so row order is deterministic", async () => {
    // Every direct, projected, and indirect (parent + child) hop MUST include
    // an explicit ORDER BY — without it Postgres row order is
    // implementation-defined and the size-cap truncation tail is
    // non-deterministic between requests for the same user. Phase 277: the
    // double records the order of EVERY page, so the assertion covers each
    // page of each read, not just the last.
    const SUBJECT = "cccccccc-cccc-cccc-cccc-cccccccccccc";
    const mock = makeMockClient({
      // One parent per parent table so the indirect CHILD selects fire too.
      strategies: [{ id: "s-0001", user_id: SUBJECT }],
      portfolios: [{ id: "p-0001", user_id: SUBJECT }],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await collectUserExportBundle(mock as any, SUBJECT);

    expect(mock.calls.length).toBeGreaterThan(0);
    for (const call of mock.calls) {
      expect(
        call.order.length,
        `${call.table} read ran with no ORDER BY`,
      ).toBeGreaterThan(0);
      // Paged, never a bare limit: a limit is what PostgREST truncates.
      expect(call.range, `${call.table} read has no range`).not.toBeNull();
      expect(call.limit, `${call.table} read still uses a limit`).toBeNull();
    }

    // Every direct and projected source table was read, and every parent.
    const tablesRead = new Set(mock.calls.map((c) => c.table));
    for (const spec of USER_EXPORT_TABLES) {
      if (spec.kind === "direct") expect(tablesRead.has(spec.table)).toBe(true);
      if (spec.kind === "projected") {
        expect(tablesRead.has(spec.source_table)).toBe(true);
      }
      if (spec.kind === "indirect") {
        expect(tablesRead.has(spec.parent_table)).toBe(true);
        // The parents are non-empty here, so the child select fired too.
        expect(tablesRead.has(spec.table)).toBe(true);
      }
    }
  });
});

describe("collectUserExportBundle — H-0456 / NEW-C16-01 / Phase 277 total order per table (pr-test HIGH conf-9)", () => {
  // HAND-TYPED from `supabase/schema/baseline.sql`, keyed by the table the
  // SELECT actually hits (the SOURCE table for a projected spec). Not computed
  // by `totalOrderFor`, so a change to the function cannot move its own oracle.
  // NEW-C16-01: id-less tables order by their NOT-NULL override column, NEVER
  // "id" (a `.order("id")` against them raises Postgres 42703 and 500s every
  // export). Phase 277: offset paging needs a TOTAL order, so a column that is
  // not unique within the read's filter carries the primary key as a tiebreak.
  const EXPECTED_ORDER_BY_QUERIED_TABLE: Record<string, string[]> = {
    allocator_equity_derived: ["kind"],
    allocator_holdings: ["id"],
    allocator_preferences: ["updated_at", "user_id"],
    api_key_nav_marks: ["id"],
    api_keys: ["id"],
    audit_log: ["created_at", "id"],
    audit_log_cold: ["created_at", "id"],
    bridge_outcome_dismissals: ["id"],
    bridge_outcomes: ["id"],
    compute_job_attempt_failures: ["id"],
    contact_requests: ["id"],
    csv_daily_returns: ["id"],
    data_deletion_requests: ["id"],
    funding_fees: ["id"],
    investor_attestations: ["attested_at", "user_id"],
    match_batches: ["id"],
    match_candidates: ["id"],
    match_decisions: ["id"],
    organization_members: ["joined_at", "organization_id"],
    portfolio_alerts: ["id"],
    portfolio_analytics: ["id"],
    portfolio_strategies: ["added_at", "portfolio_id", "strategy_id"],
    portfolios: ["id"],
    position_snapshots: ["id"],
    positions: ["id"],
    profiles: ["id"],
    reconciliation_reports: ["id"],
    scenario_shares: ["id"],
    scenarios: ["id"],
    strategies: ["id"],
    strategy_analytics: ["id"],
    strategy_shares: ["id"],
    trades: ["id"],
    user_app_roles: ["granted_at", "role"],
    user_favorites: ["created_at", "strategy_id"],
    user_notes: ["id"],
    weight_snapshots: ["id"],
    allocation_events: ["id"],
  };

  it("every page of every read orders by the expected total order for its table", async () => {
    const SUBJECT = "dddddddd-dddd-dddd-dddd-dddddddddddd";
    // Indirect parent probes (strategies, portfolios) MUST return at least one
    // id so the indirect CHILD select (e.g. portfolio_strategies) actually
    // fires — otherwise the child order column would never be exercised.
    const mock = makeMockClient({
      strategies: [{ id: "s-0001", user_id: SUBJECT }],
      portfolios: [{ id: "p-0001", user_id: SUBJECT }],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await collectUserExportBundle(mock as any, SUBJECT);

    const seen = new Set<string>();
    for (const call of mock.calls) {
      const expected = EXPECTED_ORDER_BY_QUERIED_TABLE[call.table];
      expect(expected, `no hand-typed order for ${call.table}`).toBeDefined();
      expect(
        call.order,
        `${call.table} ordered by ${JSON.stringify(call.order)}`,
      ).toEqual(expected.map((col) => [col, true]));
      seen.add(call.table);
    }
    // The oracle is not vacuous: it was exercised for every queried table.
    expect([...seen].sort()).toEqual(
      Object.keys(EXPECTED_ORDER_BY_QUERIED_TABLE).sort(),
    );
  });
});

describe("totalOrderFor — a TOTAL order for every manifest entry (Phase 277)", () => {
  // Hand-typed by BUNDLE name (`spec.table`): the order list each spec's reads
  // use, written from the baseline constraints, not computed.
  const EXPECTED_BY_SPEC: Record<string, string[]> = {
    allocator_equity_derived: ["kind"],
    allocator_holdings: ["id"],
    allocator_preferences: ["updated_at", "user_id"],
    api_key_nav_marks: ["id"],
    api_keys: ["id"],
    audit_log_cold_for_user: ["created_at", "id"],
    audit_log_for_user: ["created_at", "id"],
    bridge_outcome_dismissals: ["id"],
    bridge_outcomes: ["id"],
    compute_job_attempt_failures: ["id"],
    contact_requests: ["id"],
    csv_daily_returns: ["id"],
    csv_daily_returns_per_key: ["id"],
    data_deletion_requests: ["id"],
    funding_fees: ["id"],
    investor_attestations: ["attested_at", "user_id"],
    match_batches: ["id"],
    match_candidates: ["id"],
    match_decisions: ["id"],
    organization_members: ["joined_at", "organization_id"],
    portfolio_alerts: ["id"],
    portfolio_analytics: ["id"],
    portfolio_strategies: ["added_at", "portfolio_id", "strategy_id"],
    portfolios: ["id"],
    position_snapshots: ["id"],
    positions: ["id"],
    profiles: ["id"],
    reconciliation_reports: ["id"],
    scenario_shares: ["id"],
    scenarios: ["id"],
    strategies: ["id"],
    strategy_analytics: ["id"],
    strategy_shares: ["id"],
    trades: ["id"],
    user_app_roles: ["granted_at", "role"],
    user_favorites: ["created_at", "strategy_id"],
    user_notes: ["id"],
    weight_snapshots: ["id"],
    allocation_events: ["id"],
  };

  it("has a hand-typed expectation for EVERY manifest entry and returns it", () => {
    // A new manifest entry without an expectation fails here, so a new table
    // cannot ship with an unreviewed (possibly non-total) order.
    expect(Object.keys(EXPECTED_BY_SPEC).sort()).toEqual(
      USER_EXPORT_TABLES.map((s) => s.table).sort(),
    );
    for (const spec of USER_EXPORT_TABLES) {
      expect(totalOrderFor(spec), spec.table).toEqual(
        EXPECTED_BY_SPEC[spec.table],
      );
    }
  });

  it("the order columns plus the filter's pinned columns cover the table's primary key (so no two rows of a read tie)", () => {
    // Independent oracle: parse the PRIMARY KEY of every queried table out of
    // `supabase/schema/baseline.sql`. Offset paging is exact only when the
    // ORDER BY is total, i.e. no two rows of the read share every ORDER BY
    // value. That holds when the order columns, together with any column the
    // read pins to a single value (`.eq(user_column, subject)`), include the
    // whole primary key. An `.or()` filter and an `.in()` filter pin nothing.
    const baseline = readFileSync(
      join(process.cwd(), "supabase", "schema", "baseline.sql"),
      "utf8",
    );
    const pkByTable = new Map<string, string[]>();
    const pkRe =
      /ALTER TABLE ONLY "public"\."(\w+)"\s+ADD CONSTRAINT "[^"]+" PRIMARY KEY \(([^)]*)\)/g;
    for (const m of baseline.matchAll(pkRe)) {
      pkByTable.set(
        m[1],
        m[2].split(",").map((c) => c.trim().replace(/"/g, "")),
      );
    }
    // Anchor: the parser really found the baseline's primary keys.
    expect(pkByTable.get("allocator_equity_derived")).toEqual([
      "allocator_id",
      "kind",
    ]);
    expect(pkByTable.get("portfolio_strategies")).toEqual([
      "portfolio_id",
      "strategy_id",
    ]);
    expect(pkByTable.size).toBeGreaterThan(40);

    for (const spec of USER_EXPORT_TABLES) {
      const queried = spec.kind === "projected" ? spec.source_table : spec.table;
      const pk = pkByTable.get(queried);
      expect(pk, `no primary key parsed for ${queried}`).toBeDefined();
      const pinned =
        spec.kind === "direct"
          ? [spec.user_column]
          : spec.kind === "projected" && !spec.or_filter
            ? [spec.user_column]
            : [];
      const covered = new Set([...totalOrderFor(spec), ...pinned]);
      for (const col of pk!) {
        expect(
          covered.has(col),
          `${spec.table}: primary key column ${col} of ${queried} is neither ordered by nor pinned`,
        ).toBe(true);
      }
    }
  });
});

describe("collectUserExportBundle — NEW-C16-02 audit_log widened to entity/metadata-target rows (HIGH)", () => {
  it("fetches audit_log via `.or()` covering actor + entity + metadata-target, not a bare `.eq()`", async () => {
    // Pre-fix the audit_log_for_user source SELECT used
    // `.eq("user_id", subject)`, so admin-on-subject rows (user_id=ADMIN,
    // entity_id=subject) were never fetched and silently absent from the
    // export despite the projection being entitled to keep them. The fix
    // widens the SQL predicate to MATCH redactAuditLogForUser's retention
    // criteria. This test pins that audit_log is queried through `.or()`
    // (NOT `.eq()`) and that the filter string covers all three
    // directions.
    const SUBJECT = "55555555-5555-5555-5555-555555555555";
    const ADMIN = "99999999-9999-9999-9999-999999999999";
    // The admin-on-subject row: actor is the ADMIN, the subject is the
    // ENTITY. A bare `.eq("user_id", subject)` would NEVER return it.
    const adminOnSubjectRow = {
      id: "audit-1",
      user_id: ADMIN,
      action: "role.grant",
      entity_type: "user",
      entity_id: SUBJECT,
      metadata: { granted_by: ADMIN, role: "allocator" },
      created_at: "2026-05-01T00:00:00Z",
    };

    const mock = makeMockClient({ audit_log: [adminOnSubjectRow] });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    // What the double recorded for the audit_log source table: the `.or()`
    // filter string, and whether a bare `.eq()` was ever used.
    const auditCalls = mock.calls.filter((c) => c.table === "audit_log");
    expect(auditCalls.length).toBeGreaterThan(0);
    const auditUsedEq = auditCalls.some((c) =>
      c.filters.some(([op]) => op === "eq"),
    );
    const auditOrFilter =
      (auditCalls[0].filters.find(([op]) => op === "or")?.[2] as
        | string
        | undefined) ?? null;
    // Phase 277: EVERY page of the read carries the same `.or()` predicate and
    // the total order (created_at, then the id tiebreak).
    for (const c of auditCalls) {
      expect(c.filters.filter(([op]) => op === "or")).toEqual([
        ["or", "", auditOrFilter],
      ]);
      expect(c.order).toEqual([
        ["created_at", true],
        ["id", true],
      ]);
    }

    // The audit_log source MUST be queried via `.or()`, never the
    // actor-only `.eq()`.
    expect(auditUsedEq).toBe(false);
    expect(auditOrFilter).not.toBeNull();
    // The `.or()` filter covers all three retention directions.
    expect(auditOrFilter).toContain(`user_id.eq.${SUBJECT}`);
    expect(auditOrFilter).toContain(
      `and(entity_id.eq.${SUBJECT},entity_type.eq.user)`,
    );
    expect(auditOrFilter).toContain(
      `metadata->>target_user_id.eq.${SUBJECT}`,
    );

    // The admin-on-subject row reaches the projection and is exported.
    const auditTable = bundle.tables.find(
      (t) => t.table === "audit_log_for_user",
    );
    expect(auditTable).toBeDefined();
    expect(auditTable!.row_count).toBe(1);
    const row = auditTable!.rows[0] as Record<string, unknown>;
    expect(row.id).toBe("audit-1");
    expect(row.entity_id).toBe(SUBJECT);
    // Entity-only retention scrubs the cross-party actor user_id and the
    // admin UUID in metadata (existing redaction contract, NEW-C16-02
    // does not weaken it).
    expect(row.user_id).toBe(REDACTED_PLACEHOLDER);
    expect((row.metadata as Record<string, unknown>).granted_by).toBe(
      REDACTED_PLACEHOLDER,
    );
  });
});

describe("collectUserExportBundle — NEW-C16-03 audit_log_cold archive is exported (HIGH)", () => {
  it("manifest projects audit_log_cold via the same redactor + entity/metadata widening", () => {
    const cold = USER_EXPORT_TABLES.find(
      (t) => t.kind === "projected" && t.source_table === "audit_log_cold",
    );
    expect(cold, "audit_log_cold not in USER_EXPORT_TABLES").toBeDefined();
    if (cold && cold.kind === "projected") {
      // Distinct bundle name so it does not collide with the hot
      // projection.
      expect(cold.table).toBe("audit_log_cold_for_user");
      expect(cold.user_column).toBe("user_id");
      // Same redactor as hot — cross-party PII scrub is identical.
      expect(cold.project).toBe(
        (
          USER_EXPORT_TABLES.find(
            (t) => t.kind === "projected" && t.source_table === "audit_log",
          ) as { project: unknown }
        ).project,
      );
      // Same entity/metadata-target widening (NEW-C16-02) so old
      // admin-on-subject rows in the archive are not silently dropped.
      expect(typeof cold.or_filter).toBe("function");
      const filter = cold.or_filter!("abc");
      expect(filter).toContain("user_id.eq.abc");
      expect(filter).toContain("and(entity_id.eq.abc,entity_type.eq.user)");
      expect(filter).toContain("metadata->>target_user_id.eq.abc");
    }
  });

  it("an archived (cold) row reaches the bundle as audit_log_cold_for_user", async () => {
    // Pre-fix the export read ONLY the hot table, so an account >2yr old
    // received a bundle missing its oldest (most forensically-relevant)
    // entries with no `partial` signal. This drives a mock whose
    // audit_log_cold source returns one archived row and asserts it lands.
    const SUBJECT = "77777777-7777-7777-7777-777777777777";
    const coldRow = {
      id: "cold-1",
      user_id: SUBJECT,
      action: "role.grant",
      entity_type: "strategy",
      entity_id: "strat-9",
      metadata: { role: "manager" },
      created_at: "2023-01-01T00:00:00Z",
    };
    const mock = makeMockClient({ audit_log_cold: [coldRow] });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);
    const coldTable = bundle.tables.find(
      (t) => t.table === "audit_log_cold_for_user",
    );
    expect(coldTable, "audit_log_cold_for_user absent from bundle").toBeDefined();
    expect(coldTable!.row_count).toBe(1);
    const out = coldTable!.rows[0] as Record<string, unknown>;
    expect(out.id).toBe("cold-1");
    // Subject is the actor here, so user_id is preserved (own data).
    expect(out.user_id).toBe(SUBJECT);
    expect(bundle.partial).toBe(false);
  });
});

describe("USER_EXPORT_TABLES — shape type check (compile-time regression)", () => {
  it("accepts DirectUserTable and IndirectUserTable shapes (M-0522: table names are typed)", () => {
    // M-0522: `table` is narrowed to `keyof Database['public']['Tables']`.
    // Real table names (strategies, trades) compile. A typo like
    // "stratgies" would now fail at tsc time. Use real names so the
    // unit test stays green and serves as compile-time documentation.
    const direct: UserExportTable = {
      kind: "direct",
      table: "user_notes",
      user_column: "user_id",
    };
    const indirect: UserExportTable = {
      kind: "indirect",
      table: "trades",
      via_column: "strategy_id",
      parent_table: "strategies",
      parent_user_column: "user_id",
    };
    expect(direct.kind).toBe("direct");
    expect(indirect.kind).toBe("indirect");
  });
});

/**
 * Audit 2026-05-07 red-team #4 (HIGH conf-8): direct unit tests of
 * `encodeExportBundle` byte output. Pre-fix the function had no
 * round-trip test — the route test mocked it out entirely with a
 * tautological `TextEncoder().encode(JSON.stringify(bundle))` stub.
 * Any of (a) wrong field order, (b) missing comma between rows,
 * (c) undefined-field corruption (red-team #8), or (d) divergence
 * between cached and fallback paths could ship malformed JSON to
 * storage with no test failure.
 *
 * These tests assert the hand-rolled streaming serializer is
 * load-bearing-correct.
 */
describe("encodeExportBundle — direct unit tests (red-team #4)", () => {
  function makeMinimalBundle(): ExportBundle {
    return {
      schema_version: 1,
      user_id: "user-encode-1",
      generated_at: "2026-04-16T00:00:00.000Z",
      total_row_count: 2,
      tables: [
        {
          table: "profiles",
          rows: [{ id: "user-encode-1", display_name: "Alice" }],
          row_count: 1,
          truncated_at_cap: false,
          parent_id_truncated: false,
          fetch_error: null,
        },
        {
          table: "api_keys",
          rows: [{ id: "k1", exchange: "binance", label: "main" }],
          row_count: 1,
          truncated_at_cap: false,
          parent_id_truncated: false,
          fetch_error: null,
        },
      ],
      truncated_at_size_cap: false,
      parent_id_truncated_tables: [],
      parent_id_null_dropped_tables: [],
      partial: false,
      failed_tables: [],
    };
  }

  it("produces JSON that JSON.parse round-trips structurally (fallback path)", () => {
    // Hand-constructed bundle does NOT populate the WeakMap row cache,
    // exercising the fallback `JSON.stringify(t.rows[r])` branch.
    const b = makeMinimalBundle();
    const bytes = encodeExportBundle(b);
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text);
    // Structural equivalence to JSON.stringify(b) — drops undefined
    // values (which encodeExportBundle now coerces to JSON null via
    // safeStringify, but the bundle as constructed has no undefined).
    expect(parsed).toEqual(JSON.parse(JSON.stringify(b)));
  });

  it("matches JSON.stringify(bundle) byte-for-byte on a representative bundle", () => {
    const b = makeMinimalBundle();
    const ours = new TextDecoder().decode(encodeExportBundle(b));
    const ref = JSON.stringify(b);
    expect(ours).toBe(ref);
  });

  it("emits no inter-row commas on a single-row table; emits one comma per gap on multi-row", () => {
    const b: ExportBundle = {
      ...makeMinimalBundle(),
      tables: [
        {
          table: "user_notes",
          rows: [{ id: "n1" }, { id: "n2" }, { id: "n3" }],
          row_count: 3,
          truncated_at_cap: false,
          parent_id_truncated: false,
          fetch_error: null,
        },
      ],
      total_row_count: 3,
    };
    const text = new TextDecoder().decode(encodeExportBundle(b));
    const parsed = JSON.parse(text);
    expect(parsed.tables[0].rows).toEqual([
      { id: "n1" },
      { id: "n2" },
      { id: "n3" },
    ]);
    // Count commas in the rows array (the body between `"rows":[` and
    // `]`). With three single-key rows we expect exactly 2 inter-row
    // commas plus the commas inside the {...} objects.
    const rowsBody = text.match(/"rows":\[([^\]]+)\]/);
    expect(rowsBody).toBeTruthy();
    const innerCommas = (rowsBody![1].match(/\},\{/g) ?? []).length;
    expect(innerCommas).toBe(2);
  });

  it("handles an empty rows array (no inter-row commas at all)", () => {
    const b: ExportBundle = {
      ...makeMinimalBundle(),
      tables: [
        {
          table: "user_notes",
          rows: [],
          row_count: 0,
          truncated_at_cap: false,
          parent_id_truncated: false,
          fetch_error: null,
        },
      ],
      total_row_count: 0,
    };
    const text = new TextDecoder().decode(encodeExportBundle(b));
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(b)));
    expect(text).toContain('"rows":[]');
  });

  it("red-team #8: undefined envelope/wrapper fields are coerced to JSON null (not the literal 'undefined')", () => {
    // Hand-construct a bundle with an undefined field via a manual
    // type override. JSON.stringify(undefined) returns the JS value
    // undefined; concatenated into a template literal it becomes
    // the unquoted 4 characters 'undefined' which JSON.parse rejects.
    // safeStringify coerces this to "null".
    const b = {
      ...makeMinimalBundle(),
      tables: [
        {
          table: "user_notes",
          rows: [{ id: "n1" }],
          row_count: 1,
          truncated_at_cap: false,
          parent_id_truncated: false,
          // fetch_error is normally string | null; an undefined here
          // would have shipped the literal 'undefined' pre-fix.
          fetch_error: undefined as unknown as string | null,
        },
      ],
    };
    const text = new TextDecoder().decode(
      encodeExportBundle(b as ExportBundle),
    );
    // Wire encoding parses cleanly — no 'undefined' literal slipped
    // through.
    expect(() => JSON.parse(text)).not.toThrow();
    const parsed = JSON.parse(text);
    expect(parsed.tables[0].fetch_error).toBeNull();
    expect(text).not.toMatch(/:undefined[,}]/);
  });

  it("red-team #8: a sparse-array row slot coerces to JSON null in the fallback path", () => {
    // The fallback (no WeakMap cache) path iterates t.rows[r] directly.
    // A sparse-array slot returns undefined; safeStringify on that
    // returns "null" — wire encoding parses cleanly.
    const sparse: unknown[] = [{ id: "r1" }];
    // Sparse hole at index 1.
    (sparse as unknown[]).length = 2;
    const b: ExportBundle = {
      ...makeMinimalBundle(),
      tables: [
        {
          table: "user_notes",
          rows: sparse,
          row_count: sparse.length,
          truncated_at_cap: false,
          parent_id_truncated: false,
          fetch_error: null,
        },
      ],
    };
    const text = new TextDecoder().decode(encodeExportBundle(b));
    expect(() => JSON.parse(text)).not.toThrow();
    const parsed = JSON.parse(text);
    expect(parsed.tables[0].rows[0]).toEqual({ id: "r1" });
    expect(parsed.tables[0].rows[1]).toBeNull();
  });

  it("WeakMap cached path and fallback path produce identical bytes for the same bundle", async () => {
    // Drive collectUserExportBundle so the WeakMap is populated for
    // one bundle; then construct a structurally identical bundle by
    // hand (no cache) and assert bytes match.
    const SUBJECT = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
    const mock = makeMockClient({
      user_notes: [
        { id: "row-a", user_id: SUBJECT, label: "x" },
        { id: "row-b", user_id: SUBJECT, label: "y" },
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cachedBundle = await collectUserExportBundle(mock as any, "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee");
    // Not a hollow comparison: the rows really went through the read.
    expect(cachedBundle.partial).toBe(false);
    expect(
      cachedBundle.tables.find((t) => t.table === "user_notes")!.row_count,
    ).toBe(2);
    const cachedBytes = encodeExportBundle(cachedBundle);
    const cachedText = new TextDecoder().decode(cachedBytes);
    // Sanity: cached path produces parseable JSON that round-trips.
    expect(JSON.parse(cachedText)).toEqual(
      JSON.parse(JSON.stringify(cachedBundle)),
    );

    // Hand-construct an equivalent bundle (no WeakMap entry — fallback
    // path will fire) and verify the bytes match.
    const handBundle: ExportBundle = JSON.parse(JSON.stringify(cachedBundle));
    const handBytes = encodeExportBundle(handBundle);
    const handText = new TextDecoder().decode(handBytes);
    expect(handText).toBe(cachedText);
  });

  it("red-team #5: a post-collect mutation of cached rows throws (strict-mode freeze)", async () => {
    // collectUserExportBundle freezes each cached row + the includedRows
    // array. A post-collect mutation must throw, surfacing the cache-
    // staleness invariant violation BEFORE encodeExportBundle ships
    // pre-mutation bytes.
    const SUBJECT = "ffffffff-ffff-ffff-ffff-ffffffffffff";
    const mock = makeMockClient({
      user_notes: [{ id: "row-mut", user_id: SUBJECT, field: "before" }],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "ffffffff-ffff-ffff-ffff-ffffffffffff");
    const notes = bundle.tables.find((t) => t.table === "user_notes");
    expect(notes).toBeDefined();
    expect(notes!.rows.length).toBe(1);
    const row = notes!.rows[0] as Record<string, unknown>;
    // Mutation MUST throw in strict mode (which all ES modules use).
    expect(() => {
      row.field = "mutated";
    }).toThrow();
    // Length-mutation on the rows array MUST also throw.
    expect(() => {
      (notes!.rows as unknown[]).push({ id: "row-injected" });
    }).toThrow();
  });
});

/**
 * Audit 2026-05-07 red-team #6 (HIGH conf-7): top-level
 * `row.user_id` on entity / metadata-target retained rows is the
 * ACTOR's id (typically an admin) — a cross-party identifier.
 * Pin redactAuditLogForUser scrubs it.
 */
describe("redactAuditLogForUser — top-level user_id scrubbed on entity/meta-target retention (red-team #6)", () => {
  it("blanks row.user_id when subject is retained ONLY because they're the entity (admin grant)", async () => {
    const { redactAuditLogForUser, REDACTED_PLACEHOLDER } = await import(
      "@/lib/gdpr-export"
    );
    const out = redactAuditLogForUser(
      [
        // Admin-actor grants role to subject. user_id is the admin.
        {
          id: "g1",
          user_id: "admin-uuid-A",
          action: "role.grant",
          entity_type: "user",
          entity_id: "subject-id",
          metadata: { role: "allocator" },
        },
      ],
      "subject-id",
    );
    expect(out).toHaveLength(1);
    expect(out[0].user_id).toBe(REDACTED_PLACEHOLDER);
    // The audit info the subject IS entitled to: action, the role.
    expect(out[0].action).toBe("role.grant");
    expect((out[0].metadata as Record<string, unknown>).role).toBe("allocator");
  });

  it("blanks row.user_id when subject is retained ONLY because metadata.target_user_id matches (admin sanitize)", async () => {
    const { redactAuditLogForUser, REDACTED_PLACEHOLDER } = await import(
      "@/lib/gdpr-export"
    );
    const out = redactAuditLogForUser(
      [
        {
          id: "s1",
          user_id: "admin-uuid-B",
          action: "account.sanitize",
          entity_type: "system",
          entity_id: null,
          metadata: { target_user_id: "subject-id", reason: "user_request" },
        },
      ],
      "subject-id",
    );
    expect(out).toHaveLength(1);
    expect(out[0].user_id).toBe(REDACTED_PLACEHOLDER);
  });

  it("KEEPS row.user_id when subject is the actor (they're entitled to know they acted)", async () => {
    const { redactAuditLogForUser } = await import("@/lib/gdpr-export");
    const out = redactAuditLogForUser(
      [
        {
          id: "a1",
          user_id: "subject-id",
          action: "api_key.create",
          metadata: { exchange: "binance" },
        },
      ],
      "subject-id",
    );
    expect(out).toHaveLength(1);
    expect(out[0].user_id).toBe("subject-id");
  });

  it("blanks row.user_id on admin.kill_switch when subject is entity but not actor", async () => {
    const { redactAuditLogForUser, REDACTED_PLACEHOLDER } = await import(
      "@/lib/gdpr-export"
    );
    const out = redactAuditLogForUser(
      [
        {
          id: "ks1",
          user_id: "admin-uuid-C",
          action: "admin.kill_switch",
          entity_type: "user",
          entity_id: "subject-id",
          metadata: { reason: "compliance_hold" },
        },
      ],
      "subject-id",
    );
    expect(out).toHaveLength(1);
    expect(out[0].user_id).toBe(REDACTED_PLACEHOLDER);
  });
});

/**
 * Audit 2026-05-07 red-team #3 (HIGH conf-8): null parent ids are
 * legitimate dropped rows, not a fatal type mismatch. The bundle
 * should still build with only the affected child rows missing.
 */
describe("collectUserExportBundle — indirect null parent IDs are tolerated (red-team #3)", () => {
  it("NEW-C16-08: a null parent id does NOT fetch_error, but DOES mark the child table parent_id_null_dropped (incomplete, not silently complete)", async () => {
    // Strategies parent returns one row with id=null among real rows.
    // Pre-fix (red-team #3) this triggered fail-loud and refused the export;
    // then the over-correction shipped the bundle as COMPLETE (partial:false,
    // no signal) even though child rows of the null-keyed parent are absent.
    // NEW-C16-08: keep the no-lockout property (no fetch_error / partial), but
    // surface parent_id_null_dropped_tables so the route refuses to ship it as
    // a complete Art. 15 export.
    const SUBJECT = "12121212-1212-1212-1212-121212121212";
    const mock = makeMockClient({
      strategies: [
        { id: "s-1", user_id: SUBJECT },
        // A legacy NULL-keyed parent. The ORDER BY puts NULL first in the
        // double (nulls sort first), which is where the production read sees it.
        { id: null, user_id: SUBJECT },
        { id: "s-2", user_id: SUBJECT },
      ],
      trades: [{ id: "t-1", strategy_id: "s-1" }],
    });
    // Silence the expected console.warn — the null drop is logged
    // but does NOT fail the bundle.
    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "12121212-1212-1212-1212-121212121212");
    consoleWarnSpy.mockRestore();

    // No hard failure (red-team #3 contract preserved): not partial, no
    // fetch_error, the trades row that DID resolve is present.
    expect(bundle.partial).toBe(false);
    expect(bundle.failed_tables).toEqual([]);
    const tradesEntry = bundle.tables.find((t) => t.table === "trades");
    expect(tradesEntry).toBeDefined();
    expect(tradesEntry!.fetch_error).toBeNull();
    expect(tradesEntry!.row_count).toBe(1);
    // NEW-C16-08: but the dropped null parent IS surfaced so the bundle is
    // honestly incomplete (the route refuses to mint a signed URL on this).
    // Fails without the fix: pre-fix parent_id_null_dropped_tables was always [].
    expect(bundle.parent_id_null_dropped_tables).toContain("trades");
  });

  it("a non-null, non-string parent id STILL triggers fetch_error (bigint/composite case)", async () => {
    // A bigint parent id arrives as a JS number; the seed is typed loosely.
    const SUBJECT = "13131313-1313-1313-1313-131313131313";
    const mock = makeMockClient({
      strategies: [{ id: 42, user_id: SUBJECT }],
    });
    const consoleErrSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "13131313-1313-1313-1313-131313131313");
    consoleErrSpy.mockRestore();
    const tradesEntry = bundle.tables.find((t) => t.table === "trades");
    expect(tradesEntry!.fetch_error).toBeTruthy();
    expect(tradesEntry!.fetch_error).toMatch(/type mismatch/);
    expect(bundle.partial).toBe(true);
  });
});

/**
 * Audit 2026-05-07 red-team #12 (MED conf-8 chain): when fetch_error
 * fires on an indirect child fetch, parent_id_truncated MUST be
 * cleared so forensic readers see ONE cause per failed table.
 */
describe("collectUserExportBundle — fetch_error suppresses parent_id_truncated (red-team #12)", () => {
  it("indirect child SELECT error clears parent_id_truncated on the failed payload", async () => {
    // Parent probe returns >= cap rows (truncated=true). The child
    // fetch then errors.
    const SUBJECT = "14141414-1414-1414-1414-141414141414";
    const mock = makeMockClient({
      strategies: seedParents("p", 2000, SUBJECT),
      // `errorOnCall` fails the FIRST `trades` execution: the child fetch.
      trades: {
        rows: [],
        errorOnCall: {
          call: 1,
          error: { code: "57014", message: "child timeout" },
        },
      },
    });
    const consoleErrSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "14141414-1414-1414-1414-141414141414");
    consoleErrSpy.mockRestore();
    const tradesEntry = bundle.tables.find((t) => t.table === "trades");
    expect(tradesEntry).toBeDefined();
    expect(tradesEntry!.fetch_error).toBeTruthy();
    // The double-signal is the bug: pre-fix this was TRUE; fix asserts
    // FALSE because the parent-id cap is meaningless when the child
    // never fetched any of those ids.
    expect(tradesEntry!.parent_id_truncated).toBe(false);
    expect(bundle.partial).toBe(true);
    expect(bundle.failed_tables).toContain("trades");
    // The bundle-level parent_id_truncated_tables list MUST NOT
    // include the errored-and-cleared table.
    expect(bundle.parent_id_truncated_tables).not.toContain("trades");
  });
});

/**
 * Audit 2026-05-07 red-team #10 (MED conf-8): the indirect child
 * SELECT chunks .in() at EXPORT_PARENT_ID_IN_CHUNK so the URL stays
 * under common edge-proxy limits.
 */
describe("collectUserExportBundle — chunked indirect IN under proxy limits (red-team #10)", () => {
  it("EXPORT_PARENT_ID_IN_CHUNK is <= 500 (keeps URL under ~18KB for UUID args)", () => {
    expect(EXPORT_PARENT_ID_IN_CHUNK).toBeLessThanOrEqual(500);
    expect(EXPORT_PARENT_ID_IN_CHUNK).toBeGreaterThanOrEqual(100);
  });

  it("fans out across multiple .in() SELECTs for > 1000 parent IDs", async () => {
    // Every `.in(col, ids)` the indirect child SELECT for `trades` issues is
    // in the double's call log. With 1200 parent ids and chunk=500 the first
    // page of each chunk is 500 + 500 + 200 ids.
    const SUBJECT = "15151515-1515-1515-1515-151515151515";
    const mock = makeMockClient({
      strategies: seedParents("s", 1200, SUBJECT),
      trades: [{ id: "t-1", strategy_id: "s-0000" }],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await collectUserExportBundle(mock as any, SUBJECT);

    const firstPages = mock.calls.filter(
      (c) => c.table === "trades" && c.range?.[0] === 0,
    );
    const inLists = firstPages.map(
      (c) => c.filters.find(([op]) => op === "in")![2] as string[],
    );
    // Verify chunking happened and every chunk fits the proxy budget.
    expect(inLists.map((l) => l.length)).toEqual([500, 500, 200]);
    for (const l of inLists) {
      expect(l.length).toBeLessThanOrEqual(EXPORT_PARENT_ID_IN_CHUNK);
    }
    // Every parent is asked about exactly once across the chunks.
    expect(new Set(inLists.flat()).size).toBe(1200);
  });

  it("NEW-C16-07: multi-chunk indirect fetch is globally sorted post-collection, not chunk-ordered", async () => {
    // Scenario: 2 chunks of parent IDs. Chunk 1 (parents p-0..p-499) returns
    // child rows with id/orderCol values "t-Z*" (lexically LAST). Chunk 2
    // (parents p-500..p-502) returns child rows with id "t-A*" (lexically
    // FIRST). Pre-fix the cap sliced the concatenation — chunk 1 rows all had
    // a high orderCol so if the cap was hit, chunk 1 rows (which come first in
    // the concatenation) would survive while chunk 2 rows (t-A, which are
    // globally older) would be dropped. The fix sorts globally BEFORE capping.
    // Global sort ascending should order t-A0 < t-A1 < t-A2 < t-Z0 < t-Z1 < t-Z2.
    const SUBJECT = "17171717-1717-1717-1717-171717171717";
    const chunk2First = EXPORT_PARENT_ID_IN_CHUNK;
    const mock = makeMockClient({
      strategies: seedParents("p", EXPORT_PARENT_ID_IN_CHUNK + 3, SUBJECT),
      trades: [
        // Chunk 1 children — lexically LAST orderCol values
        { id: "t-Z2", strategy_id: parentId("p", 0) },
        { id: "t-Z1", strategy_id: parentId("p", 1) },
        { id: "t-Z0", strategy_id: parentId("p", 2) },
        // Chunk 2 children — lexically FIRST orderCol values
        { id: "t-A2", strategy_id: parentId("p", chunk2First) },
        { id: "t-A1", strategy_id: parentId("p", chunk2First + 1) },
        { id: "t-A0", strategy_id: parentId("p", chunk2First + 2) },
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const tradesEntry = bundle.tables.find((t) => t.table === "trades");
    expect(tradesEntry).toBeDefined();
    // All 6 rows must be present (well under the cap).
    expect(tradesEntry!.row_count).toBe(6);
    const ids = (tradesEntry!.rows as Array<{ id: string }>).map((r) => r.id);
    // Without the fix, the order would be t-Z0, t-Z1, t-Z2, t-A0, t-A1, t-A2
    // (chunk 1 first, then chunk 2).
    expect(ids).toEqual(["t-A0", "t-A1", "t-A2", "t-Z0", "t-Z1", "t-Z2"]);
  });

  it("NEW-C16-07 / R2-WR-01: a later chunk holding globally-earlier rows displaces the cap rows of an earlier chunk", async () => {
    // Chunk 1 holds exactly the cap, every id lexically LATE ("b-"). Chunk 2
    // holds 10 rows that sort BEFORE all of them ("a-"). The kept rows must be
    // the global first cap by orderCol: the 10 chunk-2 rows, then chunk 1's
    // first cap - 10. A per-chunk remaining budget, or a `>= cap` early exit
    // once chunk 1 fills the cap, keeps chunk 1 whole and drops (some of) the
    // a-rows. It does NOT catch a break on a TRUNCATED chunk (chunk 1 holds
    // exactly the cap here, which the read helper does not report as truncated):
    // that shape is pinned by the "chunk 1 over the cap" test below.
    const SUBJECT = "18181818-1818-1818-1818-181818181818";
    const cap = EXPORT_PER_TABLE_ROW_CAP;
    const late = Array.from({ length: cap }, (_, i) => `b-${String(i).padStart(6, "0")}`);
    const early = Array.from({ length: 10 }, (_, i) => `a-${String(i).padStart(6, "0")}`);
    const mock = makeMockClient({
      strategies: seedParents("q", EXPORT_PARENT_ID_IN_CHUNK + 1, SUBJECT),
      trades: [
        ...late.map((id) => ({ id, strategy_id: parentId("q", 0) })),
        ...early.map((id) => ({ id, strategy_id: parentId("q", EXPORT_PARENT_ID_IN_CHUNK) })),
      ],
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const trades = bundle.tables.find((t) => t.table === "trades")!;
    expect(trades.fetch_error).toBeNull();
    expect(trades.truncated_at_cap).toBe(true);
    const ids = (trades.rows as Array<{ id: string }>).map((r) => r.id);
    expect(ids).toEqual([...early, ...late.slice(0, cap - early.length)]);
  }, 120_000);

  it("NEW-C16-07 / R2b: once chunk 1 fills the cap, later chunks read ONLY the rows that displace kept ones (keyset lt), not their whole 50k", async () => {
    // 2000 parents = 4 chunks (the parent cap). Chunk 1 holds exactly the cap,
    // every id late ("b-"). Each of chunks 2-4 holds 3000 rows that sort AFTER
    // the boundary ("c-") plus 5 that sort BEFORE it ("a-"). The kept rows must
    // be the global first cap (the 15 a-rows, then chunk 1's first cap - 15). The
    // 9000 c-rows can never be kept, so a later chunk read must not return them:
    // without the `lt` keyset filter each later chunk reads its full 3005 rows
    // (and, with more rows, up to the cap) only for the trim to throw them away.
    const SUBJECT = "22222222-2222-2222-2222-222222222222";
    const cap = EXPORT_PER_TABLE_ROW_CAP;
    const chunks = 4;
    const late = Array.from({ length: cap }, (_, i) => `b-${String(i).padStart(6, "0")}`);
    const trades: SeedRow[] = late.map((id) => ({ id, strategy_id: parentId("r", 0) }));
    const early: string[] = [];
    for (let k = 1; k < chunks; k++) {
      const parent = parentId("r", k * EXPORT_PARENT_ID_IN_CHUNK);
      for (let i = 0; i < 3000; i++) {
        trades.push({ id: `c-${k}-${String(i).padStart(5, "0")}`, strategy_id: parent });
      }
      for (let i = 0; i < 5; i++) {
        const id = `a-${k}-${i}`;
        early.push(id);
        trades.push({ id, strategy_id: parent });
      }
    }
    const mock = makeMockClient({
      strategies: seedParents("r", chunks * EXPORT_PARENT_ID_IN_CHUNK, SUBJECT),
      trades,
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const out = bundle.tables.find((t) => t.table === "trades")!;
    expect(out.fetch_error).toBeNull();
    expect(out.truncated_at_cap).toBe(true);
    // (a) exact kept rows: the global first cap by id.
    const ids = (out.rows as Array<{ id: string }>).map((r) => r.id);
    expect(ids).toEqual([...early.sort(), ...late.slice(0, cap - early.length)]);

    // (b) bounded reads: every page of chunks 2-4 carries the keyset filter and
    // the three later chunks returned exactly the 15 displacing rows in total.
    const tradeCalls = mock.calls.filter((c) => c.table === "trades");
    const laterCalls = tradeCalls.filter((c) => {
      const inList = c.filters.find(([op]) => op === "in")![2] as string[];
      return !inList.includes(parentId("r", 0));
    });
    expect(laterCalls.length).toBeGreaterThan(0);
    for (const c of laterCalls) {
      expect(c.filters.some(([op, col]) => op === "lt" && col === "id")).toBe(true);
    }
    expect(laterCalls.reduce((n, c) => n + c.returned, 0)).toBe(early.length);
    // One data page and one empty probe page per later chunk, no more.
    expect(laterCalls.length).toBe(2 * (chunks - 1));
  }, 120_000);

  it("R3-WR-01: chunk 1 over the cap (its read is truncated) does not end the loop, a later chunk's globally-earlier rows still displace kept ones", async () => {
    // Chunk 1 holds cap + 1 rows, every id late ("b-"), so its paged read stops
    // at the cap and the helper reports `truncated: true`. Chunk 2 holds 10 rows
    // that sort BEFORE every kept row ("a-"). The kept rows must be the global
    // first cap: the 10 a-rows, then chunk 1's first cap - 10. A
    // `if (chunkRead.truncated) break;` returns chunk 1's first cap rows and
    // drops every a-row. (The R2-WR-01 test cannot see that: its chunk 1 holds
    // exactly the cap, which the helper does not call truncated.)
    const SUBJECT = "23232323-2323-2323-2323-232323232323";
    const cap = EXPORT_PER_TABLE_ROW_CAP;
    const late = Array.from({ length: cap + 1 }, (_, i) => `b-${String(i).padStart(6, "0")}`);
    const early = Array.from({ length: 10 }, (_, i) => `a-${String(i).padStart(6, "0")}`);
    const mock = makeMockClient({
      strategies: seedParents("u", EXPORT_PARENT_ID_IN_CHUNK + 1, SUBJECT),
      trades: [
        ...late.map((id) => ({ id, strategy_id: parentId("u", 0) })),
        ...early.map((id) => ({ id, strategy_id: parentId("u", EXPORT_PARENT_ID_IN_CHUNK) })),
      ],
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const trades = bundle.tables.find((t) => t.table === "trades")!;
    expect(trades.fetch_error).toBeNull();
    expect(trades.truncated_at_cap).toBe(true);
    const ids = (trades.rows as Array<{ id: string }>).map((r) => r.id);
    expect(ids).toEqual([...early, ...late.slice(0, cap - early.length)]);
  }, 120_000);

  it("R3-WR-01: csv_daily_returns bigint ids are ordered and keyset-bounded NUMERICALLY across chunks (string order would keep the wrong rows)", async () => {
    // csv_daily_returns orders by a bigint `id` that arrives as a number. Chunk
    // 1 holds cap rows with ids 100000..149999. Chunk 2 holds ids 7 and 99999,
    // which sort before them numerically but AFTER them as strings ("7" > "1..",
    // "99999" > "1.."). The kept rows must be the numeric first cap:
    // [7, 99999, 100000 .. 149997]. Without the numeric comparator the trim
    // orders strings, keeps 100000..149999 whole and drops 7 and 99999.
    const SUBJECT = "24242424-2424-2424-2424-242424242424";
    const cap = EXPORT_PER_TABLE_ROW_CAP;
    const first = Array.from({ length: cap }, (_, i) => 100000 + i);
    const second = [7, 99999];
    const mock = makeMockClient({
      strategies: seedParents("v", EXPORT_PARENT_ID_IN_CHUNK + 1, SUBJECT),
      csv_daily_returns: [
        ...first.map((id) => ({ id, strategy_id: parentId("v", 0) })),
        ...second.map((id) => ({ id, strategy_id: parentId("v", EXPORT_PARENT_ID_IN_CHUNK) })),
      ],
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const out = bundle.tables.find((t) => t.table === "csv_daily_returns")!;
    expect(out.fetch_error).toBeNull();
    expect(out.truncated_at_cap).toBe(true);
    const ids = (out.rows as Array<{ id: number }>).map((r) => r.id);
    expect(ids).toEqual([...second, ...first.slice(0, cap - second.length)]);
  }, 120_000);

  it("R3-WR-01: chunk 1 exactly at the cap and a later chunk whose rows all sort after the boundary still flags truncated_at_cap (rows existed beyond the cap)", async () => {
    // Chunk 1 holds exactly the cap ("a-"), so its read is not truncated. Chunk
    // 2 holds 5 rows that all sort AFTER the boundary ("b-"), so the keyset `lt`
    // returns 0 rows for it: no chunk read is truncated and the in-loop trim
    // never fires. Rows WERE left out of the export, and only a `>= cap` check
    // reports it. Two layers carry that check (the `>= cap` arm of the indirect
    // `source_truncated`, and the bundle's own `rows.length >= cap` fallback), so
    // dropping ONE of them is an equivalent mutant at the bundle level; this
    // pins the flag end to end and goes RED when both are gone.
    const SUBJECT = "25252525-2525-2525-2525-252525252525";
    const cap = EXPORT_PER_TABLE_ROW_CAP;
    const first = Array.from({ length: cap }, (_, i) => `a-${String(i).padStart(6, "0")}`);
    const second = Array.from({ length: 5 }, (_, i) => `b-${String(i).padStart(6, "0")}`);
    const mock = makeMockClient({
      strategies: seedParents("w", EXPORT_PARENT_ID_IN_CHUNK + 1, SUBJECT),
      trades: [
        ...first.map((id) => ({ id, strategy_id: parentId("w", 0) })),
        ...second.map((id) => ({ id, strategy_id: parentId("w", EXPORT_PARENT_ID_IN_CHUNK) })),
      ],
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const trades = bundle.tables.find((t) => t.table === "trades")!;
    expect(trades.fetch_error).toBeNull();
    expect(trades.truncated_at_cap).toBe(true);
    expect(trades.row_count).toBe(cap);
    const ids = (trades.rows as Array<{ id: string }>).map((r) => r.id);
    expect(ids).toEqual(first);
    // The keyset made the later chunk's reads return nothing.
    const laterCalls = mock.calls.filter((c) => {
      if (c.table !== "trades") return false;
      const inList = c.filters.find(([op]) => op === "in")![2] as string[];
      return !inList.includes(parentId("w", 0));
    });
    expect(laterCalls.length).toBeGreaterThan(0);
    expect(laterCalls.reduce((n, c) => n + c.returned, 0)).toBe(0);
  }, 120_000);

  // ---- Phase 277 (DEBT-04): the parent probe and every chunk are PAGED. ----
  // PostgREST caps a response at 1000 rows. Before this phase the parent probe
  // (limited to 2000) returned 1000 ids and each chunk read (limited to cap + 1)
  // returned 1000 rows, so a user past 1000 parents or 1000 children per
  // chunk silently lost data and neither truncation flag could fire.

  it("277: 1500 parent ids (past the 1000-row response cap) fetch the children of ALL 1500 parents, parent_id_truncated=false", async () => {
    const SUBJECT = "19191919-1919-1919-1919-191919191919";
    const mock = makeMockClient({
      strategies: seedParents("s", 1500, SUBJECT),
      // One child per parent: a 1000-parent probe would return only 1000.
      trades: Array.from({ length: 1500 }, (_, i) => ({
        id: `t-${String(i).padStart(4, "0")}`,
        strategy_id: parentId("s", i),
      })),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const trades = bundle.tables.find((t) => t.table === "trades")!;
    expect(trades.fetch_error).toBeNull();
    expect(trades.row_count).toBe(1500);
    expect(trades.parent_id_truncated).toBe(false);
    expect(trades.truncated_at_cap).toBe(false);
    expect(bundle.parent_id_truncated_tables).not.toContain("trades");
    // Every parent was named in some chunk: 500 + 500 + 500.
    const firstPages = mock.calls.filter(
      (c) => c.table === "trades" && c.range?.[0] === 0,
    );
    const asked = new Set(
      firstPages.flatMap(
        (c) => c.filters.find(([op]) => op === "in")![2] as string[],
      ),
    );
    expect(asked.size).toBe(1500);
  });

  it("277: 2001 parent ids keep 2000, flag parent_id_truncated and list the table", async () => {
    const SUBJECT = "20202020-2020-2020-2020-202020202020";
    const mock = makeMockClient({
      strategies: seedParents("s", 2001, SUBJECT),
      trades: Array.from({ length: 2001 }, (_, i) => ({
        id: `t-${String(i).padStart(4, "0")}`,
        strategy_id: parentId("s", i),
      })),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const trades = bundle.tables.find((t) => t.table === "trades")!;
    expect(trades.fetch_error).toBeNull();
    expect(trades.parent_id_truncated).toBe(true);
    expect(bundle.parent_id_truncated_tables).toContain("trades");
    // The first 2000 parents (ascending id) are kept; the 2001st is dropped.
    expect(trades.row_count).toBe(2000);
    const kept = (trades.rows as Array<{ strategy_id: string }>).map(
      (r) => r.strategy_id,
    );
    expect(kept).not.toContain(parentId("s", 2000));
  });

  it("277: one chunk whose children exceed 1000 rows returns ALL of them (paged)", async () => {
    const SUBJECT = "21212121-2121-2121-2121-212121212121";
    const mock = makeMockClient({
      strategies: seedParents("s", 1, SUBJECT),
      trades: Array.from({ length: 2500 }, (_, i) => ({
        id: `t-${String(i).padStart(4, "0")}`,
        strategy_id: parentId("s", 0),
      })),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const trades = bundle.tables.find((t) => t.table === "trades")!;
    expect(trades.fetch_error).toBeNull();
    expect(trades.row_count).toBe(2500);
    expect(trades.truncated_at_cap).toBe(false);
  });

  it("277: a chunk past EXPORT_PER_TABLE_ROW_CAP keeps the cap and sets truncated_at_cap", async () => {
    const SUBJECT = "22222222-2222-2222-2222-222222222222";
    const cap = EXPORT_PER_TABLE_ROW_CAP;
    const mock = makeMockClient({
      strategies: seedParents("s", 1, SUBJECT),
      trades: Array.from({ length: cap + 1 }, (_, i) => ({
        id: `t-${String(i).padStart(6, "0")}`,
        strategy_id: parentId("s", 0),
      })),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const trades = bundle.tables.find((t) => t.table === "trades")!;
    expect(trades.fetch_error).toBeNull();
    expect(trades.row_count).toBe(cap);
    expect(trades.truncated_at_cap).toBe(true);
  }, 120_000);
});

/**
 * Audit 2026-05-07 red-team #7 (MED conf-9): rowsForTable wired
 * into production path. The helper's null-on-missing contract is
 * load-bearing — schema drift surfaces at the call site.
 */
describe("rowsForTable + projectedRowsForTable — wired into production (red-team #7)", () => {
  it("rowsForTable returns null (not []) when the table is missing from the bundle", () => {
    const bundle: ExportBundle = {
      schema_version: 1,
      user_id: "u",
      generated_at: "2026-04-16T00:00:00.000Z",
      total_row_count: 0,
      tables: [],
      truncated_at_size_cap: false,
      parent_id_truncated_tables: [],
      parent_id_null_dropped_tables: [],
      partial: false,
      failed_tables: [],
    };
    // user_notes is in the manifest but not in this synthetic bundle:
    // helper returns null to surface the schema drift.
    expect(rowsForTable(bundle, "user_notes")).toBeNull();
    expect(rowsForTable(bundle, "profiles")).toBeNull();
  });

  it("rowsForTable returns the typed array when the table is present", async () => {
    const mock = makeMockClient({
      profiles: [{ id: "16161616-1616-1616-1616-161616161616" }],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, "16161616-1616-1616-1616-161616161616");
    const profiles = rowsForTable(bundle, "profiles");
    expect(profiles).not.toBeNull();
    expect(Array.isArray(profiles)).toBe(true);
    expect(profiles!.length).toBe(1);
  });

  it("projectedRowsForTable returns null for a missing projected entry (schema drift)", () => {
    const bundle: ExportBundle = {
      schema_version: 1,
      user_id: "u",
      generated_at: "2026-04-16T00:00:00.000Z",
      total_row_count: 0,
      tables: [],
      truncated_at_size_cap: false,
      parent_id_truncated_tables: [],
      parent_id_null_dropped_tables: [],
      partial: false,
      failed_tables: [],
    };
    expect(projectedRowsForTable(bundle, "api_keys")).toBeNull();
    expect(projectedRowsForTable(bundle, "audit_log_for_user")).toBeNull();
  });
});

/**
 * Audit 2026-05-07 red-team #13 (MED conf-8): the module-level
 * ROW_JSON_CACHE WeakMap is keyed by ExportTablePayload object
 * identity. Two concurrent calls to collectUserExportBundle produce
 * two separate object identities, so cross-call aliasing is
 * impossible by construction. Pin this invariant.
 */
describe("collectUserExportBundle — concurrent same-user exports observe independent cached rows (red-team #13)", () => {
  it("two concurrent calls produce bundles whose ExportTablePayload identities are disjoint", async () => {
    const USER_A = "17171717-1717-1717-1717-171717171717";
    const USER_B = "18181818-1818-1818-1818-181818181818";
    // Each export must carry ONLY its own subject's row: the double applies
    // the `profiles` `.eq("id", subject)` filter, so the two bundles read
    // different rows (the older mock alternated rows by call order, which
    // modelled nothing the production read does).
    const mock = makeMockClient({
      profiles: [
        { id: USER_A, tag: "alpha" },
        { id: USER_B, tag: "beta" },
      ],
    });

    const [bundleA, bundleB] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      collectUserExportBundle(mock as any, USER_A),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      collectUserExportBundle(mock as any, USER_B),
    ]);

    // The two bundles produce distinct ExportTablePayload object
    // identities. Because the WeakMap is keyed by object identity,
    // each bundle's cache entries are independent.
    const profilesA = bundleA.tables.find((t) => t.table === "profiles");
    const profilesB = bundleB.tables.find((t) => t.table === "profiles");
    expect(profilesA).toBeDefined();
    expect(profilesB).toBeDefined();
    expect(profilesA).not.toBe(profilesB);

    // Encoding each bundle through encodeExportBundle MUST produce
    // bytes derived from its own cached row content — no cross-bundle
    // aliasing. Decode each, parse, and confirm the per-bundle row
    // content rides into the correct encoding.
    const textA = new TextDecoder().decode(encodeExportBundle(bundleA));
    const textB = new TextDecoder().decode(encodeExportBundle(bundleB));
    expect(textA).not.toBe(textB);
    expect(JSON.parse(textA)).toEqual(JSON.parse(JSON.stringify(bundleA)));
    expect(JSON.parse(textB)).toEqual(JSON.parse(JSON.stringify(bundleB)));
  });
});
/**
 * Phase 277 (DEBT-04): the direct and projected reads are PAGED up to
 * EXPORT_PER_TABLE_ROW_CAP. PostgREST caps every response at 1000 rows, so the
 * single reads limited to the cap returned at most 1000 rows, and
 * `truncated_at_cap` could never fire: a data subject with more than 1000 rows
 * in a table silently received a partial Art. 15 bundle. The double applies the
 * 1000-row cap to every response, so each of these goes RED on a single read.
 */
describe("collectUserExportBundle — direct and projected reads page past PostgREST's 1000-row cap (Phase 277)", () => {
  const SUBJECT = "23232323-2323-2323-2323-232323232323";
  const OTHER = "24242424-2424-2424-2424-242424242424";

  function holdings(n: number, owner = SUBJECT): SeedRow[] {
    return Array.from({ length: n }, (_, i) => ({
      id: `h-${String(i).padStart(6, "0")}`,
      allocator_id: owner,
    }));
  }

  function auditRows(n: number): SeedRow[] {
    const t0 = Date.UTC(2026, 0, 1);
    return Array.from({ length: n }, (_, i) => ({
      id: `a-${String(i).padStart(6, "0")}`,
      user_id: SUBJECT,
      action: "test.action",
      entity_type: "test_marker",
      entity_id: null,
      metadata: null,
      created_at: new Date(t0 + i * 1000).toISOString(),
    }));
  }

  it("a direct spec with 2500 rows under the 1000-row cap returns all 2500, truncated_at_cap=false, and filters the subject on EVERY page", async () => {
    const mock = makeMockClient({
      // Another subject's rows must never reach this bundle.
      allocator_holdings: [...holdings(2500), ...holdings(5, OTHER)],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const entry = bundle.tables.find((t) => t.table === "allocator_holdings")!;
    expect(entry.fetch_error).toBeNull();
    expect(entry.row_count).toBe(2500);
    expect(entry.truncated_at_cap).toBe(false);
    expect(
      (entry.rows as Array<{ allocator_id: string }>).every(
        (r) => r.allocator_id === SUBJECT,
      ),
    ).toBe(true);

    const pages = mock.calls.filter((c) => c.table === "allocator_holdings");
    expect(pages.length).toBeGreaterThanOrEqual(3);
    for (const page of pages) {
      expect(page.filters).toEqual([["eq", "allocator_id", SUBJECT]]);
      expect(page.order).toEqual([["id", true]]);
    }
  });

  it("a direct spec with EXPORT_PER_TABLE_ROW_CAP + 1 rows returns the cap and sets truncated_at_cap", async () => {
    const cap = EXPORT_PER_TABLE_ROW_CAP;
    const mock = makeMockClient({ allocator_holdings: holdings(cap + 1) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const entry = bundle.tables.find((t) => t.table === "allocator_holdings")!;
    expect(entry.fetch_error).toBeNull();
    expect(entry.row_count).toBe(cap);
    expect(entry.truncated_at_cap).toBe(true);
    // The kept rows are the FIRST cap rows of the total order.
    const ids = (entry.rows as Array<{ id: string }>).map((r) => r.id);
    expect(ids[0]).toBe("h-000000");
    expect(ids[cap - 1]).toBe(`h-${String(cap - 1).padStart(6, "0")}`);
  }, 120_000);

  it("a projected spec with an or_filter (audit_log_for_user) projects ALL 2500 source rows and carries the .or() on every page", async () => {
    const mock = makeMockClient({ audit_log: auditRows(2500) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const entry = bundle.tables.find((t) => t.table === "audit_log_for_user")!;
    expect(entry.fetch_error).toBeNull();
    expect(entry.row_count).toBe(2500);
    expect(entry.truncated_at_cap).toBe(false);

    const pages = mock.calls.filter((c) => c.table === "audit_log");
    expect(pages.length).toBeGreaterThanOrEqual(3);
    for (const page of pages) {
      expect(page.filters).toEqual([
        [
          "or",
          "",
          `user_id.eq.${SUBJECT},and(entity_id.eq.${SUBJECT},entity_type.eq.user),metadata->>target_user_id.eq.${SUBJECT}`,
        ],
      ]);
      expect(page.order).toEqual([
        ["created_at", true],
        ["id", true],
      ]);
    }
  });

  it("a projected spec with EXPORT_PER_TABLE_ROW_CAP + 1 source rows projects the cap and sets truncated_at_cap (source_truncated)", async () => {
    const cap = EXPORT_PER_TABLE_ROW_CAP;
    const mock = makeMockClient({ audit_log: auditRows(cap + 1) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);

    const entry = bundle.tables.find((t) => t.table === "audit_log_for_user")!;
    expect(entry.fetch_error).toBeNull();
    // `project` received exactly the cap, and the cap-hit signal survives it.
    expect(entry.row_count).toBe(cap);
    expect(entry.truncated_at_cap).toBe(true);
  }, 120_000);

  it("a projected read error keeps the `projected select failed for <source> (->bundle)` envelope", async () => {
    const mock = makeMockClient({
      audit_log: {
        rows: [],
        error: () => ({ code: "57014", message: "audit timeout" }),
      },
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);
    errSpy.mockRestore();

    const entry = bundle.tables.find((t) => t.table === "audit_log_for_user")!;
    expect(entry.fetch_error).toMatch(
      /^projected select failed for audit_log \(->audit_log_for_user\): .*audit timeout/,
    );
    expect(bundle.partial).toBe(true);
    expect(bundle.failed_tables).toContain("audit_log_for_user");
  });

  it("a page that fails MID-READ fails the table: no prefix of the rows is exported as if it were the whole", async () => {
    const mock = makeMockClient({
      allocator_holdings: {
        rows: holdings(2500),
        // Page 1 (1000 rows) succeeds; page 2 fails.
        errorOnCall: { call: 2, error: { code: "57014", message: "page timeout" } },
      },
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bundle = await collectUserExportBundle(mock as any, SUBJECT);
    errSpy.mockRestore();

    const entry = bundle.tables.find((t) => t.table === "allocator_holdings")!;
    expect(entry.fetch_error).toMatch(
      /^direct select failed for allocator_holdings: .*page timeout/,
    );
    expect(entry.rows).toEqual([]);
    expect(entry.row_count).toBe(0);
    expect(bundle.partial).toBe(true);
    expect(bundle.failed_tables).toContain("allocator_holdings");
  });
});


describe("GDPR export — live DB integration", () => {
  it.skipIf(!HAS_LIVE_DB)(
    "seeded user has rows in profiles, api_keys, portfolios after export",
    async () => {
      const admin = createLiveAdminClient();
      const ts = Date.now();
      const cleanup: {
        userIds: string[];
        apiKeyIds: string[];
        strategyIds: string[];
      } = { userIds: [], apiKeyIds: [], strategyIds: [] };

      try {
        const userId = await createTestUser(
          admin,
          `gdpr-export-${ts}@test.sec`,
        );
        cleanup.userIds.push(userId);

        // Seed representative rows across a handful of tables
        const keyId = await createTestApiKey(admin, {
          userId,
          exchange: "binance",
          label: "export-test-key",
          apiKeyEncrypted: "ct",
          dekEncrypted: "dct",
        });
        cleanup.apiKeyIds.push(keyId);

        const { error: pErr } = await admin
          .from("portfolios")
          .insert({ user_id: userId, name: "Export test portfolio" });
        if (pErr) throw new Error(`portfolios seed: ${pErr.message}`);

        // H-0016: the pre-this seed only covered api_keys + portfolios +
        // auto-created profiles (3 of 15+ manifest tables). A migration
        // that DROPS or RENAMES one of the other ~12 manifest entries'
        // backing table (or its user_column / via_column / parent_user_column)
        // would not be caught at the live layer — only at the unit mock
        // layer, which fabricates the data shape and so cannot detect
        // real-schema drift. Seed more manifest tables against the REAL
        // schema so a column/table rename surfaces as an insert error here
        // AND a missing-rows assertion below. We deliberately cover BOTH
        // manifest kinds:
        //   - `direct`   — strategies, user_notes, user_favorites
        //                  (filtered by their own `user_id` column).
        //   - `indirect` — trades (the two-hop path: probe
        //                  strategies.user_id for parent ids, then fetch
        //                  children via `trades.strategy_id` IN (...)).
        // The indirect seed is the load-bearing addition: pre-this, ZERO
        // genuinely-indirect manifest tables were exercised against the
        // real schema, so a rename of `trades.strategy_id` (the
        // `via_column`) or `strategies.user_id` (the `parent_user_column`)
        // — the exact two-hop join the unit mock fabricates — would have
        // slipped past every test. Seeding trades and asserting its
        // row_count below closes that hole. All chosen tables ON DELETE
        // CASCADE from auth.users / profiles / strategies, so the existing
        // userIds + strategyIds cleanup tears them down with no extra
        // cleanup wiring (trades cascade-delete with their strategy).
        const { data: strategyRow, error: sErr } = await admin
          .from("strategies")
          .insert({ user_id: userId, name: "Export test strategy" })
          .select("id")
          .single();
        if (sErr || !strategyRow) {
          throw new Error(`strategies seed: ${sErr?.message}`);
        }
        cleanup.strategyIds.push(strategyRow.id);

        // ⚠️ Phase 164.9 fix round (F3) — `user_notes.scope_kind` and
        // `.scope_ref` are both NOT NULL with no default, and `scope_kind`
        // carries a CHECK admitting only
        // portfolio/holding/bridge_outcome/strategy/dashboard. The seed omitted
        // both, so it raised 23502 the moment it met a real catalogue. Same
        // class as plan 08's `api_keys` repair: supply what the catalogue
        // declares. Idiom mirrors `seedNote` in
        // `src/__tests__/user-notes-multiscope-rls.test.ts`; the `dashboard`
        // scope's `scope_ref` is the fixed literal `allocations`, per
        // `src/lib/notes/ownership.ts`.
        const { error: noteErr } = await admin.from("user_notes").insert({
          user_id: userId,
          scope_kind: "dashboard",
          scope_ref: "allocations",
          content: "export-test note",
        });
        if (noteErr) throw new Error(`user_notes seed: ${noteErr.message}`);

        const { error: favErr } = await admin
          .from("user_favorites")
          .insert({ user_id: userId, strategy_id: strategyRow.id });
        if (favErr) throw new Error(`user_favorites seed: ${favErr.message}`);

        // H-0016 indirect-path seed: trades is `kind: "indirect"` —
        // collectUserExportBundle reaches it by first probing
        // strategies.user_id for the subject's parent ids, then fetching
        // `trades` WHERE strategy_id IN (those ids). The columns set here
        // are the trades NOT-NULL set (migration 20260405061911 +
        // 20260510181440 side CHECK); `is_fill` defaults to false.
        const { error: tradeErr } = await admin.from("trades").insert({
          strategy_id: strategyRow.id,
          exchange: "binance",
          symbol: "BTC/USDT",
          side: "buy",
          price: 42000,
          quantity: 0.1,
          fee: 0,
          fee_currency: "USDT",
          timestamp: "2026-01-01T00:00:00Z",
          order_type: "market",
        } as never);
        if (tradeErr) throw new Error(`trades seed: ${tradeErr.message}`);

        // Call the assembler directly (not through the HTTP route,
        // which would hit storage + rate-limiter).
        const bundle = await collectUserExportBundle(
          admin as unknown as Parameters<typeof collectUserExportBundle>[0],
          userId,
        );

        const profileRow = bundle.tables.find((t) => t.table === "profiles");
        expect(profileRow?.row_count).toBeGreaterThanOrEqual(1);

        const keyTableRow = bundle.tables.find((t) => t.table === "api_keys");
        expect(keyTableRow?.row_count).toBe(1);

        const portfoliosTableRow = bundle.tables.find(
          (t) => t.table === "portfolios",
        );
        expect(portfoliosTableRow?.row_count).toBeGreaterThanOrEqual(1);

        // H-0016: the newly-seeded manifest tables must round-trip
        // through the real schema. A row_count of 0 (or a missing entry)
        // means the manifest's table/user_column no longer matches the
        // live schema — exactly the drift the unit-mock layer cannot see.
        const strategiesTableRow = bundle.tables.find(
          (t) => t.table === "strategies",
        );
        expect(strategiesTableRow).toBeDefined();
        expect(strategiesTableRow?.row_count).toBe(1);

        const userNotesTableRow = bundle.tables.find(
          (t) => t.table === "user_notes",
        );
        expect(userNotesTableRow).toBeDefined();
        expect(userNotesTableRow?.row_count).toBe(1);

        const userFavoritesTableRow = bundle.tables.find(
          (t) => t.table === "user_favorites",
        );
        expect(userFavoritesTableRow).toBeDefined();
        expect(userFavoritesTableRow?.row_count).toBe(1);

        // H-0016 indirect-path assertion: the seeded trade must round-trip
        // through the REAL two-hop indirect query. A row_count of 0 (or a
        // missing entry, or a non-null fetch_error) means the
        // strategies->trades join broke against the live schema — i.e. the
        // manifest's `via_column` (trades.strategy_id) or
        // `parent_user_column` (strategies.user_id) no longer matches the
        // database. This is the precise drift the unit-mock layer cannot
        // detect (it fabricates the parent-probe + child `.in()` shapes).
        const tradesTableRow = bundle.tables.find((t) => t.table === "trades");
        expect(tradesTableRow).toBeDefined();
        expect(tradesTableRow?.fetch_error).toBeNull();
        expect(tradesTableRow?.row_count).toBe(1);

        // Truncation flag should be FALSE for a minimal seed
        expect(bundle.truncated_at_size_cap).toBe(false);
        // A complete seed must not flag the bundle partial — proves none
        // of the seeded manifest tables faulted against the real schema.
        expect(bundle.partial).toBe(false);
      } finally {
        await cleanupLiveDbRow(admin, cleanup);
      }
    },
    60_000,
  );

  it.skipIf(HAS_LIVE_DB)(
    "advertises skip reason when live DB is unavailable",
    () => {
      advertiseLiveDbSkipReason("gdpr-export");
      expect(true).toBe(true);
    },
  );
});

/**
 * H-0016 — manifest ↔ real-schema drift guard (CI-EXECUTING).
 *
 * Why this block exists (second-pass fix)
 * ---------------------------------------
 * The original H-0016 fix hardened the live-DB integration test above
 * (it.skipIf(!HAS_LIVE_DB)) to seed direct + indirect tables against the
 * real schema. That test is correct but DORMANT: the only full-suite
 * vitest run in CI (ci.yml `frontend-test`) has NO Supabase env, so
 * HAS_LIVE_DB is false and the seeded assertions SKIP — they provide
 * zero automated protection (codebase invariant "Live-DB vitest tests
 * skip in CI"). A migration that drops a manifest table or renames a
 * manifest FILTER/JOIN column (`user_column`, `via_column`,
 * `parent_user_column`, `parent_id_column`) would ship green, then 500
 * the Art. 15/20 export in production (`fetch_error` -> `partial:true`).
 *
 * This block closes the gap STRUCTURALLY and runs in EVERY CI pass with
 * NO live DB. It parses `src/lib/database.types.ts` — the generated,
 * checked-in mirror of the live schema (regenerated whenever a migration
 * changes the schema; the same single source of truth the existing
 * `gdpr-export-schema.test.ts` uses for the ORDER-column drift guard) —
 * and asserts that, for EVERY manifest spec, the columns the SELECT
 * actually FILTERS / JOINS on exist on the tables they reference.
 *
 * The existing `gdpr-export-schema.test.ts` only validates the ORDER
 * column. It does NOT cover the load-bearing filter/join columns that
 * H-0016 is about — a rename of `trades.strategy_id` (via_column) or
 * `strategies.user_id` (parent_user_column) is invisible to an
 * order-column check. This block covers exactly those columns:
 *   - direct    -> spec.table exists; spec.user_column on spec.table
 *   - projected -> spec.source_table exists; spec.user_column on it
 *   - indirect  -> spec.table exists; spec.via_column on spec.table;
 *                  spec.parent_table exists; spec.parent_user_column on
 *                  parent; (spec.parent_id_column ?? "id") on parent
 *
 * Non-tautological: if a future regeneration drops/renames any of these
 * columns while the manifest still references the old name, the matching
 * assertion fails here BEFORE the export 500s prod. The anchor-guard test
 * proves the parser is actually finding columns (so the assertions can't
 * vacuously pass on a format change).
 */
const TYPES_FILE_H0016 = join(
  process.cwd(),
  "src",
  "lib",
  "database.types.ts",
);

/**
 * Parse `database.types.ts` into table -> set-of-Row-column-names.
 * Mirrors the proven parser in `gdpr-export-schema.test.ts`: the
 * generated file emits `      <table>: {` then `        Row: {` then
 * each column as `          <col>: <type>`.
 */
function parseRowColumnsH0016(src: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const tableRe =
    /^ {6}([a-z0-9_]+): \{\n {8}Row: \{\n([\s\S]*?)\n {8}\}/gm;
  const colRe = /^ {10}([a-z0-9_]+):/gm;
  for (const tableMatch of src.matchAll(tableRe)) {
    const table = tableMatch[1];
    const body = tableMatch[2];
    const cols = new Set<string>();
    for (const colMatch of body.matchAll(colRe)) {
      cols.add(colMatch[1]);
    }
    out.set(table, cols);
  }
  return out;
}

describe("H-0016 — manifest filter/join columns exist on the real schema (no skip)", () => {
  const src = readFileSync(TYPES_FILE_H0016, "utf8");
  const rowColumns = parseRowColumnsH0016(src);

  it("parser found anchor tables + columns (guards against a vacuous pass)", () => {
    // If the generated-file format ever changes and the parser silently
    // returns empty sets, EVERY assertion below would pass vacuously.
    // Pin a known direct owner column, a known indirect via/parent
    // column, and a projected source owner column so a parser break is
    // loud, not silent.
    expect(rowColumns.size).toBeGreaterThan(20);
    expect(rowColumns.get("strategies")?.has("user_id")).toBe(true); // parent_user_column
    expect(rowColumns.get("trades")?.has("strategy_id")).toBe(true); // indirect via_column
    expect(rowColumns.get("audit_log")?.has("user_id")).toBe(true); // projected user_column
    expect(rowColumns.get("profiles")?.has("id")).toBe(true); // direct user_column = "id"
  });

  it("every DIRECT spec's table + user_column exist on the real schema", () => {
    for (const spec of USER_EXPORT_TABLES) {
      if (spec.kind !== "direct") continue;
      const cols = rowColumns.get(spec.table);
      expect(
        cols,
        `manifest DIRECT table "${spec.table}" not found in database.types.ts — a migration dropped/renamed it but the manifest still SELECTs it (.from("${spec.table}") -> 42P01, export 500s)`,
      ).toBeDefined();
      expect(
        cols!.has(spec.user_column),
        `DIRECT spec for "${spec.table}" filters by .eq("${spec.user_column}", userId) but that column does not exist on ${spec.table} — a rename raises Postgres 42703 -> fetch_error -> partial:true -> the Art. 15 export 500s for every user (H-0016)`,
      ).toBe(true);
    }
  });

  it("every PROJECTED spec's source_table + user_column exist on the real schema", () => {
    for (const spec of USER_EXPORT_TABLES) {
      if (spec.kind !== "projected") continue;
      const cols = rowColumns.get(spec.source_table);
      expect(
        cols,
        `manifest PROJECTED source_table "${spec.source_table}" (bundle "${spec.table}") not found in database.types.ts — the SELECT .from("${spec.source_table}") would 42P01 and 500 the export`,
      ).toBeDefined();
      expect(
        cols!.has(spec.user_column),
        `PROJECTED spec for source "${spec.source_table}" declares user_column "${spec.user_column}" but that column does not exist on ${spec.source_table} — the .eq()/or_filter owner predicate would 42703 (or silently return zero rows), dropping the subject's data from the bundle (H-0016)`,
      ).toBe(true);
    }
  });

  it("every INDIRECT spec's via/parent/parent_id columns exist on the real schema (two-hop join)", () => {
    for (const spec of USER_EXPORT_TABLES) {
      if (spec.kind !== "indirect") continue;

      // Child table + via_column (the `.in(via_column, parentIds)` leg).
      const childCols = rowColumns.get(spec.table);
      expect(
        childCols,
        `manifest INDIRECT child table "${spec.table}" not found in database.types.ts — .from("${spec.table}") would 42P01 and 500 the export`,
      ).toBeDefined();
      expect(
        childCols!.has(spec.via_column),
        `INDIRECT spec for "${spec.table}" joins on .in("${spec.via_column}", parentIds) but ${spec.via_column} does not exist on ${spec.table} — a via_column rename raises 42703 -> fetch_error -> partial:true -> export 500 (this is the exact two-hop column the unit mock fabricates; only this real-schema check catches the drift) (H-0016)`,
      ).toBe(true);

      // Parent table + parent_user_column (the `.eq(parent_user_column, userId)` probe).
      const parentCols = rowColumns.get(spec.parent_table);
      expect(
        parentCols,
        `manifest INDIRECT parent_table "${spec.parent_table}" (via "${spec.table}") not found in database.types.ts — the parent-id probe would 42P01 and 500 the export`,
      ).toBeDefined();
      expect(
        parentCols!.has(spec.parent_user_column),
        `INDIRECT spec for "${spec.table}" probes parent ${spec.parent_table} by .eq("${spec.parent_user_column}", userId) but that column does not exist on ${spec.parent_table} — a parent_user_column rename raises 42703 on the parent probe -> fetch_error -> partial:true -> export 500 (H-0016)`,
      ).toBe(true);

      // parent_id_column (defaults to "id" at the call site in fetchRowsForSpec).
      const parentIdColumn = spec.parent_id_column ?? "id";
      expect(
        parentCols!.has(parentIdColumn),
        `INDIRECT spec for "${spec.table}" reads parent ids from ${spec.parent_table}.${parentIdColumn} (parent_id_column ${spec.parent_id_column ? `="${spec.parent_id_column}"` : 'defaulted to "id"'}) but that column does not exist on ${spec.parent_table} — .select("${parentIdColumn}")/.order("${parentIdColumn}") raises 42703 -> the indirect child returns zero rows / 500s (H-0016)`,
      ).toBe(true);
    }
  });
});
