"use client";

import { formatRecordLength } from "@/lib/factsheet/record-length";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import { formatDay } from "@/lib/utils";
import { isNeverComputedStamp } from "@/lib/factsheet/never-computed-stamp";
import { usePayload } from "./factsheet-context";
import { useBasisSeriesView } from "./basis-context";
import { useUnitView } from "./unit-view";

/**
 * Mandate-section editorial panels.
 *
 *   - StrategyThesisPanel: editorial framing of WHAT the strategy is, derived
 *     from known strategy metadata (name, types, markets, observation window).
 *     We don't fabricate qualitative thesis prose — the boilerplate frame is
 *     factual restatement only. A future strategy-author-provided `thesis`
 *     field can replace the generated paragraph.
 *
 *   - TermsPanel: institutional terms-of-engagement summary. Pulls from known
 *     factsheet metadata only (ingest source, computed-at, observation window,
 *     sample size). Per the no-fabrication rule, real fee/lockup/redemption
 *     terms must come from the strategy registry — not synthesised here.
 *
 *   - LeverageProfilePanel: hidden until the backend ships per-trade leverage
 *     data (API-verified strategies). The panel structure is wired so the data
 *     drop-in is purely additive.
 */

export function StrategyThesisPanel() {
  const payload = usePayload();
  // 169 review WR-03 (SC5 / D-12): the record this panel describes is the
  // SELECTED basis's, the same summary "Years Observed" and the observation
  // warning read (MetricsColumn). Reading `payload.strategyMetrics` here stated
  // the cash length beside the MTM one when the MTM series is shorter. Under cash
  // the view is `payload` by reference, so the cash page is unchanged.
  const m = useBasisSeriesView(payload).strategyMetrics;
  // "Other" is a choice in the form, not a description. An underscore is a stored code's, not a reader's.
  const listed = payload.strategyTypes.filter((t) => t.toLowerCase() !== "other");
  const types = listed.length > 0 ? listed.join(" · ").replace(/_/g, " ").toLowerCase() : null;
  const markets = payload.markets.length > 0 ? payload.markets.join(" · ") : null;
  const startYr = m.start.slice(0, 4);
  const endYr = m.end.slice(0, 4);
  const observation = startYr === endYr ? startYr : `${startYr}–${endYr}`;
  // Phase 169 D-12: the record length is stated one way on the whole factsheet.
  const recordLength = formatRecordLength({ n: m.n, years: m.years });

  return (
    <section>
      <header className="mb-2 border-b border-text pb-1">
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">Strategy Thesis</h3>
      </header>
      <p className="text-fixed-12 leading-relaxed text-text-2">
        <em className="font-serif text-text-primary not-italic font-medium">{payload.strategyName}</em>
        {" "}{types ? <>operates as {/^[aeiou]/.test(types) ? "an" : "a"} {types} strategy</> : <>is a strategy</>}
        {markets ? <> across {markets.toLowerCase()}.</> : <>.</>}{" "}
        Performance is computed from the strategy&apos;s daily-return series over the {observation} observation window
        ({recordLength.text}).
        Each comparator&apos;s return is taken over the strategy&apos;s own intervals from the comparator&apos;s own closes,
        and is not measured past its last close.
      </p>
      <p className="mt-2 text-caption text-text-muted">
        This summary is derived only from the strategy&apos;s returns and its listed types and markets.
      </p>
    </section>
  );
}

const RISK_FREE_RATE = "0%";

const returnsMethod = (payload: FactsheetPayload) =>
  payload.cumulativeMethod === "arithmetic"
    ? "Returns are added up, not compounded, and shown in percent"
    : "Returns are compounded and shown in percent";

/**
 * What a client's own book and a scenario show in place of Terms: how the figures are made, and
 * nothing about an offer. A scenario is computed on screen and has no compute date, so no date line.
 */
export function MethodPanel() {
  const payload = usePayload();
  return (
    <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-fixed-11">
      {!isNeverComputedStamp(payload.computedAt) && <Term label="Computed">{formatDay(payload.computedAt)}</Term>}
      <Term label="Risk-free rate">{RISK_FREE_RATE}</Term>
      <Term label="Returns">{returnsMethod(payload)}</Term>
    </dl>
  );
}

