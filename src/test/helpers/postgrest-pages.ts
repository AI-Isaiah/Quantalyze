/**
 * Phase 277 PAGINATE — the TS twin of `analytics-service/tests/fake_postgrest.py`:
 * a page-aware, cap-honouring double of the supabase-js (postgrest-js) chain.
 *
 * WHY THIS EXISTS. PostgREST caps every response at `max_rows` and answers 200
 * with `error: null` and a PARTIAL body. A double that returns the seeded rows on
 * every call can never go RED on that truncation: a read with no bound, or a
 * pagination loop that stops on a short page, passes against it. This double
 * applies `maxRows` to every response that carries no error, sorts by `.order()`
 * itself, honours `.gt` / `.range` / `.limit`, and counts exactly, so the pre-fix
 * shape of a read returns at most `maxRows` rows under it and its test goes RED.
 *
 * EXECUTION ORDER (the Python `FakeQuery.execute` order, so the two fakes cannot
 * disagree): filter -> stable multi-key sort (the FIRST `.order` is the most
 * significant; no `.order` keeps seed order; numbers numeric, strings by `<`, null
 * first) -> `.range` slice (inclusive end) -> ceiling `min(limit, maxRows)`, with
 * no error. `count: "exact"` is the filtered count BEFORE range and ceiling;
 * `head: true` answers `data: null`.
 *
 * WHAT IS APPLIED AND WHAT IS ONLY RECORDED.
 *   - Filters apply to PLAIN columns only. A dotted column (an embedded filter such
 *     as `api_keys.is_active`), any `.or(...)` and any `referencedTable` modifier
 *     are RECORDED in the call log and NOT applied; the test seeds rows that
 *     already satisfy them. SQL null semantics hold for comparisons: a null value
 *     never matches `neq`, `gt`, `gte`, `lt`, `lte` or `in`.
 *   - `delete({ count })` removes EVERY matched row from the seed (a DELETE is not
 *     capped), answers `count` when asked, and `data` only if `.select(...)`
 *     followed; that RETURNING body is capped at `maxRows`, which models the body
 *     cap RESEARCH tags [ASSUMED] (A3). A seed given as an array is mutated in
 *     place; a lazy `rows` provider must return the same array to keep a deletion.
 *   - A table nobody seeded answers an empty set (the Python twin does the same).
 *
 * TABLE SEEDS. `tables[name] = { rows, error?, errorOnCall? }`. `rows` is an array
 * or a lazy provider read at EXECUTION time (so a test may set data in
 * `beforeEach`); a provider returning null/undefined answers
 * `{ data: null, error: null }`. `error()` returning non-null makes every read of
 * the table answer `{ data: null, error }`. `errorOnCall: { call, error }` fails
 * only the Nth execution (1-based) of that table, which is how a mid-read page
 * failure is staged.
 *
 * `calls` holds one record per execution, so a test can assert a select string or
 * a tenant filter on EVERY page of a paginated read. Referenced orders appear in
 * `order` as `["<referencedTable>.<column>", ascending]`; a referenced limit in
 * `referencedLimits`. The `or` filter is logged as `["or", "", "<filter string>"]`
 * and a negation as `["not.<op>", column, value]`.
 */

type Row = Record<string, unknown>;

export interface PostgrestTableSeed {
  rows: Row[] | (() => Row[] | null | undefined);
  /** Non-null makes every read of the table answer `{ data: null, error }`. */
  error?: () => unknown;
  /** Fails only the Nth execution (1-based) of the table. */
  errorOnCall?: { call: number; error: unknown };
}

export type PostgrestFilter = [op: string, column: string, value: unknown];

export interface PostgrestCall {
  table: string;
  kind: "select" | "delete";
  select: string | null;
  filters: PostgrestFilter[];
  order: [column: string, ascending: boolean][];
  range: [from: number, to: number] | null;
  limit: number | null;
  referencedLimits: [referencedTable: string, count: number][];
  count: "exact" | "planned" | "estimated" | null;
  head: boolean;
  /** Rows in the answered `data` (0 when `data` is null). */
  returned: number;
}

export interface PostgrestResponse<R extends object = Row> {
  data: R[] | null;
  error: unknown;
  count: number | null;
}

type CountMode = "exact" | "planned" | "estimated";

