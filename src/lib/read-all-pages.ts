/**
 * Phase 277 PAGINATE — read EVERY row of a filtered PostgREST select, however
 * many there are. The one shared TS pagination helper (DEBT-04).
 *
 * THE DEFECT THIS EXISTS FOR. PostgREST caps every response at `max_rows`
 * (1000 on the hosted project; `supabase/config.toml` sets the same for the
 * local stack) whatever `.limit()` the client asks for, and it answers HTTP 200
 * with `error: null` and a PARTIAL body. A read with no bound therefore returns
 * the first 1000 rows of its filtered set and silently drops the rest, once the
 * set grows past 1000. Nothing in the response says so.
 *
 * TWO READERS, ONE LOOP DISCIPLINE.
 *   - `readAllPages` (KEYSET, the default): every page after the first asks for
 *     `key > <the largest key already read>`, ordered by that key ascending.
 *     Use it for catalogues, sweeps and anything written while it is read: a
 *     row inserted or deleted behind the cursor cannot shift a later page.
 *   - `readAllRanges` (OFFSET): the caller's own total order plus `.range()`.
 *     For point-in-time exports and reads whose downstream logic depends on a
 *     non-key server order, or whose select does not carry its key. Offset
 *     paging can REPEAT or SKIP a row if rows are inserted or deleted ahead of
 *     the cursor between two pages, so it is for those cases only.
 *   Both:
 *   - stop on an EMPTY page, never on a short one. A server cap below
 *     `pageSize` makes every page short, and stopping on a short page would be
 *     the very truncation this module removes. The offset reader advances by
 *     the number of rows a page ACTUALLY returned for the same reason.
 *   - treat a failed page, a page answering neither data nor an error, and the
 *     `maxPages` ceiling as ERRORS. A prefix of the rows is never returned as
 *     if it were the whole.
 *   - with `maxRows`, read one row past the cap, return the first `maxRows`
 *     rows and report `truncated: true`. At exactly `maxRows` rows the answer is
 *     `truncated: false`. The caller must read the flag; it is never hidden.
 *
 * THE CALLER'S PAGE FACTORY BUILDS A FRESH CHAIN FROM `.from(...)` ON EVERY
 * CALL. postgrest-js builders mutate their URL in place and return `this`
 * (`eq(column, value) { this.url.searchParams.append(...); return this; }` in
 * `@supabase/postgrest-js`), so a builder reused across pages accumulates one
 * `gt` filter per page and the second page asks for the wrong rows. Never hoist
 * the builder out of the factory.
 *
 *   readAllPages({
 *     label: "strategies",
 *     keyOf: (row) => row.id,
 *     fetchPage: (after, pageSize) => {
 *       let q = supabase.from("strategies").select("id, name").eq("tenant", t);
 *       if (after !== null) q = q.gt("id", after);
 *       return q.order("id", { ascending: true }).limit(pageSize);
 *     },
 *   });
 *
 *   readAllRanges({
 *     label: "audit_log",
 *     fetchRange: (from, to) =>
 *       supabase.from("audit_log").select("action").eq("tenant", t)
 *         .order("created_at", { ascending: false }).order("id", { ascending: false })
 *         .range(from, to),
 *   });
 *
 * KEYS (keyset reader). Keys must strictly increase across the WHOLE read. uuid
 * strings compare in JS string order, which equals PostgreSQL uuid order for the
 * canonical lowercase form; the helper asserts the increase and fails loud when a
 * key repeats, goes backwards, changes type, or is neither a string nor a finite
 * number (the server ignored the cursor or the key was not selected).
 *
 * The result is error-AS-VALUE (`{ data, error }`), the shape a supabase-js
 * builder resolves to, so a caller's existing read-failure path handles a
 * truncation exactly as it handles a PostgREST error. NOTHING HERE LOGS: callers
 * log and map the error to their own stable envelope (the `drain-by-id.ts` rule).
 * It does not import `server-only`: browser, server and admin clients alike.
 */

/** One request's worth of rows. Matches PostgREST's own cap. */
export const READ_ALL_PAGE_SIZE = 1000;

/** Default ceiling on requests per read: 100 pages of 1000 rows. */
export const READ_ALL_MAX_PAGES = 100;

export type PageKey = string | number;

export type PageResponse<Row> = PromiseLike<{
  data: Row[] | null;
  error: unknown;
}>;

export type ReadAllResult<Row> =
  | { data: Row[]; error: null; truncated: boolean }
  | { data: null; error: { message: string; cause?: unknown } };

