import type { SupabaseClient } from "@supabase/supabase-js";
import { captureToSentry } from "@/lib/sentry-capture";

/**
 * Phase 297 DOLLARREAD (DOLLAR-01; 194 D-22) - the one signed-in reader of a strategy's
 * dollar figures.
 *
 * A strategy's AUM shows only to an approved allocator or the strategy's own manager. The
 * rule lives in `public.read_strategy_dollar_figures(uuid[])`, a SECURITY DEFINER function
 * that answers one row per ADMITTED id and no row otherwise. A signed-in surface that may
 * show a dollar figure reads it through this module and names no dollar-valued column in
 * its own select, because the table grant on those columns narrows later and a select that
 * names one then answers 42501 on the WHOLE read.
 *
 * ⚠️ IMPORT RULE. `src/lib/wizard/draft-query.ts` is imported as a value by a client
 * component, so this module may import nothing but the `SupabaseClient` type and
 * `captureToSentry`: no `server-only`, no `next/headers`, no client factory. It never
 * builds a client. The caller passes the cookie client of the request, so the function runs
 * as the viewer; passing an admin client would defeat the rule (the function answers a
 * service-role caller nothing, by design). `src/lib/dollar-figures.test.ts` pins the import
 * lines from source text.
 */

/**
 * Ids per rpc call. PostgREST truncates a response at `max_rows` (1000 in
 * supabase/config.toml) without an error, so a list longer than that would silently lose
 * its tail. 500 stays well under it.
 */
export const DOLLAR_FIGURES_CHUNK = 500;

/**
 * Reads `aum` for a list of strategy ids as the signed-in viewer behind `supabase`.
 *
 * Returns a Map from strategy id to its `aum` for exactly the ids the viewer is admitted
 * to. A stored null `aum` is kept as a `null` entry: "the viewer may see it and it is
 * empty" is not the same fact as "the viewer may not see it". A MISSING entry means the
 * viewer is not admitted, or the id does not exist; the function answers both the same way
 * on purpose, so neither existence nor authorisation leaks. `null` means the READ FAILED,
 * and a caller must then show no figure and no column rather than read the failure as "no
 * figure stated".
 *
 * The answer is per viewer: never cache it by strategy id, in a module map or a shared
 * cache, or one viewer's figures would be served to another.
 *
 * Never throws. Every failure logs to the console first, then reports to Sentry once per
 * call (a failure of the read, or one or more malformed rows).
 *
 * `hold` receives the `captureToSentry` promise of each report. A SERVER caller passes
 * `holdCapture` (`src/lib/hold-capture.ts`) so the capture survives a serverless cold finish;
 * this module stays free of `next/server` and a client caller passes nothing.
 */
export async function readViewerAum(
  supabase: SupabaseClient,
  strategyIds: readonly string[],
  hold?: (capture: Promise<unknown>) => void,
): Promise<Map<string, number | null> | null> {
  const aumById = new Map<string, number | null>();
  const ids = Array.from(new Set(strategyIds.filter(Boolean)));
  if (ids.length === 0) return aumById;

  const reportFailure = (message: string, err: unknown, extra?: Record<string, unknown>) => {
    console.error(`[readViewerAum] ${message}`, err);
    const capture = captureToSentry(err, {
      tags: { op: "readViewerAum" },
      ...(extra ? { extra } : {}),
      level: "error",
    });
    hold?.(capture);
  };

  try {
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += DOLLAR_FIGURES_CHUNK) {
      chunks.push(ids.slice(i, i + DOLLAR_FIGURES_CHUNK));
    }

    const answers = await Promise.all(
      chunks.map((chunk) =>
        supabase
          .rpc("read_strategy_dollar_figures", { p_strategy_ids: chunk })
          .select("strategy_id, aum"),
      ),
    );

    let returned = 0;
    let malformed = 0;
    for (const { data, error } of answers) {
      if (error) {
        reportFailure(
          "read_strategy_dollar_figures RPC failed - the page shows no dollar figure:",
          error,
        );
        return null;
      }
      if (!Array.isArray(data)) {
        reportFailure(
          "read_strategy_dollar_figures returned a payload that is not a row list - the page shows no dollar figure:",
          new Error("read_strategy_dollar_figures returned a non-array payload"),
          { payloadType: typeof data },
        );
        return null;
      }
      for (const row of data as Array<{ strategy_id?: unknown; aum?: unknown }>) {
        returned += 1;
        const { strategy_id, aum } = row ?? {};
        const aumOk = aum === null || (typeof aum === "number" && Number.isFinite(aum));
        if (typeof strategy_id !== "string" || strategy_id === "" || !aumOk) {
          malformed += 1;
          continue;
        }
        aumById.set(strategy_id, aum as number | null);
      }
    }

    if (malformed > 0) {
      reportFailure(
        "read_strategy_dollar_figures returned malformed rows - they are skipped:",
        new Error("read_strategy_dollar_figures returned malformed rows"),
        { malformed, returned },
      );
      // Every row malformed: nothing usable came back, which is a failed read, not a refusal.
      if (malformed === returned) return null;
    }
    return aumById;
  } catch (err) {
    reportFailure("read_strategy_dollar_figures threw - the page shows no dollar figure:", err);
    return null;
  }
}

/**
 * Merges the gated `aum` answer into a list of rows, for a list surface.
 *
 * ALL OR NOTHING. The AUM column, its sort and its filter show only when the gated read
 * answered for EVERY listed row. When `aumById` is `null` (the read failed) or any row's id
 * has no entry, the rows come back unchanged, with no own `aum` key, and `showAum: false`:
 * a column with some figures and some dashes would read as "stated none" for the rows the
 * viewer was simply not admitted to (285.1 D-05). An empty list with an answer is
 * `showAum: true`: there is nothing to contradict the column.
 */
export function mergeListAum<T extends { id: string; aum?: number | null }>(
  rows: readonly T[],
  aumById: ReadonlyMap<string, number | null> | null,
): { rows: T[]; showAum: boolean } {
  if (aumById === null || rows.some((r) => !aumById.has(r.id))) {
    return { rows: [...rows], showAum: false };
  }
  return {
    rows: rows.map((r) => ({ ...r, aum: aumById.get(r.id) ?? null })),
    showAum: true,
  };
}
