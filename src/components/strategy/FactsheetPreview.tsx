import { Sparkline } from "@/components/charts/Sparkline";
import { formatDay } from "@/lib/utils";
import { Eyebrow } from "@/components/ui/Eyebrow";
import { Term } from "@/components/ui/Term";
import type { TermKey } from "@/lib/glossary";

/**
 * Shared factsheet hero-metric panel. Takes preformatted strings so
 * demo seeds and real analytics can share the same component without
 * the demo side having to fake the full StrategyAnalytics shape.
 * Renders 6 metrics in a single shared-axis row (DESIGN.md anti-pattern
 * against 3x2 rounded cards).
 *
 * `verificationState` controls the header badge:
 *   - "verified" (default): "Verified by Quantalyze" in accent. Used
 *     on /for-quants (seeded) and /factsheet/[id] (approved).
 *   - "pending": "Submitted for review" in muted text. Used after
 *     wizard SubmitStep fires finalize.
 *   - "draft": "Draft preview · pending review" in muted text. Used
 *     inside the wizard SyncPreviewStep before admin review.
 */
export interface FactsheetPreviewMetric {
  label: string;
  /** Preformatted value string (e.g., "+24.3%", "1.82", "—"). */
  value: string;
  /** Optional qualitative suffix (e.g., "Strong", "Modest"). */
  qualifier?: string;
  /**
   * Phase 201 D-01 (plan 201-19): the registry key of a label that is a registered term. When
   * set, the label renders through `Term` (definition on hover and focus) and keeps its text.
   * Absent: the label prints plain, so every other caller is unchanged.
   */
  term?: TermKey;
}

export type FactsheetVerificationState = "draft" | "pending" | "verified";

export interface FactsheetPreviewProps {
  /** Strategy display name — shown in the header. Pass the displayed name: the strategy's name when the viewer can see it (D-09), else its codename. */
  strategyName: string;
  /** Strategy types + markets blurb, e.g. "SMA crossover · BTC, ETH". */
  subtitle?: string;
  /** Six metric tiles in a single row. The design system expects exactly six. */
  metrics: FactsheetPreviewMetric[];
  /** Raw return series for the equity sparkline. Omit to hide the sparkline. */
  sparklineReturns?: number[] | null;
  /** ISO timestamp shown as "computed" metadata. */
  computedAt?: string | null;
  /** When true, renders a "Sample Strategy (Demo Data)" caption below the panel. */
  sampleLabel?: string;
  /**
   * Trust/verification state shown in the header badge. Defaults to
   * "verified" so existing /for-quants and /factsheet/[id] callers
   * render unchanged. Wizard SyncPreviewStep passes "draft".
   */
  verificationState?: FactsheetVerificationState;
  /**
   * Phase 194.1 plan 08 (B6, 2026-11-08; 194 D-15 and the UI-SPEC panel idiom): the ONE muted
   * note under the metric row - the withheld reason when annualised tiles print a dash, or
   * the short-track qualifier when they print their stored value. The caller decides it (it
   * owns the record); this component only places it. Absent or empty renders nothing, so
   * every other caller is unchanged.
   */
  figureNote?: string | null;
}

interface VerificationBadgeStyle {
  headline: string;
  caption: string;
  className: string;
}

function resolveBadge(
  state: FactsheetVerificationState,
  computedAt: string | null | undefined,
): VerificationBadgeStyle {
  const dateLabel = computedAt
    ? `Data from exchange API · ${formatDay(computedAt)}`
    : null;

  if (state === "draft") {
    return {
      headline: "Draft preview · pending review",
      caption:
        dateLabel ?? "Computed from your exchange trades — not yet admin-reviewed",
      className: "text-text-muted",
    };
  }

  if (state === "pending") {
    return {
      headline: "Submitted for review",
      caption: dateLabel ?? "Awaiting founder approval",
      className: "text-text-muted",
    };
  }

  // "verified" — the historic default. Preserves /for-quants exactly.
  return {
    headline: "Verified by Quantalyze",
    caption: dateLabel ?? "",
    className: "text-accent",
  };
}

export function FactsheetPreview({
  strategyName,
  subtitle,
  metrics,
  sparklineReturns,
  computedAt,
  sampleLabel,
  verificationState = "verified",
  figureNote,
}: FactsheetPreviewProps) {
  const badge = resolveBadge(verificationState, computedAt ?? null);

  return (
    <div className="border border-border bg-surface">
      {/* Header: name + subtitle + verified badge */}
      <div className="flex flex-col gap-3 border-b border-border px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6">
        <div>
          <h3 className="font-display text-lg text-text-primary [overflow-wrap:anywhere]">{strategyName}</h3>
          {subtitle && (
            <p className="mt-0.5 text-caption text-text-muted">{subtitle}</p>
          )}
        </div>
        <div className="sm:shrink-0 sm:text-right">
          <p
            className={`text-caption font-semibold ${badge.className}`}
            data-testid="factsheet-verification-badge"
            data-verification-state={verificationState}
          >
            {badge.headline}
          </p>
          {badge.caption && (
            <p className="text-caption text-text-muted">{badge.caption}</p>
          )}
        </div>
      </div>

      {/* Metrics: single shared-axis row, hairline column dividers */}
      {/* gap-px over the border colour draws the lines between cells in both directions. */}
      <div className="grid grid-cols-2 gap-px bg-border md:grid-cols-6">
        {metrics.map((m) => (
          <div key={m.label} className="bg-surface px-4 py-4">
            <Eyebrow track="tight">
              {m.term ? <Term k={m.term}>{m.label}</Term> : m.label}
            </Eyebrow>
            <p className="mt-1 font-metric text-lg font-semibold text-text-primary">
              {m.value}
            </p>
            {m.qualifier && (
              <p className="mt-0.5 text-caption text-text-muted">{m.qualifier}</p>
            )}
          </div>
        ))}
      </div>

      {/* Panel figure note (194.1 B6): one line, only when the caller passes one */}
      {figureNote && (
        <p
          data-testid="factsheet-preview-figure-note"
          className="border-t border-border px-4 py-2 text-caption text-text-muted sm:px-6"
        >
          {figureNote}
        </p>
      )}

      {/* Equity sparkline — full-width under the metric row */}
      {sparklineReturns && sparklineReturns.length > 1 && (
        <div className="border-t border-border px-4 py-4 sm:px-6">
          <Eyebrow track="tight" className="mb-2">
            Equity curve
          </Eyebrow>
          <Sparkline
            data={sparklineReturns}
            width={720}
            height={64}
            color="#1B6B5A"
            className="w-full"
          />
        </div>
      )}

      {/* Sample-data caption */}
      {sampleLabel && (
        <div className="border-t border-border bg-page px-4 py-3 sm:px-6">
          <p className="text-caption text-text-muted">{sampleLabel}</p>
        </div>
      )}
    </div>
  );
}