interface CommonOptions {
  /** Names the read in an error message (e.g. the table). */
  label: string;
  pageSize?: number;
  /**
   * Ceiling on requests. Default `READ_ALL_MAX_PAGES`; with `maxRows`,
   * `max(READ_ALL_MAX_PAGES, ceil(maxRows / pageSize) + 1)`.
   */
  maxPages?: number;
  /**
   * Stop after one row past this many; return the first `maxRows` rows and
   * `truncated: true` when more exist.
   */
  maxRows?: number;
}

export interface ReadAllPagesOptions<Row> extends CommonOptions {
  /** The row's keyset key. Must strictly increase across the whole read. */
  keyOf: (row: Row) => PageKey;
  /**
   * Build ONE page from a fresh `.from(...)`: the caller's filters, then
   * `.gt(<key>, after)` when `after` is not null, then
   * `.order(<key>, { ascending: true })` and `.limit(pageSize)`.
   */
  fetchPage: (after: PageKey | null, pageSize: number) => PageResponse<Row>;
}

export interface ReadAllRangesOptions<Row> extends CommonOptions {
  /**
   * Build ONE page from a fresh `.from(...)`: the caller's filters, its TOTAL
   * order (the order column(s) plus a unique tiebreak such as `id`), then
   * `.range(from, to)`.
   */
  fetchRange: (from: number, to: number) => PageResponse<Row>;
}

function errorMessage(error: unknown): string {
  return typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof (error as { message: unknown }).message === "string"
    ? (error as { message: string }).message
    : String(error);
}

/**
 * The loop both readers share: fetch, fail on an error or a null body, stop on
 * an empty page, enforce the ceilings. Only the cursor step differs, so it is
 * injected as `advance` (return a message to fail the read, nothing to go on).
 */
async function readLoop<Row, Cursor>(
  opts: CommonOptions,
  initial: Cursor,
  fetchOne: (cursor: Cursor, pageSize: number) => PageResponse<Row>,
  advance: (cursor: Cursor, data: Row[]) => { cursor: Cursor } | { fail: string },
): Promise<ReadAllResult<Row>> {
  const { label, maxRows } = opts;
  const pageSize = opts.pageSize ?? READ_ALL_PAGE_SIZE;
  const maxPages =
    opts.maxPages ??
    (maxRows === undefined
      ? READ_ALL_MAX_PAGES
      : Math.max(READ_ALL_MAX_PAGES, Math.ceil(maxRows / pageSize) + 1));
  const fail = (message: string, cause?: unknown): ReadAllResult<Row> => ({
    data: null,
    error: { message: `${label}: ${message}`, cause },
  });

  const rows: Row[] = [];
  let cursor = initial;

  for (let page = 0; ; page += 1) {
    if (page >= maxPages) {
      return fail(
        `read exceeded ${maxPages} pages of ${pageSize} rows without an empty page`,
      );
    }
    const { data, error } = await fetchOne(cursor, pageSize);
    if (error) {
      return fail(`page ${page + 1} failed: ${errorMessage(error)}`, error);
    }
    if (data == null) {
      return fail(`page ${page + 1} returned no data and no error`);
    }
    if (data.length === 0) break;

    const step = advance(cursor, data);
    if ("fail" in step) return fail(`page ${page + 1} ${step.fail}`);
    cursor = step.cursor;

    for (const row of data) rows.push(row);
    if (maxRows !== undefined && rows.length > maxRows) {
      return { data: rows.slice(0, maxRows), error: null, truncated: true };
    }
  }

  return { data: rows, error: null, truncated: false };
}

/** Keyset reader. See the module comment. */
export async function readAllPages<Row>(
  opts: ReadAllPagesOptions<Row>,
): Promise<ReadAllResult<Row>> {
  return readLoop<Row, PageKey | null>(
    opts,
    null,
    opts.fetchPage,
    (after, data) => {
      let last = after;
      for (const row of data) {
        const key = opts.keyOf(row);
        if (
          (typeof key !== "string" && typeof key !== "number") ||
          (typeof key === "number" && !Number.isFinite(key))
        ) {
          return { fail: "returned a row without a string or finite-number key" };
        }
        if (last !== null) {
          if (typeof key !== typeof last) {
            return {
              fail: `returned a ${typeof key} key after a ${typeof last} key`,
            };
          }
          if (!(key > last)) {
            return {
              fail: `returned key ${String(key)}, not strictly after ${String(last)}`,
            };
          }
        }
        last = key;
      }
      return { cursor: last };
    },
  );
}

/** Offset reader. See the module comment. */
export async function readAllRanges<Row>(
  opts: ReadAllRangesOptions<Row>,
): Promise<ReadAllResult<Row>> {
  return readLoop<Row, number>(
    opts,
    0,
    (from, pageSize) => opts.fetchRange(from, from + pageSize - 1),
    // Advance by the rows the page ACTUALLY returned, never by `pageSize`.
    (from, data) => ({ cursor: from + data.length }),
  );
}