/** SQL-flavoured comparison: null never compares; numbers numeric; strings by `<`. */
function compare(a: unknown, b: unknown): number | null {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function likeToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped.replace(/%/g, ".*").replace(/_/g, ".")}$`);
}

/** Does `row[column] <op> value` hold? An unknown op is a test bug: throw. */
function matches(op: string, row: Row, column: string, value: unknown): boolean {
  const cell = row[column];
  switch (op) {
    case "eq":
      return cell === value;
    case "neq":
      return cell !== null && cell !== undefined && cell !== value;
    case "gt": {
      const c = compare(cell, value);
      return c !== null && c > 0;
    }
    case "gte": {
      const c = compare(cell, value);
      return c !== null && c >= 0;
    }
    case "lt": {
      const c = compare(cell, value);
      return c !== null && c < 0;
    }
    case "lte": {
      const c = compare(cell, value);
      return c !== null && c <= 0;
    }
    case "in":
      return Array.isArray(value) && cell !== null && cell !== undefined && value.includes(cell);
    case "is":
      return value === null ? cell === null || cell === undefined : cell === value;
    case "like":
      return typeof cell === "string" && likeToRegExp(String(value)).test(cell);
    default:
      throw new Error(`postgrest-pages: unsupported filter operator "${op}"`);
  }
}

function sortRows(rows: Row[], allOrder: [string, boolean][]): Row[] {
  // Referenced-table orders (dotted names) are recorded, never applied.
  const order = allOrder.filter(([column]) => !column.includes("."));
  if (order.length === 0) return rows;
  // Array.prototype.sort is stable; compare key by key, first key most significant.
  return [...rows].sort((a, b) => {
    for (const [column, ascending] of order) {
      const x = a[column];
      const y = b[column];
      const xNull = x === null || x === undefined;
      const yNull = y === null || y === undefined;
      let c: number;
      if (xNull || yNull) c = xNull === yNull ? 0 : xNull ? -1 : 1;
      else c = compare(x, y) as number;
      if (c !== 0) return ascending ? c : -c;
    }
    return 0;
  });
}

interface BuilderState {
  table: string;
  kind: "select" | "delete";
  select: string | null;
  returning: boolean;
  countMode: CountMode | null;
  head: boolean;
  filters: PostgrestFilter[];
  order: [string, boolean][];
  range: [number, number] | null;
  limit: number | null;
  referencedLimits: [string, number][];
}

class PostgrestPagesBuilder<R extends object = Row> implements PromiseLike<PostgrestResponse<R>> {
  private kind: "select" | "delete" = "select";
  private selectCols: string | null = null;
  private returning = false;
  private countMode: CountMode | null = null;
  private head = false;
  private filters: PostgrestFilter[] = [];
  private orders: [string, boolean][] = [];
  private range_: [number, number] | null = null;
  private limit_: number | null = null;
  private referencedLimits: [string, number][] = [];

  constructor(
    private readonly table: string,
    private readonly run: (state: BuilderState) => PostgrestResponse,
  ) {}

  select(cols?: string, opts?: { count?: CountMode; head?: boolean }): this {
    this.selectCols = cols ?? "*";
    if (this.kind === "delete") {
      // `delete().select(...)` asks for the RETURNING body.
      this.returning = true;
    } else {
      this.countMode = opts?.count ?? null;
      this.head = opts?.head ?? false;
    }
    return this;
  }

  delete(opts?: { count?: CountMode }): this {
    this.kind = "delete";
    this.countMode = opts?.count ?? null;
    return this;
  }

  returns(): this {
    return this;
  }

  private filter(op: string, column: string, value: unknown): this {
    this.filters.push([op, column, value]);
    return this;
  }

  eq(column: string, value: unknown): this {
    return this.filter("eq", column, value);
  }
  neq(column: string, value: unknown): this {
    return this.filter("neq", column, value);
  }
  gt(column: string, value: unknown): this {
    return this.filter("gt", column, value);
  }
  gte(column: string, value: unknown): this {
    return this.filter("gte", column, value);
  }
  lt(column: string, value: unknown): this {
    return this.filter("lt", column, value);
  }
  lte(column: string, value: unknown): this {
    return this.filter("lte", column, value);
  }
  in(column: string, values: unknown[]): this {
    return this.filter("in", column, values);
  }
  is(column: string, value: unknown): this {
    return this.filter("is", column, value);
  }
  not(column: string, op: string, value: unknown): this {
    return this.filter(`not.${op}`, column, value);
  }
  like(column: string, pattern: string): this {
    return this.filter("like", column, pattern);
  }
  or(filter: string): this {
    return this.filter("or", "", filter);
  }

  order(
    column: string,
    opts?: { ascending?: boolean; referencedTable?: string },
  ): this {
    const ascending = opts?.ascending ?? true;
    // A referenced order is recorded under a dotted name and never applied.
    this.orders.push([
      opts?.referencedTable ? `${opts.referencedTable}.${column}` : column,
      ascending,
    ]);
    return this;
  }

  limit(count: number, opts?: { referencedTable?: string }): this {
    if (opts?.referencedTable) {
      this.referencedLimits.push([opts.referencedTable, count]);
    } else {
      this.limit_ = count;
    }
    return this;
  }

  range(from: number, to: number): this {
    this.range_ = [from, to];
    return this;
  }

  then<TResult1 = PostgrestResponse<R>, TResult2 = never>(
    onfulfilled?: ((value: PostgrestResponse<R>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    // The seeded rows are the caller's `R`; the double cannot check that, the test names it.
    return new Promise<PostgrestResponse<R>>((resolve) =>
      resolve(this.run(this.snapshot()) as PostgrestResponse<R>),
    ).then(onfulfilled, onrejected);
  }

  private snapshot(): BuilderState {
    return {
      table: this.table,
      kind: this.kind,
      select: this.selectCols,
      returning: this.returning,
      countMode: this.countMode,
      head: this.head,
      filters: this.filters,
      order: this.orders,
      range: this.range_,
      limit: this.limit_,
      referencedLimits: this.referencedLimits,
    };
  }
}

export type PostgrestPagesBuilderType<R extends object = Row> = PostgrestPagesBuilder<R>;

/**
 * Build the double. `client.from(table)` returns a thenable builder; `calls` is
 * the per-execution log. See the module comment for the contract.
 */
export function createPostgrestPages(opts: {
  tables: Record<string, PostgrestTableSeed>;
  maxRows?: number;
}): {
  client: { from<R extends object = Row>(table: string): PostgrestPagesBuilderType<R> };
  calls: PostgrestCall[];
} {
  const calls: PostgrestCall[] = [];
  const executions: Record<string, number> = {};

  function execute(s: BuilderState): PostgrestResponse {
    executions[s.table] = (executions[s.table] ?? 0) + 1;
    const seed = opts.tables[s.table];

    const record = (data: Row[] | null): void => {
      calls.push({
        table: s.table,
        kind: s.kind,
        select: s.select,
        filters: [...s.filters],
        order: [...s.order],
        range: s.range,
        limit: s.limit,
        referencedLimits: [...s.referencedLimits],
        count: s.countMode,
        head: s.head,
        returned: data === null ? 0 : data.length,
      });
    };
    const answer = (data: Row[] | null, error: unknown, count: number | null) => {
      record(data);
      return { data, error, count };
    };

    const seededError = seed?.error?.();
    if (seededError !== null && seededError !== undefined) {
      return answer(null, seededError, null);
    }
    if (seed?.errorOnCall && seed.errorOnCall.call === executions[s.table]) {
      return answer(null, seed.errorOnCall.error, null);
    }

    const seededRows = seed === undefined ? [] : typeof seed.rows === "function" ? seed.rows() : seed.rows;
    if (seededRows === null || seededRows === undefined) return answer(null, null, null);

    // 1. filter (plain columns only; dotted columns, `or`, referenced tables are recorded).
    const matched = seededRows.filter((row) =>
      s.filters.every(([op, column, value]) => {
        if (op === "or" || column.includes(".")) return true;
        if (op.startsWith("not.")) {
          const inner = op.slice(4);
          // NOT of an `is` test is a plain negation; any other op keeps SQL null semantics.
          const hit = matches(inner, row, column, value);
          if (inner === "is") return !hit;
          const cell = row[column];
          return cell !== null && cell !== undefined && !hit;
        }
        return matches(op, row, column, value);
      }),
    );
    const count = s.countMode === null ? null : matched.length;

    if (s.kind === "delete") {
      // The DELETE itself is not capped: every matched row leaves the seed.
      if (Array.isArray(seededRows)) {
        const gone = new Set(matched);
        const kept = seededRows.filter((row) => !gone.has(row));
        seededRows.length = 0;
        for (const row of kept) seededRows.push(row);
      }
      if (!s.returning) return answer(null, null, count);
    }

    // 2. sort, 3. range slice (inclusive end), 4. ceiling min(limit, maxRows).
    let data = sortRows(matched, s.order);
    if (s.range !== null) data = data.slice(s.range[0], s.range[1] + 1);
    const ceilings = [s.limit, opts.maxRows].filter((n): n is number => n !== null && n !== undefined);
    if (ceilings.length > 0) data = data.slice(0, Math.min(...ceilings));

    if (s.kind === "select" && s.head) return answer(null, null, count);
    return answer(data.map((row) => ({ ...row })), null, count);
  }

  return {
    client: { from: <R extends object = Row>(table: string) => new PostgrestPagesBuilder<R>(table, execute) },
    calls,
  };
}
