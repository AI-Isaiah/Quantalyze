import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { apiKeyLabelById } from "@/lib/api-key-label";
import { buildStrategyRows, type StrategyRow } from "@/lib/aum-breakdown";
import { CONNECTED_KEY_FALLBACK_NAME } from "../../lib/scenario-adapter";
import type { RiskWidgetData } from "./widget-data";

/**
 * Phase 169.4-01 (SC2): the ONE place the Allocations Risk tab maps the
 * allocator's book onto the risk widgets.
 *
 * Every risk widget reads `compositeReturns` first and falls back to
 * `buildCompositeReturns(strategies)`, the legacy portfolio-strategies set. On
 * a key-connected book that set is empty or zero-weighted, so VaR read
 * "Insufficient return data" while the Overview charted the book (169 RESEARCH
 * root cause G). This adapter sets `compositeReturns` to the book's own daily
 * returns (`equityDailyReturns`, the series the Overview's factsheet is built
 * from), as they come: no reweighting, no reordering.
 *
 * It also replaces `strategies` with the per-key set the Scenario runs over
 * (see `perKeyStrategies`), so the correlation matrix
 * describes the same keys the Scenario does, and drops the precomputed
 * `analytics.correlation_matrix`, which was computed over the legacy set and
 * would otherwise win over the per-key computation in CorrelationMatrix.
 *
 * It returns the WHOLE payload and overrides only the fields it owns
 * (`compositeReturns`, `strategies`, `analytics.correlation_matrix`,
 * `soleStrategy`), so every other field a widget
 * reads (169.4-02's BTC series among them) passes through unchanged. Call it only when
 * `equityHistoryState` is "ready": while the history is rebuilding
 * `equityDailyReturns` is `[]` by contract, and the Risk tab shows the
 * rebuilding panel instead of any widget.
 */
export type BookRiskInput = Omit<
  MyAllocationDashboardPayload,
  "strategies" | "analytics"
> & {
  strategies: RiskWidgetData["strategies"];
  analytics: Omit<NonNullable<MyAllocationDashboardPayload["analytics"]>, "correlation_matrix"> | null;
  compositeReturns: MyAllocationDashboardPayload["equityDailyReturns"];
  /**
   * True only when the allocation provably holds one strategy: one row, or, with the
   * capital levels unknown, an account with one key.
   */
  soleStrategy: boolean;
};

export function bookRiskInput(payload: MyAllocationDashboardPayload): BookRiskInput {
  // The rows of "AUM by strategy": the keys that hold capital in the allocation.
  const rows = buildStrategyRows(
    payload.keyTerminals ?? null,
    payload.unpricedNativeAccounts ?? [],
    apiKeyLabelById(payload.apiKeys ?? []),
  );
  return {
    ...payload,
    strategies: perKeyStrategies(payload, rows),
    analytics: withoutPrecomputedCorrelation(payload.analytics),
    compositeReturns: payload.equityDailyReturns ?? [],
    soleStrategy: (rows ?? payload.apiKeys ?? []).length === 1,
  };
}

/**
 * One widget `strategies` entry per connected key, built by the Scenario's
 * rules (ScenarioComposer `perKeyAdapterOutput` +
 * `buildPerKeyStrategyForBuilderSet`):
 * - with the capital levels known, exactly the keys in `rows` (293 UI-SPEC S7): a
 *   key with returns and no capital in the allocation is not in the matrix;
 * - with them unknown, the keys eligible for the allocation;
 * - a key with an empty series is skipped;
 * - named by `apiKeyLabelById`, falling back to the Scenario's neutral
 *   `CONNECTED_KEY_FALLBACK_NAME`, never the raw id;
 * - weighted by the key's capital, the USD level the daily compose stored for it
 *   (`keyTerminals`, Phase 293 EXPO-03). A key without one has a null weight,
 *   never 0 and never its holdings: a key can hold capital and report no holdings
 *   rows (Deribit).
 */
function perKeyStrategies(
  payload: MyAllocationDashboardPayload,
  rows: StrategyRow[] | null,
): RiskWidgetData["strategies"] {
  const labels = apiKeyLabelById(payload.apiKeys ?? []);
  const capital = new Map((rows ?? []).map((r) => [r.apiKeyId, r.capitalUsd]));
  const eligible = new Set(payload.allocatorEligibleApiKeyIds ?? []);
  const out: RiskWidgetData["strategies"] = [];
  for (const [keyId, returns] of Object.entries(
    payload.perKeyReturnsByApiKeyId ?? {},
  )) {
    if (rows ? !capital.has(keyId) : !eligible.has(keyId)) continue;
    if (!returns || returns.length === 0) continue;
    const name = labels.get(keyId) ?? CONNECTED_KEY_FALLBACK_NAME;
    out.push({
      strategy_id: keyId,
      alias: name,
      current_weight: capital.get(keyId) ?? null,
      strategy: {
        id: keyId,
        name,
        strategy_analytics: { daily_returns: returns },
      },
    });
  }
  return out;
}

function withoutPrecomputedCorrelation(
  analytics: MyAllocationDashboardPayload["analytics"],
): BookRiskInput["analytics"] {
  if (!analytics) return null;
  const { correlation_matrix: _legacySet, ...rest } = analytics;
  return rest;
}
