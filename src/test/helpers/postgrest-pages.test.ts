import { describe, it, expect } from "vitest";

import { createPostgrestPages, type PostgrestPagesBuilderType } from "./postgrest-pages";

/**
 * The double is the proof instrument of Phase 277: a test that must go RED on a
 * truncated read is only as strong as this double's cap. These tests pin the cap,
 * the execution order and the call log the five TS fix plans rely on.
 */

const ids = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));

describe("createPostgrestPages", () => {
  it("applies maxRows to an unbounded read and reports no error", async () => {
    const { client } = createPostgrestPages({ tables: { t: { rows: ids(2500) } }, maxRows: 1000 });

    const res = await client.from("t").select("id");

    expect(res.error).toBeNull();
    expect(res.data).toHaveLength(1000);
  });

  it("applies the explicit limit when it is below maxRows, and maxRows when above", async () => {
    const { client } = createPostgrestPages({ tables: { t: { rows: ids(2500) } }, maxRows: 1000 });

    expect((await client.from("t").select("id").limit(10)).data).toHaveLength(10);
    expect((await client.from("t").select("id").limit(20000)).data).toHaveLength(1000);
  });

  it("filters, sorts and slices in that order, range end inclusive", async () => {
    const rows = [{ id: 5 }, { id: 1 }, { id: 4 }, { id: 2 }, { id: 3 }];
    const { client } = createPostgrestPages({ tables: { t: { rows } } });

    const gt = await client.from("t").select("id").gt("id", 1).order("id", { ascending: true });
    expect(gt.data!.map((r) => r.id)).toEqual([2, 3, 4, 5]);

    const slice = await client.from("t").select("id").order("id", { ascending: false }).range(1, 2);
    expect(slice.data!.map((r) => r.id)).toEqual([4, 3]);
  });

  it("sorts multi-key with the first order most significant, null first", async () => {
    const rows = [
      { id: 1, g: "b" },
      { id: 2, g: "a" },
      { id: 3, g: "b" },
      { id: 4, g: null },
    ];
    const { client } = createPostgrestPages({ tables: { t: { rows } } });

    const res = await client
      .from("t")
      .select("id")
      .order("g", { ascending: true })
      .order("id", { ascending: false });

    expect(res.data!.map((r) => r.id)).toEqual([4, 2, 3, 1]);
  });

  it("logs every execution with its select, filters, order, range, limit and returned count", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, tenant: "x" }));
    const { client, calls } = createPostgrestPages({ tables: { t: { rows } }, maxRows: 5 });

    await client.from("t").select("id, name").eq("tenant", "x").order("id").range(0, 9);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      table: "t",
      kind: "select",
      select: "id, name",
      filters: [["eq", "tenant", "x"]],
      order: [["id", true]],
      range: [0, 9],
      limit: null,
      returned: 5,
    });
  });
});

describe("createPostgrestPages filters", () => {
  const rows = [
    { id: 1, n: 10, tag: "p277-a", used: null },
    { id: 2, n: 20, tag: "p277-b", used: "2026-01-02" },
    { id: 3, n: 30, tag: "other", used: "2026-01-03" },
    { id: 4, n: null, tag: null, used: "2026-01-04" },
  ];
  const run = async (f: (q: PostgrestPagesBuilderType) => PostgrestPagesBuilderType) => {
    const { client } = createPostgrestPages({ tables: { t: { rows } } });
    const res = await f(client.from("t").select("id"));
    return res.data!.map((r) => r.id);
  };

  it("neq excludes the equal value and, like SQL, a null cell", async () => {
    expect(await run((q) => q.neq("n", 10))).toEqual([2, 3]);
  });

  it("gte, lt and lte compare numbers numerically and never match null", async () => {
    expect(await run((q) => q.gte("n", 20))).toEqual([2, 3]);
    expect(await run((q) => q.lt("n", 20))).toEqual([1]);
    expect(await run((q) => q.lte("n", 20))).toEqual([1, 2]);
  });

  it("in matches listed values only", async () => {
    expect(await run((q) => q.in("id", [2, 4, 9]))).toEqual([2, 4]);
  });

  it("is(col, null) keeps null cells and not(col, 'is', null) keeps the rest", async () => {
    expect(await run((q) => q.is("used", null))).toEqual([1]);
    expect(await run((q) => q.not("used", "is", null))).toEqual([2, 3, 4]);
  });

  it("like matches a prefix pattern on a string column", async () => {
    expect(await run((q) => q.like("tag", "p277-%"))).toEqual([1, 2]);
  });

  it("not(col, 'eq', v) keeps non-null cells that differ", async () => {
    expect(await run((q) => q.not("n", "eq", 10))).toEqual([2, 3]);
  });

  it("records a dotted embedded filter and an or() without applying them", async () => {
    const { client, calls } = createPostgrestPages({ tables: { t: { rows } } });

    const res = await client
      .from("t")
      .select("id")
      .eq("api_keys.is_active", true)
      .or("a.eq.1,b.eq.2");

    expect(res.data).toHaveLength(4);
    expect(calls[0].filters).toEqual([
      ["eq", "api_keys.is_active", true],
      ["or", "", "a.eq.1,b.eq.2"],
    ]);
  });

  it("refuses an operator it does not model instead of silently matching", async () => {
    const { client } = createPostgrestPages({ tables: { t: { rows } } });

    await expect(client.from("t").select("id").not("n", "fts", 1)).rejects.toThrow(
      /unsupported filter operator "fts"/,
    );
  });
});