export function TermsPanel({ variant = "full" }: { variant?: "full" | "document" }) {
  // Phase 196 (D-04, UI-SPEC "Empty sections"): `"document"` drops the observation start and
  // end (Start Date and End Date live in the Main metrics table) and the whole Fees &
  // Subscription block, whose seven rows are all the same placeholder; the offering memorandum
  // sentence stays. `"full"` (the allocator mounts) is unchanged.
  const documentVariant = variant === "document";
  const payload = usePayload();
  // 164.6.6.2.1 review CR-02: the data source and the live/backtest framing are
  // facts about the STRATEGY, not about the unit on screen (D-19 keeps the masthead
  // on the native payload for the same reason). In the USD view `payload` is the
  // converted payload: its trust tier is null as built and its series starts at
  // least one native date later, so reading either off it printed "—" for an
  // API-verified strategy and could mark a live record as backtest. Outside a
  // UnitViewProvider (the composer, /strategy/[id]/v2) `payload` is already native.
  const native = useUnitView()?.nativePayload ?? payload;
  // 169 review WR-03: the observation window and Sample size describe the
  // selected basis's record, as the thesis above and "Years Observed" do.
  const m = useBasisSeriesView(payload).strategyMetrics;
  const tier = native.trustTier;
  const tierLabel =
    tier === "api_verified" ? "API-verified" :
    tier === "csv_uploaded" ? "CSV-uploaded (verification pending)" :
    tier === "self_reported" ? "Self-reported" :
    "—";
  // F-11 (the one date helper): every Terms day prints through `formatDay` at its print
  // position. `recordStart`, `declaredStart` and `obsStart` below stay ISO values because the
  // backtest-gap comparison reads them.
  // A never-computed row has no compute date: the null dash, not the epoch sentinel's day (238 FACT-03).
  const computed = formatDay(isNeverComputedStamp(payload.computedAt) ? null : payload.computedAt);
  const start = formatDay(m.start);
  const end = formatDay(m.end);

  // Inception / live-date separator: if the strategy declares a start_date
  // BEFORE the observation window starts, the gap is implicitly backtest —
  // flag it so allocators know which portion is paper vs live.
  // 169 review round 2, SFH R2-1: the comparison and the start it names are the
  // CASH record's (`payload.strategyMetrics`), the record the declared live date
  // describes. They are a fact about the strategy, not about the basis on screen:
  // read from the selected basis, an MTM series that starts later made a live
  // record read "backtest" under the MTM toggle. The length Terms below stay on
  // the selected basis (WR-03).
  // CR-02: and, for the same reason, the NATIVE unit's cash record, never the
  // USD series' later start.
  const recordStart = native.strategyMetrics.start;
  const declaredStart = native.startDate ? new Date(native.startDate) : null;
  const obsStart = new Date(recordStart);
  const hasBacktestGap =
    declaredStart && !Number.isNaN(declaredStart.getTime())
      ? declaredStart.getTime() < obsStart.getTime() - 86_400_000
      : false;
  // If declared start is AFTER observation start, the early observation period
  // is paper (backtest). If declared start equals observation start, it's all live.

  return (
    <section>
      <header className="mb-2 border-b border-text pb-1">
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">Terms</h3>
      </header>
      <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-fixed-11">
        <Term label="Data source">{tierLabel}</Term>
        {native.startDate && (
          <Term label="Live since">
            {formatDay(native.startDate)}
            {hasBacktestGap && (
              <span className="ml-2 text-caption" style={{ color: "var(--color-warning, #B45309)" }}>
                — observation window starts {formatDay(recordStart)}; portion before live date is backtest
              </span>
            )}
          </Term>
        )}
        {/* Phase 196 plan 16 (LEAN-02): the tear sheet printed the declared benchmark in its
            Allocation Terms. A declared value only, shown verbatim: the tear sheet's fallback to
            "BTC" for an undeclared one stated a value nobody declared, so it is not carried. */}
        {typeof native.benchmark === "string" && native.benchmark.trim() !== "" && (
          <Term label="Benchmark">{native.benchmark}</Term>
        )}
        {!documentVariant && <Term label="Observation start">{start}</Term>}
        {!documentVariant && <Term label="Observation end">{end}</Term>}
        {/* Phase 169 D-12: the same record-length statement as the thesis above. */}
        <Term label="Sample size">{formatRecordLength({ n: m.n, years: m.years }).text}</Term>
        <Term label="Risk-free rate">{RISK_FREE_RATE}</Term>
        <Term label="Bench frequency">Daily close, over each strategy interval</Term>
        <Term label="Factsheet computed">{computed}</Term>
        <Term label="Currency basis">
          {returnsMethod(payload)}
        </Term>
      </dl>

      {!documentVariant && (
        <>
          {/* Fees / commercial terms slot. Each row states that the terms come from
              the manager on request, rather than fabricating a figure. */}
          <h4 className="mt-4 mb-2 text-fixed-10 font-semibold uppercase tracking-[0.18em] text-text-muted border-b border-border/60 pb-1">
            Fees & Subscription
          </h4>
          <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-fixed-11">
            <Term label="Management fee">— on request</Term>
            <Term label="Performance fee">— on request</Term>
            <Term label="High-water mark">— on request</Term>
            <Term label="Lockup">— on request</Term>
            <Term label="Subscription">— on request</Term>
            <Term label="Redemption">— on request</Term>
            <Term label="Notice period">— on request</Term>
          </dl>
        </>
      )}

      <p className="mt-2 text-caption text-text-muted">
        Allocators should request the full fund offering memorandum directly from the manager before subscribing.
      </p>
    </section>
  );
}

