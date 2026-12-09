import { describe, it, expect } from "vitest";

import { readAllPages, readAllRanges, type ReadAllResult } from "./read-all-pages";
import { createPostgrestPages } from "@/test/helpers/postgrest-pages";

/**
 * Phase 277 PAGINATE — the shared keyset/offset readers.
 *
 * WHY these tests exist: PostgREST caps every response at `max_rows` (1000) and
 * answers 200 with a PARTIAL body, so a read of a table holding more rows loses the
 * rest without a signal. `createPostgrestPages` enforces that cap on EVERY response,
 * so a reader that stops after one page, or on a short page, returns fewer rows than
 * the table holds and goes red.
 */

/** Canonical lowercase uuid; JS string order equals numeric order. */
function uuid(i: number): string {
  return `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
}

/** n rows in a deliberately scrambled seed order (the double sorts for us). */
function seedRows(n: number): { id: string; n: number }[] {
  const rows = Array.from({ length: n }, (_, i) => ({ id: uuid(i + 1), n: i + 1 }));
  return rows.sort((a, b) => ((a.n * 7919) % 1009) - ((b.n * 7919) % 1009));
}

function keysetFactory(
  client: ReturnType<typeof createPostgrestPages>["client"],
  table = "t",
) {
  return (after: string | number | null, pageSize: number) => {
    // A FRESH chain per page: postgrest-js builders mutate in place.
    let q = client.from<{ id: string }>(table).select("id");
    if (after !== null) q = q.gt("id", after);
    return q.order("id", { ascending: true }).limit(pageSize);
  };
}

describe("readAllPages (tracer)", () => {
  it("drains 2500 uuid-keyed rows past the 1000-row server cap", async () => {
    const { client, calls } = createPostgrestPages({
      tables: { t: { rows: seedRows(2500) } },
      maxRows: 1000,
    });

    const res = await readAllPages<{ id: string }>({
      label: "t",
      keyOf: (r) => r.id,
      fetchPage: keysetFactory(client),
    });

    expect(res.error).toBeNull();
    expect(res.data).toHaveLength(2500);
    expect(res.data!.map((r) => r.id)).toEqual(
      Array.from({ length: 2500 }, (_, i) => uuid(i + 1)),
    );
    expect(res).toMatchObject({ truncated: false });
    // Three non-empty pages, then the empty page that ends the read.
    expect(calls.map((c) => c.returned)).toEqual([1000, 1000, 500, 0]);
    // Every page asked for the same columns.
    expect(new Set(calls.map((c) => c.select))).toEqual(new Set(["id"]));
  });

  it("the same seed read once with no bound is silently cut to the cap", async () => {
    const { client } = createPostgrestPages({
      tables: { t: { rows: seedRows(2500) } },
      maxRows: 1000,
    });

    const res = await client.from("t").select("id");

    expect(res.error).toBeNull();
    expect(res.data).toHaveLength(1000);
  });
});

type Client = ReturnType<typeof createPostgrestPages>["client"];
type Seed = { id: string; n: number };
type Opts = { pageSize?: number; maxPages?: number; maxRows?: number };

/** Both readers over the same table, so every shared rule is asserted for each. */
const readers: {
  name: string;
  read: (client: Client, opts?: Opts) => Promise<ReadAllResult<{ id: string }>>;
}[] = [
  {
    name: "readAllPages",
    read: (client, opts) =>
      readAllPages<{ id: string }>({
        label: "t",
        keyOf: (r) => r.id,
        fetchPage: keysetFactory(client),
        ...opts,
      }),
  },
  {
    name: "readAllRanges",
    read: (client, opts) =>
      readAllRanges<{ id: string }>({
        label: "t",
        // A FRESH chain per page.
        fetchRange: (from, to) =>
          client.from<{ id: string }>("t").select("id").order("id").range(from, to),
        ...opts,
      }),
  },
];

describe("readAllPages", () => {
  it("does not stop on a short page when the server cap is below the page size", async () => {
    const { client, calls } = createPostgrestPages({
      tables: { t: { rows: seedRows(2500) } },
      maxRows: 400,
    });

    const res = await readAllPages<{ id: string }>({
      label: "t",
      keyOf: (r) => r.id,
      fetchPage: keysetFactory(client),
    });

    expect(res.data).toHaveLength(2500);
    // 6 pages of 400, one of 100, then the empty page.
    expect(calls.map((c) => c.returned)).toEqual([400, 400, 400, 400, 400, 400, 100, 0]);
  });

  it("returns an error naming the key that is not strictly after the last one when the cursor is ignored", async () => {
    const { client } = createPostgrestPages({
      tables: { t: { rows: seedRows(5) } },
      maxRows: 1000,
    });

    const res = await readAllPages<{ id: string }>({
      label: "t",
      keyOf: (r) => r.id,
      // Ignores `after`: page 2 repeats page 1.
      fetchPage: (_after, pageSize) =>
        client.from<{ id: string }>("t").select("id").order("id").limit(pageSize),
    });

    expect(res.data).toBeNull();
    expect(res.error?.message).toBe(
      `t: page 2 returned key ${uuid(1)}, not strictly after ${uuid(5)}`,
    );
  });

  it("fails a page whose key changes type", async () => {
    const res = await readAllPages<{ k: string | number }>({
      label: "t",
      keyOf: (r) => r.k,
      fetchPage: () => Promise.resolve({ data: [{ k: "a" }, { k: 5 }], error: null }),
    });

    expect(res.data).toBeNull();
    expect(res.error?.message).toBe("t: page 1 returned a number key after a string key");
  });

  it.each([
    ["null", null],
    ["NaN", Number.NaN],
    ["an object", {}],
  ])("fails a row whose key is %s", async (_name, key) => {
    const res = await readAllPages<{ k: unknown }>({
      label: "t",
      keyOf: (r) => r.k as string,
      fetchPage: () => Promise.resolve({ data: [{ k: key }], error: null }),
    });

    expect(res.data).toBeNull();
    expect(res.error?.message).toBe(
      "t: page 1 returned a row without a string or finite-number key",
    );
  });

  it("reads numeric keys in increasing order", async () => {
    const rows = [{ k: 1 }, { k: 2 }, { k: 3 }];
    const res = await readAllPages<{ k: number }>({
      label: "t",
      keyOf: (r) => r.k,
      fetchPage: (after) =>
        Promise.resolve({
          data: rows.filter((r) => after === null || r.k > (after as number)).slice(0, 2),
          error: null,
        }),
    });

    expect(res.data).toEqual(rows);
  });
});

describe("readAllRanges", () => {
  // Ties on created_at, so the unique `id` tiebreak decides the order.
  const rows = seedRows(2500).map((r) => ({ ...r, created_at: `2026-01-0${(r.n % 7) + 1}` }));
  const expected = [...rows].sort((a, b) =>
    a.created_at !== b.created_at
      ? a.created_at < b.created_at ? 1 : -1
      : a.id < b.id ? 1 : -1,
  );
  const read = (client: Client) =>
    readAllRanges<Seed & { created_at: string }>({
      label: "t",
      fetchRange: (from, to) =>
        client
          .from<Seed & { created_at: string }>("t")
          .select("id")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
    });

  it("returns all 2500 rows in the caller's total order past the 1000-row cap", async () => {
    const { client } = createPostgrestPages({ tables: { t: { rows } }, maxRows: 1000 });

    const res = await read(client);

    expect(res.error).toBeNull();
    expect(res.data!.map((r) => r.id)).toEqual(expected.map((r) => r.id));
  });

  it("does not stop on a short page: it advances by the rows returned, not the page size", async () => {
    const { client, calls } = createPostgrestPages({ tables: { t: { rows } }, maxRows: 400 });

    const res = await read(client);

    expect(res.data!.map((r) => r.id)).toEqual(expected.map((r) => r.id));
    expect(calls.map((c) => c.range![0])).toEqual([0, 400, 800, 1200, 1600, 2000, 2400, 2500]);
  });

  it("asks for pageSize rows per range when a smaller pageSize is given", async () => {
    const { client, calls } = createPostgrestPages({
      tables: { t: { rows: seedRows(250) } },
      maxRows: 1000,
    });

    const res = await readers[1].read(client, { pageSize: 100 });

    expect(res.data).toHaveLength(250);
    expect(calls.map((c) => c.range)).toEqual([[0, 99], [100, 199], [200, 299], [250, 349]]);
  });
});

describe.each(readers)("$name shared rules", ({ read }) => {
  it("reads an empty table as an empty, untruncated result in one request", async () => {
    const { client, calls } = createPostgrestPages({ tables: { t: { rows: [] } } });

    const res = await read(client);

    expect(res).toEqual({ data: [], error: null, truncated: false });
    expect(calls).toHaveLength(1);
  });

  it("reports truncated: true and the first maxRows rows when more exist", async () => {
    const { client } = createPostgrestPages({
      tables: { t: { rows: seedRows(2500) } },
      maxRows: 1000,
    });

    const res = await read(client, { maxRows: 1000 });

    expect(res.error).toBeNull();
    expect(res.data!.map((r) => r.id)).toEqual(
      Array.from({ length: 1000 }, (_, i) => uuid(i + 1)),
    );
    expect(res).toMatchObject({ truncated: true });
  });

  it.each([
    [1000, false, 1000],
    [1001, true, 1000],
    [999, false, 999],
  ])("with %i rows and maxRows 1000, truncated is %s", async (count, truncated, length) => {
    const { client } = createPostgrestPages({
      tables: { t: { rows: seedRows(count) } },
      maxRows: 1000,
    });

    const res = await read(client, { maxRows: 1000 });

    expect(res.data).toHaveLength(length);
    expect(res).toMatchObject({ truncated });
  });

  it("returns data: null and the original error as cause when a later page fails", async () => {
    const boom = { message: "boom" };
    const { client } = createPostgrestPages({
      tables: { t: { rows: seedRows(2500), errorOnCall: { call: 2, error: boom } } },
      maxRows: 1000,
    });

    const res = await read(client);

    expect(res.data).toBeNull();
    expect(res.error?.message).toBe("t: page 2 failed: boom");
    expect(res.error?.cause).toBe(boom);
  });

  it("names a thrown non-object error by its string form", async () => {
    const { client } = createPostgrestPages({
      tables: { t: { rows: seedRows(10), errorOnCall: { call: 1, error: "offline" } } },
    });

    const res = await read(client);

    expect(res.error?.message).toBe("t: page 1 failed: offline");
  });

  it("treats a page with neither data nor an error as an error, not the end of the table", async () => {
    const { client } = createPostgrestPages({ tables: { t: { rows: () => null } } });

    const res = await read(client);

    expect(res.data).toBeNull();
    expect(res.error?.message).toBe("t: page 1 returned no data and no error");
  });

  it("returns an error, not a prefix, when the read exceeded maxPages", async () => {
    const { client } = createPostgrestPages({
      tables: { t: { rows: seedRows(2500) } },
      maxRows: 1000,
    });

    const res = await read(client, { maxPages: 2 });

    expect(res.data).toBeNull();
    expect(res.error?.message).toBe("t: read exceeded 2 pages of 1000 rows without an empty page");
  });

  // The server returns ONE row per response, so the page count equals the row count
  // and the default ceiling is visible through the error message.
  it.each([
    [undefined, 101, 100],
    [50_000, 150, 100],
    [200_000, 300, 201],
  ])("default maxPages (maxRows %s) over %i one-row pages: exceeded %i", async (maxRows, seed, ceiling) => {
    const { client } = createPostgrestPages({
      tables: { t: { rows: seedRows(seed) } },
      maxRows: 1,
    });

    const res = await read(client, maxRows === undefined ? {} : { maxRows });

    expect(res.data).toBeNull();
    expect(res.error?.message).toBe(
      `t: read exceeded ${ceiling} pages of 1000 rows without an empty page`,
    );
  });
});