describe("createPostgrestPages count, head and referencedTable", () => {
  it("head: true with count exact answers data null and the full filtered count past the cap", async () => {
    const { client, calls } = createPostgrestPages({ tables: { t: { rows: ids(2500) } }, maxRows: 1000 });

    const res = await client.from("t").select("id", { count: "exact", head: true });

    expect(res).toEqual({ data: null, error: null, count: 2500 });
    expect(calls[0]).toMatchObject({ count: "exact", head: true, returned: 0 });
  });

  it("count exact is the filtered count before range and ceiling", async () => {
    const { client } = createPostgrestPages({ tables: { t: { rows: ids(2500) } }, maxRows: 1000 });

    const res = await client.from("t").select("id", { count: "exact" }).gt("id", 500).range(0, 9);

    expect(res.data).toHaveLength(10);
    expect(res.count).toBe(2000);
  });

  it("records a referencedTable order and limit without reordering or capping the top-level rows", async () => {
    const { client, calls } = createPostgrestPages({
      tables: { t: { rows: [{ id: 2 }, { id: 1 }, { id: 3 }] } },
    });

    const res = await client
      .from("t")
      .select("id, child(x)")
      .order("id", { referencedTable: "child" })
      .limit(1, { referencedTable: "child" });

    expect(res.data!.map((r) => r.id)).toEqual([2, 1, 3]);
    expect(calls[0].order).toEqual([["child.id", true]]);
    expect(calls[0].referencedLimits).toEqual([["child", 1]]);
    expect(calls[0].limit).toBeNull();
  });
});

describe("createPostgrestPages delete", () => {
  const used = (n: number) => Array.from({ length: n }, (_, i) => ({ token_hash: `h${i}`, used_at: "2026-01-01" }));

  it("delete with count exact answers the full count, data null, and empties the seed", async () => {
    const seed = [...used(1500), { token_hash: "keep", used_at: "2026-12-31" }];
    const { client, calls } = createPostgrestPages({ tables: { t: { rows: seed } }, maxRows: 1000 });

    const res = await client.from("t").delete({ count: "exact" }).lt("used_at", "2026-06-01");

    expect(res).toEqual({ data: null, error: null, count: 1500 });
    expect(seed.map((r) => r.token_hash)).toEqual(["keep"]);
    expect(calls[0]).toMatchObject({ kind: "delete", count: "exact", returned: 0 });
  });

  it("delete().select() answers a RETURNING body capped at maxRows and still removes every row", async () => {
    const seed = used(1500);
    const { client } = createPostgrestPages({ tables: { t: { rows: seed } }, maxRows: 1000 });

    const res = await client.from("t").delete().lt("used_at", "2026-06-01").select("token_hash");

    expect(res.data).toHaveLength(1000);
    expect(res.count).toBeNull();
    expect(seed).toHaveLength(0);
  });
});

describe("createPostgrestPages table seeds", () => {
  it("reads a lazy rows provider at execution time", async () => {
    let rows: { id: number }[] = [];
    const { client } = createPostgrestPages({ tables: { t: { rows: () => rows } } });

    rows = ids(3);

    expect((await client.from("t").select("id")).data).toHaveLength(3);
  });

  it("answers data null with no error when the provider returns null", async () => {
    const { client } = createPostgrestPages({ tables: { t: { rows: () => null } } });

    expect(await client.from("t").select("id")).toEqual({ data: null, error: null, count: null });
  });

  it("answers an empty set for a table nobody seeded, like the Python twin", async () => {
    const { client } = createPostgrestPages({ tables: {} });

    expect((await client.from("nope").select("id")).data).toEqual([]);
  });

  it("answers the error() value on every read while it is non-null, and does not delete", async () => {
    const seed = ids(3);
    let error: unknown = { message: "down" };
    const { client } = createPostgrestPages({ tables: { t: { rows: seed, error: () => error } } });

    expect((await client.from("t").select("id")).error).toEqual({ message: "down" });
    expect((await client.from("t").delete()).error).toEqual({ message: "down" });
    expect(seed).toHaveLength(3);

    error = null;
    expect((await client.from("t").select("id")).error).toBeNull();
  });

  it("errorOnCall fails only the Nth execution of that table", async () => {
    const { client } = createPostgrestPages({
      tables: { t: { rows: ids(3), errorOnCall: { call: 2, error: { message: "second" } } }, u: { rows: ids(1) } },
    });

    expect((await client.from("t").select("id")).error).toBeNull();
    await client.from("u").select("id");
    expect((await client.from("t").select("id")).error).toEqual({ message: "second" });
    expect((await client.from("t").select("id")).error).toBeNull();
  });

  it("returns copies, so a caller mutating a row cannot change the seed", async () => {
    const seed = [{ id: 1, v: "a" }];
    const { client } = createPostgrestPages({ tables: { t: { rows: seed } } });

    const res = await client.from("t").select("id");
    res.data![0].v = "changed";

    expect(seed[0].v).toBe("a");
  });
});
