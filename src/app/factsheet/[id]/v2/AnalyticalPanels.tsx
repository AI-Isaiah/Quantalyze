"use client";

import { usePayload } from "./factsheet-context";
import { useBasisSeriesView, useWindowedView, withheldBootstrapCI } from "./basis-context";
import { ResponsiveChartFrame, useChartWidth } from "@/components/ResponsiveChartFrame";
import { useBreakpoint } from "@/hooks/useBreakpoint";
import { useTapPin } from "@/hooks/useTapPin";
import { decimalExponent, fitBaselineY, pow10 } from "@/lib/chart-ticks";
import { intl, pct, pctSigned, ratio } from "./format";
import type { FigureState } from "@/lib/figure-gate";
import { Term } from "@/components/ui/Term";
import type { TermKey } from "@/lib/glossary";
import { useCallback, type ReactNode } from "react";

/**
 * Three analytical panels rounding out the v2 page:
 *   - StreakDistributionPanel: two side-by-side histograms (winning vs
 *     losing run length). Lives in the left/chart column.
 *   - CalmarByYearPanel: per-year stability table.
 *   - BootstrapCIPanel: 95% CIs on the three headline ratios.
 *
 * All three use real strategy data — no demo badges needed.
 *
 * Phase 47 (CHART-01a/02/03): StreakHist gets touch tap-reveal/pin via the
 * shared `useTapPin` hook — a tap reveals (and pins) the SAME value the desktop
 * per-bar `<title>` shows. Phase 313: both charts are drawn at their own width.
 */

const STREAK_INITIAL_W = 440;
const STREAK_H = 200;
const HIST_PAD = { top: 18, right: 12, bottom: 24, left: 32 };

export function StreakDistributionPanel() {
  // Phase 103 (MTM-04): consecutive-day streaks derive from the strategy's own
  // daily-return signs → follow the active basis (cash view === payload).
  const view = useBasisSeriesView(usePayload());
  const s = view.streaks;
  return (
    <figure
      className="@container flex flex-col gap-2"
      style={{ contentVisibility: "auto", containIntrinsicSize: `auto ${STREAK_H + 80}px` }}
    >
      <header>
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
          Consecutive-Day Streak Distribution
        </h3>
        <p className="text-micro text-text-muted">
          {intl(s.totalWins)} winning streaks · {intl(s.totalLosses)} losing streaks · max win
          streak {s.longestWin}d · max loss streak {s.longestLoss}d
        </p>
      </header>
      {/* Phase 52-06 / TYPE-04: single-column when the PANEL is narrow so each
          StreakHist keeps room for its bars and labels. The split now keys off the panel's OWN
          width (`@container` on the figure, `@2xl:grid-cols-2` at ≈42rem) rather
          than the viewport `sm:` breakpoint — bare inline-size @container
          (Pitfall 1). */}
      <div className="grid grid-cols-1 @2xl:grid-cols-2 gap-4 mt-2">
        <StreakHist title="Wins" data={s.winsByLength} color="var(--color-positive)" maxLen={s.maxLen} />
        <StreakHist title="Losses" data={s.lossesByLength} color="var(--color-negative)" maxLen={s.maxLen} />
      </div>
    </figure>
  );
}

/** The exact desktop `<title>` copy for a streak bar — the single value source
 *  that BOTH the desktop hover `<title>` AND the touch pinned reveal show. */
function streakLabel(i: number, c: number, maxLen: number): string {
  return `Length ${i + 1}${i + 1 === maxLen ? "+" : ""}: ${c} streak${c === 1 ? "" : "s"}`;
}