/**
 * ConstituentMandatePanel (Phase 42, PEER-04) — per-constituent mandate chips
 * for the scenario BLEND.
 *
 * Renders ONLY for the scenario blend: it reads the csv-only `scenarioMandate`
 * carve-out (narrowed on `ingestSource === "csv"`, mirroring the B6 discriminated-
 * union discipline) and returns null on every non-scenario factsheet (the real
 * route is byte-identical — the carve-out key is omitted there). One sub-block
 * per constituent with chips for the genuinely-available `strategy_types` +
 * `markets` + the per-constituent `leverage`. NO fabricated aggregate mandate.
 *
 * HONEST-EMPTY (PEER-04):
 *   - Per constituent: when a constituent has NO strategy_types AND NO markets,
 *     its sub-block reads "no type or market listed" (the leverage chip alone is not
 *     "metadata" — it always exists at ≥ 1.0, so a types+markets-empty constituent
 *     is treated as empty per the UI-SPEC honest-empty rule).
 *   - Whole panel: when NO constituent has any types/markets, the panel body reads
 *     "No strategy type or market is listed for this blend's constituents." — the "Constituents"
 *     title still renders (the absence is itself informative).
 *
 * The interactive `MandateChipGroup` is deliberately NOT reused — it is a
 * role=checkbox control (wrong a11y for a read-only display). `Chip` here is a
 * local static span.
 */
export function ConstituentMandatePanel() {
  const payload = usePayload();
  // Scenario-only narrow: the mandate carve-out lives on the csv arm.
  const mandate =
    payload.ingestSource === "csv" ? (payload.scenarioMandate ?? null) : null;
  if (!mandate) return null;

  // Whole-panel honest-empty: no constituent carries any types OR markets.
  const anyMetadata = mandate.constituents.some(
    (c) => c.strategy_types.length > 0 || c.markets.length > 0,
  );

  return (
    <section>
      <header className="mb-2 border-b border-text pb-1">
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">Constituents</h3>
      </header>
      {anyMetadata ? (
        <div>
          {mandate.constituents.map((c, i) => {
            const hasMeta = c.strategy_types.length > 0 || c.markets.length > 0;
            return (
              <div key={`${c.name}-${i}`} className="py-2 border-b border-border/40 last:border-0">
                <p className="text-fixed-11 font-semibold text-text-primary mb-1">{c.name}</p>
                {hasMeta ? (
                  <div className="flex flex-col gap-1">
                    {c.strategy_types.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {c.strategy_types.map((t) => (
                          <Chip key={`t-${t}`}>{t}</Chip>
                        ))}
                      </div>
                    )}
                    {c.markets.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {c.markets.map((mk) => (
                          <Chip key={`m-${mk}`}>{mk}</Chip>
                        ))}
                      </div>
                    )}
                    {/* GUARD-01 (43-01) — leverage-alone is not metadata; a
                        bare "1×" chip is noise. Suppress ONLY at exactly 1×; any
                        other value — deleveraged (<1×) or levered (>1×) — is a
                        meaningful mandate signal and still renders. */}
                    {c.leverage !== 1 && (
                      <div className="flex flex-wrap gap-1">
                        <Chip>{formatLeverage(c.leverage)}×</Chip>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-caption text-text-muted">no type or market listed</p>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-caption text-text-muted">
          No strategy type or market is listed for this blend&apos;s constituents.
        </p>
      )}
    </section>
  );
}

/**
 * Read-only neutral-outline mandate chip (DESIGN.md badge ladder; UI-SPEC §2
 * verbatim). A static span — NOT the interactive MandateChipGroup.
 */
function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-sm border border-border px-2 py-0.5 text-fixed-10 font-medium uppercase tracking-[0.14em] text-text-secondary">
      {children}
    </span>
  );
}

/** Compact leverage label: integers as "2", fractions trimmed to ≤2 dp ("1.5"). */
function formatLeverage(l: number): string {
  if (!Number.isFinite(l)) return "1";
  return Number.isInteger(l) ? String(l) : String(Number(l.toFixed(2)));
}

function Term({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="font-mono text-fixed-10 uppercase tracking-[0.14em] text-text-muted self-center">{label}</dt>
      <dd className="text-text-primary tabular-nums">{children}</dd>
    </>
  );
}

/**
 * Hidden by default. When the backend ships per-trade leverage data on
 * API-verified strategies, populate `payload.leverageProfile` and this panel
 * will render: average leverage, peak leverage, % time with leverage > 2×,
 * etc. CSV-ingested strategies always stay hidden — no leverage signal in a
 * daily-return series, per the no-fabrication rule.
 */
export function LeverageProfilePanel() {
  // Wiring point — until the backend ships leverage data, render nothing.
  return null;
}
