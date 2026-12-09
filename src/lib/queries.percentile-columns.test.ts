import { describe, it, expect, vi, beforeEach } from "vitest";
import { createPostgrestPages } from "@/test/helpers/postgrest-pages";

/**
 * Phase 166 (D-12 / D-18) — BYTE PIN on the KPI projection the two percentile
 * callers send to PostgREST.
 *
 * Phase 159 D-03 froze these bytes: `getPercentiles` (both branches) and
 * `getOwnRowPercentiles` must project exactly the seven KPI columns, in this
 * order, comma-space separated, followed by the RANK-01 gate column. Until
 * Phase 166 that rule was prose only. The list is now DERIVED from
 * `PERCENTILE_METRICS` (percentile-core.ts), so a reorder, a rename or a
 * changed separator there would silently change the projection, and with it
 * which rows rank. This pin is what makes that visible.
 *
 * ⛔ The expected string below is written out BY HAND and must stay that way.
 * Recomputing it from `PERCENTILE_METRICS` would make the pin agree with
 * whatever the source says, so it could never fail.
 *
 * 2026-11-07, Phase 194 plan 18 (D-11 as superseded by D-15) - THE PIN MOVED, on purpose.
 * The KPI list is still the first seven columns, byte for byte, and the gate column is
 * still the eighth. What changed is what follows them: the four scalar record aliases
 * (first and last return date, headline start, observation count) that let the scorer
 * judge each row's TOTAL record, and the strategy's own `asset_class` beside `id`. They
 * ride ALONGSIDE the KPI list (`PERCENTILE_SPAN_COLUMNS`), never inside
 * `PERCENTILE_METRICS`, because the scorer ranks every member of that array. No series
 * array or flags blob is projected: a `returns_series`, `data_quality_flags` or
 * `metrics_json` WITHOUT a `->` path would be a leak (T-194-35) and is asserted absent
 * below.
 *
 * 2026-11-25, Phase 252 plan 04 (revision round 1, W5) - THE PIN MOVED AGAIN, on purpose. The KPI
 * list, the gate column and the four span aliases are byte for byte what they were. The six
 * aliases appended after them (`PERCENTILE_WITHHOLD_COLUMNS`) are the generation inputs the
 * options-book skip needs to judge the reason on the SAME flags generation as the list shaper:
 * `computed_at`, the success marker and its last-success twin, the snapshot's `computed_at`, and
 * the live and snapshot reasons. All scalar text or instant paths; none is a KPI, so none enters
 * `PERCENTILE_METRICS`.
 */
const PINNED_KPI_PROJECTION =
  "strategy_analytics (cagr, sharpe, sortino, calmar, max_drawdown, volatility, cumulative_return, computation_status, series_start:returns_series->0->>date, series_end:returns_series->-1->>date, headline_since:data_quality_flags->>headline_since, record_observations:metrics_json->record_observations, computed_at, cumulative_method:data_quality_flags->>cumulative_method, last_success_cumulative_method:data_quality_flags->last_success_snapshot->flags->>cumulative_method, last_success_computed_at:data_quality_flags->last_success_snapshot->>computed_at, mtm_gated_reason:data_quality_flags->>mtm_gated_reason, last_success_mtm_gated_reason:data_quality_flags->last_success_snapshot->flags->>mtm_gated_reason)";

// Phase 277 PAGINATE (DEBT-04): the percentile reads are paged, so the pin must hold on EVERY page,
// not once. The client is the cap-honouring double (`createPostgrestPages`) seeded with 2500
// published rows, which makes each read take four requests (1000, 1000, 500, then the empty page);
// the select string of each request is read back from the double's call log.
const recorded = vi.hoisted(() => ({
  pages: null as unknown as {
    client: { from: (table: string) => unknown };
    calls: { select: string | null }[];
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: (table: string) => recorded.pages.client.from(table) }),
}));

// queries.ts imports the admin client; mock it so the module loads in vitest.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({}) }),
}));

import { getPercentiles, getOwnRowPercentiles } from "./queries";

/** 2500 published rows: three data pages and the empty page that ends the read. */
const POPULATION = 2500;
const PAGES_PER_READ = 4;

beforeEach(() => {
  recorded.pages = createPostgrestPages({
    maxRows: 1000,
    tables: {
      strategies: {
        rows: () =>
          Array.from({ length: POPULATION }, (_, k) => ({
            id: `s${String(k).padStart(4, "0")}`,
            status: "published",
          })),
      },
    },
  });
});

/** The select string of every request the double has answered, in order. */
const selects = () => recorded.pages.calls.map((c) => c.select);
/** What a whole read must have sent: the one pinned string, on EVERY page. */
const everyPage = (select: string, reads = 1) => Array(PAGES_PER_READ * reads).fill(select);

describe("percentile KPI projection — byte pin (Phase 159 D-03, Phase 166 D-18)", () => {
  it("getPercentiles() without a category projects the pinned KPI list byte-for-byte, on every page", async () => {
    await getPercentiles();
    expect(selects()).toEqual(everyPage(`id, asset_class, ${PINNED_KPI_PROJECTION}`));
  });

  it("getPercentiles(slug) projects the same pinned KPI list byte-for-byte, on every page", async () => {
    await getPercentiles("some-slug");
    expect(selects()).toEqual(
      everyPage(`id, asset_class, discovery_categories!inner(slug), ${PINNED_KPI_PROJECTION}`),
    );
  });

  it("getOwnRowPercentiles() projects the same pinned KPI list byte-for-byte, on every page", async () => {
    await getOwnRowPercentiles([]);
    expect(selects()).toEqual(everyPage(`id, asset_class, ${PINNED_KPI_PROJECTION}`));
  });

  it("the six withhold generation aliases follow the four span aliases and are scalar paths (Phase 252 W5)", async () => {
    await getPercentiles();
    // Every page carries the same string, so judging the first judges them all (asserted above).
    const [select] = selects() as string[];
    const tail = select.slice(select.indexOf("record_observations:metrics_json->record_observations") + 1);
    const after = tail.slice(tail.indexOf(",") + 1).replace(/\)$/, "").split(",").map((c) => c.trim());
    expect(after).toEqual([
      "computed_at",
      "cumulative_method:data_quality_flags->>cumulative_method",
      "last_success_cumulative_method:data_quality_flags->last_success_snapshot->flags->>cumulative_method",
      "last_success_computed_at:data_quality_flags->last_success_snapshot->>computed_at",
      "mtm_gated_reason:data_quality_flags->>mtm_gated_reason",
      "last_success_mtm_gated_reason:data_quality_flags->last_success_snapshot->flags->>mtm_gated_reason",
    ]);
  });

  it("the span aliases are scalar JSON paths: no series array, flags blob or metrics blob rides along", async () => {
    await getPercentiles();
    await getPercentiles("some-slug");
    await getOwnRowPercentiles([]);
    expect(selects()).toHaveLength(3 * PAGES_PER_READ);
    for (const select of selects() as string[]) {
      // Every reference to a blob column is an aliased `->` / `->>` path, never the bare column.
      for (const blob of ["returns_series", "data_quality_flags", "metrics_json"]) {
        const bare = new RegExp(`(^|[\\s,(])${blob}(?![-\\w])`);
        expect(select, `${blob} must not be projected whole`).not.toMatch(bare);
      }
    }
  });
});