function StreakHist({ title, data, color, maxLen }: { title: string; data: number[]; color: string; maxLen: number }) {
  const isMobile = useBreakpoint() === "mobile";
  const { ref: widthRef, width } = useChartWidth(STREAK_INITIAL_W);
  const plotW = width - HIST_PAD.left - HIST_PAD.right;
  const plotH = STREAK_H - HIST_PAD.top - HIST_PAD.bottom;
  const maxCount = Math.max(1, ...data);
  const barW = plotW / maxLen;
  // Nice-rounded Y ticks: 4 evenly-spaced count levels capped to the data max.
  const yTicks = niceCountTicks(0, maxCount, 4);
  const yPx = (c: number) => HIST_PAD.top + plotH - (c / Math.max(1, yTicks[yTicks.length - 1].value || maxCount)) * plotH;

  // x-tick lengths: every other length and the last, or both ends and the middle where bars are too
  // narrow for that.
  const allLengths = Array.from({ length: maxLen }, (_, i) => i + 1);
  const xTickLengths = barW < 14
    ? allLengths.filter(n => n === 1 || n === Math.ceil(maxLen / 2) || n === maxLen)
    : allLengths.filter(n => n % 2 === 1 || n === maxLen);

  // Touch tap-reveal/pin: map the pointer x to a bar index over the plot region;
  // the hook owns slop/time/touch-only/re-tap/leave. Desktop mouse keeps its
  // native per-bar <title> hover (the hook only fires for pointerType "touch").
  const pointerToIndex = (clientX: number, _clientY: number, rect: DOMRect): number | null => {
    const vbX = ((clientX - rect.left) / rect.width) * width;
    const i = Math.floor((vbX - HIST_PAD.left) / barW);
    if (i < 0 || i >= data.length) return null;
    return i;
  };
  const { selectedIdx, setChartEl, onPointerDown, onPointerMove, onPointerUp, onPointerLeave } =
    useTapPin({ count: data.length, pointerToIndex });
  const frameRef = useCallback(
    (el: SVGSVGElement | null) => {
      setChartEl(el);
      return widthRef(el);
    },
    [setChartEl, widthRef],
  );
  const selected =
    selectedIdx != null && selectedIdx >= 0 && selectedIdx < data.length ? selectedIdx : null;

  return (
    <div>
      <p className="text-micro font-mono uppercase tracking-[0.14em] text-text-muted mb-1">{title}</p>
      <ResponsiveChartFrame
        ref={frameRef}
        width={width}
        height={STREAK_H}
        atWidth
        role="img"
        aria-label={
          isMobile
            ? `${title} streak-length distribution — tap a bar to reveal its count`
            : `${title} streak-length distribution`
        }
        style={{ touchAction: "pan-y" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
      >
        {/* Y gridlines + labels */}
        {yTicks.map(t => (
          <g key={`y-${t.value}`}>
            <line
              x1={HIST_PAD.left}
              x2={HIST_PAD.left + plotW}
              y1={yPx(t.value)}
              y2={yPx(t.value)}
              stroke="var(--color-border)"
              strokeDasharray={t.value === 0 ? undefined : "2 3"}
              strokeWidth={1}
            />
            <text
              x={HIST_PAD.left - 4}
              y={fitBaselineY(yPx(t.value) + 3, 10)}
              textAnchor="end"
              fontSize={10}
              fontFamily="var(--font-mono)"
              fill="var(--color-text-muted)"
            >
              {t.label}
            </text>
          </g>
        ))}
        {data.map((c, i) => {
          const h = HIST_PAD.top + plotH - yPx(c);
          if (h === 0) return null;
          const x = HIST_PAD.left + i * barW;
          return (
            <rect
              key={i}
              x={x + 0.5}
              y={yPx(c)}
              width={Math.max(0, barW - 1)}
              height={h}
              fill={color}
              fillOpacity={selected === i ? 1 : 0.85}
            >
              <title>{streakLabel(i, c, maxLen)}</title>
            </rect>
          );
        })}
        {/* Pointer-coarse-ONLY ≥44px tap targets: one invisible interaction
            <rect> per bar, spanning the full plot height. `hidden
            pointer-coarse:block` keeps them off pointer-fine (desktop hover via
            the bar <title> stays byte-identical) and present on touch. The
            chart is drawn in CSS px (Phase 313), so a column of 48 is 48 px on
            screen and clears the 44 px target at every width.
            The visible bar width is unchanged — this layer is geometry-only. */}
        {data.map((_, i) => {
          const colW = Math.max(barW, 48);
          const cx = HIST_PAD.left + i * barW + barW / 2;
          return (
            <rect
              key={`hit-${i}`}
              className="hidden pointer-coarse:block"
              x={cx - colW / 2}
              y={HIST_PAD.top}
              width={colW}
              height={plotH}
              fill="transparent"
            />
          );
        })}
        {/* X-axis ticks */}
        {xTickLengths.map(n => {
          const x = HIST_PAD.left + (n - 0.5) * barW;
          return (
            <g key={`tick-${n}`}>
              <line
                x1={x}
                x2={x}
                y1={HIST_PAD.top + plotH}
                y2={HIST_PAD.top + plotH + 3}
                stroke="var(--color-text-muted)"
                strokeWidth={1}
              />
              <text
                x={x}
                y={HIST_PAD.top + plotH + 14}
                textAnchor="middle"
                fontSize={10}
                fontFamily="var(--font-mono)"
                fill="var(--color-text-muted)"
              >
                {n === maxLen ? `${n}+` : n}
              </text>
            </g>
          );
        })}
        {/* Touch pinned reveal — shows the SAME copy the per-bar <title> shows
            (no new format/accent). Rendered only when a bar is tap-selected. */}
        {selected != null && (
          <g data-tap-reveal="streak" pointerEvents="none">
            <text
              x={width / 2}
              y={HIST_PAD.top - 5}
              textAnchor="middle"
              fontSize={12}
              fontFamily="var(--font-mono)"
              fontWeight={600}
              fill="var(--color-text-primary)"
            >
              {streakLabel(selected, data[selected], maxLen)}
            </text>
          </g>
        )}
      </ResponsiveChartFrame>
    </div>
  );
}

/** Integer Y-axis ticks for count data — rounds the upper bound to a nice round number. */
function niceCountTicks(lo: number, hi: number, count: number): { value: number; label: string }[] {
  if (hi <= lo) return [{ value: 0, label: "0" }];
  const rough = (hi - lo) / count;
  const mag = pow10(decimalExponent(rough));
  const norm = rough / mag;
  let nice: number;
  if (norm < 1.5) nice = 1;
  else if (norm < 3) nice = 2;
  else if (norm < 7) nice = 5;
  else nice = 10;
  const step = Math.max(1, Math.round(nice * mag));
  const ceil = Math.ceil(hi / step) * step;
  const out: { value: number; label: string }[] = [];
  for (let v = 0; v <= ceil + step * 0.001 && out.length < 8; v += step) {
    out.push({ value: v, label: String(Math.round(v)) });
  }
  return out;
}

/**
 * Phase 169.1 (D-27) — the scope note (shared with MetricsColumn, which imports it from here) a full-history panel carries while a range is
 * selected: per-calendar-year figures and the §III Style section are computed on
 * the whole record, so beside window figures they say so.
 */
export const FULL_HISTORY_NOTE = "Full history";

/** The note's data-eyebrow voice (DESIGN.md: Geist Mono, uppercase, 0.18em, muted). */
export function ScopeNote({ text }: { text: string }) {
  return (
    <span data-testid="scope-note" className="font-mono text-micro uppercase tracking-[0.18em] text-text-muted">
      {text}
    </span>
  );
}

export function CalmarByYearPanel({ withheldBody }: { withheldBody?: ReactNode }) {
  // Phase 103 (MTM-04): per-year Calmar recomputes from the strategy's own daily
  // series → follows the active basis (cash view === payload).
  const payload = usePayload();
  const view = useBasisSeriesView(payload);
  // Phase 169.1 (D-27): per-calendar-year figures stay full history; while a range
  // is selected the panel says so.
  const selected = useWindowedView(payload).scope.kind === "selected";
  const rows = view.calmarByYear;
  if (rows.length === 0) return null;
  // Flag any partial-year row — < 200 trading days means Calmar is annualised
  // from a stub and shouldn't be treated as comparable to a full-year value.
  const hasPartial = rows.some(r => r.days < 200);
  const header = (
    <header className="mb-2 border-b border-text pb-1">
      {selected ? (
        <div className="flex items-baseline gap-2">
          <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary"><Term k="calmar">Calmar</Term> by Year</h3>
          <ScopeNote text={FULL_HISTORY_NOTE} />
        </div>
      ) : (
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary"><Term k="calmar">Calmar</Term> by Year</h3>
      )}
    </header>
  );
  // Phase 237 FACT-01 (founder Q2): on a Withheld full-history view the by-year rows compound across
  // the break, and a Withheld row cannot name which year holds it, so no year row prints. The
  // note arrives as `withheldBody`, decided once in `MetricsColumn`, which this file never imports
  // (MetricsColumn imports this file, so that would be a cycle). The header and ScopeNote stay.
  if (withheldBody != null) {
    return (
      <section>
        {header}
        {withheldBody}
      </section>
    );
  }
  return (
    <section>
      {header}
      <table className="w-full text-micro">
        <thead>
          <tr className="border-b border-border/60">
            <th className="py-1 pr-2 text-left font-mono text-micro uppercase tracking-[0.14em] text-text-muted">Year</th>
            <th className="py-1 px-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted">Return</th>
            <th className="py-1 px-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted"><Term k="max_drawdown">Max DD</Term></th>
            <th className="py-1 px-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted"><Term k="calmar">Calmar</Term></th>
            <th className="py-1 pl-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted">Days</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const partial = r.days < 200;
            return (
              <tr key={r.year} className="border-b border-border/30 last:border-0">
                <td className="py-1 pr-2 font-mono text-text-2">
                  {r.year}
                  {partial && (
                    <span
                      className="ml-1 text-micro"
                      style={{ color: "var(--color-warning, #B45309)" }}
                      title={`Only ${r.days} trading days — Calmar/return for this year is based on a partial sample`}
                    >
                      ⚠
                    </span>
                  )}
                </td>
                <td className="py-1 px-2 text-right font-mono tabular-nums text-text-primary">{pctSigned(r.ret, 2)}</td>
                <td className="py-1 px-2 text-right font-mono tabular-nums text-text-primary">{pct(r.max_dd, 2)}</td>
                <td className="py-1 px-2 text-right font-mono tabular-nums text-text-primary">{ratio(r.calmar)}</td>
                <td className="py-1 pl-2 text-right font-mono tabular-nums text-text-2">{r.days}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {hasPartial && (
        <p className="mt-2 text-caption text-text-muted">
          ⚠ Years with &lt; 200 trading days are partial — Calmar values are not comparable to full-year rows.
        </p>
      )}
    </section>
  );
}

export function BootstrapCIPanel({
  wholeRecordWithheld,
  figureState = "null",
  variant = "full",
}: {
  /**
   * Phase 196 (D-04, UI-SPEC "Metric home table" and "One small-sample warning"): `"document"`
   * shows the 95% CI column only (the Point column is the sample statistic, which the KPI strip
   * owns) and leaves out the "resamples are drawn from N observations" line (the strip's note is
   * the page's one small-sample statement). `"full"` is today's panel.
   */
  variant?: "full" | "document";
  wholeRecordWithheld: boolean;
  /**
   * Phase 194 (D-04 as superseded by D-15): the rail's record-scope verdict for the annualized
   * figures, decided once in `MetricsColumn` (`gateAnnualized` over the TOTAL record, so a
   * selected range never withholds). Absent reads as the `null` state: the figures show.
   */
  figureState?: FigureState;
}) {
  // Phase 103 (MTM-04, Finding #6): the bootstrap CIs resample the strategy's own
  // daily series → follow the active basis. The reliability (low-N) gate reads the
  // resample count OFF the bootstrap payload itself (`b.n`, the basis-selected
  // series length the resamples were drawn from), NOT the cash `strategyMetrics.n`.
  // A genuinely short MTM window (MTM n<252 while cash n≥252) therefore fires the
  // warning instead of silently inheriting the cash count and suppressing it.
  // Phase 169.1 (D-27): the windowed view, so the CIs describe the selected range
  // (the active view by reference at full history). A withheld window (W1) carries
  // NaN figures and no resamples: the figures read "—" and neither the low-N
  // warning nor the resample footer is shown, since no bootstrap ran.
  const { view } = useWindowedView(usePayload());
  // Plan 15 (D-15 extended again): on a Withheld full-history row the resamples are drawn from the
  // whole record, which compounds across the break the rail's Withheld note names, so the panel
  // renders the SAME form a withheld window does. The gate is decided once in `MetricsColumn` and
  // passed in: this panel never decides "Withheld" for itself.
  // Phase 194 (D-04, D-13): when the TOTAL record fails D-15's gate, Sharpe and Sortino (the two
  // annualized ratios) read the existing withheld form and their sparklines are not drawn; Max
  // Drawdown is not annualized, so its row, interval and sparkline stay.
  const annualizedWithheld = !wholeRecordWithheld && figureState === "withheld";
  const base = wholeRecordWithheld ? withheldBootstrapCI(view.bootstrapCI.n) : view.bootstrapCI;
  const b = annualizedWithheld
    ? { ...base, sharpe: withheldBootstrapCI(base.n).sharpe, sortino: withheldBootstrapCI(base.n).sortino }
    : base;
  const withheld = wholeRecordWithheld || view.withheld != null;
  const lowN = !withheld && b.n < 252;
  // A resample with no Sharpe (no dispersion) or no Sortino (no losing day) is
  // dropped, not counted as 0 (founder decision D7). Say how many were used
  // whenever that is fewer than all of them (review round 2, SFH-R2-M2). A
  // payload cached before `n_valid` existed reads as "all of them".
  const sharpeUsed = b.sharpe.n_valid ?? b.n_resamples;
  const sortinoUsed = b.sortino.n_valid ?? b.n_resamples;
  const droppedNote = (
    [
      ["Sharpe", sharpeUsed],
      ["Sortino", sortinoUsed],
    ] as const
  )
    // A withheld ratio has no resamples by design, so it is not "dropped" resamples.
    .filter(([, used]) => !annualizedWithheld && used < b.n_resamples)
    .map(([label, used]) =>
      // None survived: say so plainly, as degenerateNote does, never "from 0 of
      // 2,000 resamples (the rest have no …)" (review round 3 IN3-01).
      used === 0
        ? `no resample has a ${label}`
        : `${label} from ${intl(used)} of ${intl(b.n_resamples)} resamples (the rest have no ${label})`,
    );
  return (
    <section>
      <header className="mb-2 border-b border-text pb-1">
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary"><Term k="bootstrap_ci">Bootstrap 95% Confidence</Term></h3>
      </header>
      {lowN && variant === "full" && (
        // Phase 194 (D-13, A-194-D13-01): a short-record warning, so it is muted with no glyph;
        // the trigger and the words are unchanged.
        <p className="mb-2 text-caption text-text-muted">
          Bootstrap resamples are drawn from {b.n} observations.
          CI width is wide and may understate true uncertainty below 252 days (1 year).
        </p>
      )}
      <table className="w-full text-micro">
        <thead>
          <tr className="border-b border-border/60">
            <th className="py-1 pr-2 text-left font-mono text-micro uppercase tracking-[0.14em] text-text-muted">Metric</th>
            {variant === "full" && (
              <th className="py-1 px-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted">Point</th>
            )}
            <th className="py-1 pl-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted">95% CI</th>
          </tr>
        </thead>
        <tbody>
          <Row label="Sharpe" term="sharpe" point={variant === "full" ? ratio(b.sharpe.point) : null} ci={`[${ratio(b.sharpe.lo)}, ${ratio(b.sharpe.hi)}]`} />
          <Row label="Sortino" term="sortino" point={variant === "full" ? ratio(b.sortino.point) : null} ci={`[${ratio(b.sortino.lo)}, ${ratio(b.sortino.hi)}]`} />
          <Row label="Max Drawdown" term="max_drawdown" point={variant === "full" ? pct(b.max_dd.point, 2) : null} ci={`[${pct(b.max_dd.lo, 2)}, ${pct(b.max_dd.hi, 2)}]`} />
        </tbody>
      </table>

      {/* Resample-distribution sparklines — show the SHAPE of the bootstrap
          density, not just the CI bounds. Sharpe = primary (accent), Sortino
          + Max-DD stacked below in muted tones. */}
      <div className="mt-3 flex flex-col gap-2.5" data-testid="bootstrap-sparklines">
        {!annualizedWithheld && (
          <>
            <BootHist title="Sharpe" term="sharpe" hist={b.sharpe.hist} point={b.sharpe.point} ci={[b.sharpe.lo, b.sharpe.hi]} fmt={n => ratio(n)} nValid={sharpeUsed} nTotal={b.n_resamples} accent />
            <BootHist title="Sortino" term="sortino" hist={b.sortino.hist} point={b.sortino.point} ci={[b.sortino.lo, b.sortino.hi]} fmt={n => ratio(n)} nValid={sortinoUsed} nTotal={b.n_resamples} />
          </>
        )}
        <BootHist title="Max DD" term="max_drawdown" hist={b.max_dd.hist} point={b.max_dd.point} ci={[b.max_dd.lo, b.max_dd.hi]} fmt={n => pct(n)} />
      </div>

      {!withheld && (
        <p className="mt-2 text-caption text-text-muted">
          {intl(b.n_resamples)} stationary block-bootstrap resamples · {b.block_len}-day block length · 95% CI
          {droppedNote.map(note => ` · ${note}`).join("")}
        </p>
      )}
    </section>
  );
}

function BootHist({
  title,
  term,
  hist,
  point,
  ci,
  fmt,
  nValid,
  nTotal,
  accent,
}: {
  title: string;
  /** The registry term the title names; the title renders through `Term` (Phase 201 plan 09, D-01). */
  term?: TermKey;
  hist: { lo: number; hi: number; bins: number[] };
  point: number;
  ci: [number, number];
  fmt: (n: number) => string;
  /** Resamples that have this metric, out of `nTotal`; both omitted = all of them. */
  nValid?: number;
  nTotal?: number;
  accent?: boolean;
}) {
  const { ref, width } = useChartWidth(380);
  const H = 36;
  const PAD = { left: 4, right: 4, top: 4, bottom: 10 };
  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const degenerate = hist.bins.length === 0 || hist.hi === hist.lo;
  // An absent value (NaN, or null after a JSON cache round-trip) is "—": the
  // Sharpe of a series with no dispersion, or a Sharpe CI with too few
  // resamples that have one (founder decision D7, 2026-09-26). `fmt` is only
  // ever called on a finite number.
  const show = (v: number | null) => (v != null && Number.isFinite(v) ? fmt(v) : "—");
  const ciKnown = Number.isFinite(ci[0]) && Number.isFinite(ci[1]);
  const maxCount = degenerate ? 1 : Math.max(1, ...hist.bins);
  const barW = degenerate ? 0 : plotW / hist.bins.length;
  const span = hist.hi - hist.lo;
  const X = (v: number) => (span > 0 ? PAD.left + ((v - hist.lo) / span) * plotW : PAD.left + plotW / 2);
  const color = accent ? "var(--color-accent)" : "var(--color-text-muted)";
  if (degenerate) {
    if (!Number.isFinite(point)) {
      return (
        <div>
          <div className="flex items-baseline justify-between text-micro font-mono uppercase tracking-[0.14em] text-text-muted">
            <span>{term ? <Term k={term}>{title}</Term> : title}</span>
            <span className="normal-case tracking-normal text-text-muted">—</span>
          </div>
          <div className="h-[36px]" aria-hidden="true" />
        </div>
      );
    }
    return (
      <div>
        <div className="flex items-baseline justify-between text-micro font-mono uppercase tracking-[0.14em] text-text-muted">
          <span>{term ? <Term k={term}>{title}</Term> : title}</span>
          <span className="normal-case tracking-normal text-text-muted">no variance</span>
        </div>
        <div className="h-[36px] flex items-center justify-center text-caption text-text-muted">
          {degenerateNote(title, nValid, nTotal, fmt(point))}
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="flex items-baseline justify-between text-micro font-mono uppercase tracking-[0.14em] text-text-muted">
        <span>{term ? <Term k={term}>{title}</Term> : title}</span>
        <span className="normal-case tracking-normal">
          <span className="text-text-2">{show(ci[0])}</span> ·{" "}
          <span className="text-text-primary font-semibold">{show(point)}</span> ·{" "}
          <span className="text-text-2">{show(ci[1])}</span>
        </span>
      </div>
      <ResponsiveChartFrame ref={ref} width={width} height={H} atWidth role="img" aria-label={`${title} bootstrap distribution`}>
        {/* CI shaded band (omitted when the interval is absent) */}
        {ciKnown && (
          <rect
            x={X(ci[0])}
            y={PAD.top}
            width={Math.max(0, X(ci[1]) - X(ci[0]))}
            height={plotH}
            fill={color}
            fillOpacity={0.08}
          />
        )}
        {hist.bins.map((c, i) => {
          if (c === 0) return null;
          const h = (c / maxCount) * plotH;
          return (
            <rect
              key={i}
              x={PAD.left + i * barW + 0.5}
              y={PAD.top + plotH - h}
              width={Math.max(0, barW - 1)}
              height={h}
              fill={color}
              fillOpacity={0.6}
            />
          );
        })}
        {/* Point estimate vertical line (omitted when the point is absent) */}
        {Number.isFinite(point) && (
          <line
            x1={X(point)}
            x2={X(point)}
            y1={PAD.top}
            y2={PAD.top + plotH + 2}
            stroke="var(--color-text-primary)"
            strokeWidth={1.4}
          />
        )}
      </ResponsiveChartFrame>
    </div>
  );
}

/**
 * The line under a no-variance histogram. "all resamples produced X" is true
 * only when every resample has the metric (IN-01, review round 2). When some
 * were dropped (no Sharpe or no Sortino, D7) it names how many the value rests
 * on, and when none has it, it says so.
 */
function degenerateNote(title: string, nValid: number | undefined, nTotal: number | undefined, shown: string): string {
  if (nValid == null || nTotal == null || nValid >= nTotal) return `all resamples produced ${shown}`;
  if (nValid === 0) return `no resample has a ${title}`;
  return `all ${intl(nValid)} of ${intl(nTotal)} resamples with a ${title} produced ${shown}`;
}

/** `point` is `null` for the CI-only (document) variant: no Point cell is rendered. */
function Row({ label, term, point, ci }: { label: string; term?: TermKey; point: string | null; ci: string }) {
  return (
    <tr className="border-b border-border/30 last:border-0">
      <td className="py-1 pr-2 text-text-2">{term ? <Term k={term}>{label}</Term> : label}</td>
      {point !== null && <td className="py-1 px-2 text-right font-mono tabular-nums text-text-primary">{point}</td>}
      <td className="py-1 pl-2 text-right font-mono tabular-nums text-text-2">{ci}</td>
    </tr>
  );
}
