import type { ComputedMetrics } from "@/lib/scenario";
import type { CoverageWindow } from "@/lib/scenario-window";
import { formatDay } from "@/lib/utils";

/**
 * BlendHeader (COVERAGE-03) — the phase's PRIMARY visual anchor.
 *
 * Presentation-only. Reads the engine's honest membership axis
 * (`member_count` / `effective_start` / `effective_end`) and states the blend
 * plainly. It NEVER counts the coverage-eligible axis or re-derives membership —
 * the divisor is `member_count` by construction (BLEND-06); recounting would
 * risk a divisor desync (Pitfall 1), which the coverageEligible↔member_ids
 * dev cross-check in ScenarioComposer exists to catch.
 *
 * Honest degrade order (LOCKED, 58-UI-SPEC §Copywriting Contract — verbatim):
 *   N === 0 → "No strategies span the selected window"
 *   N >= 1 with no effective window (Phase 167.1.2 SC-4, the engine's
 *           zero-weight-mass empty shape) → "No weight on the selected
 *           strategies — not a blend"
 *   N === 1 → "1 strategy — not a blend"
 *   else    → "Mean of {N} strategies · {formatDay(effStart)} – {formatDay(effEnd)}"
 *             (+ " · window truncated from full range" when the effective window
 *              is narrower than the union of the selected set)
 *   F-11 (founder 2026-11-11) and UI-SPEC Interaction contract 5 supersede the
 *   58-UI-SPEC verbatim range for the dates only: each bound prints through
 *   `formatDay` (`Jun 15, 2022`), joined by space, en dash, space. The
 *   `truncated` compare below stays on the engine's ISO bounds.
 *
 * Non-blocking live region: this is a polite status region, never an assertive
 * one. Numbers + dates render in Geist Mono (`font-mono tabular-nums`) per
 * DESIGN.md "all numbers use Geist Mono".
 */
export interface BlendHeaderProps {
  /** Engine output — the sole source of the member count + effective window. */
  metrics: ComputedMetrics;
  /**
   * Union of the selected set's coverage spans (`fullRangeWindow` in the
   * composer). Drives the "truncated from full range" note; may be null when
   * no strategy is selected.
   */
  unionSpan: CoverageWindow | null;
  /**
   * 311 D-04: selected strategies that are NOT in these figures (still loading, no
   * data, or outside the window). Counted by the composer; named in its own lists.
   */
  leftOutCount?: number;
  /**
   * 311 D-04: engine members that have no returns at all. Only the union path (no
   * common period) lists them; they are in no figure, so they are not in N.
   */
  emptyMemberCount?: number;
}

export function BlendHeader({
  metrics,
  unionSpan,
  leftOutCount = 0,
  emptyMemberCount = 0,
}: BlendHeaderProps) {
  const n = (metrics.member_count ?? 0) - emptyMemberCount;
  const effStart = metrics.effective_start;
  const effEnd = metrics.effective_end;

  // Lexicographic "YYYY-MM-DD" compare (never JS Date): the effective window is
  // truncated when it is narrower than the selected-set union on either bound.
  const truncated =
    unionSpan != null &&
    effStart != null &&
    effEnd != null &&
    (effStart > unionSpan.start || effEnd < unionSpan.end);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="scenario-blend-header"
      data-degrade-id="scenario.blend-header"
      className="text-fixed-13 font-medium text-text-secondary"
    >
      {n === 0 ? (
        "No strategies span the selected window"
      ) : effStart == null || effEnd == null ? (
        // Phase 167.1.2 SC-4: members exist but the engine returned no window,
        // which on this path is its zero-weight-mass empty shape. Saying
        // "Mean of N strategies · –" would claim a blend that does not exist.
        "No weight on the selected strategies — not a blend"
      ) : n === 1 ? (
        // N=1 degrade note is the quieter regular tier (58-UI-SPEC §Typography);
        // rendered as one text node so the verbatim copy stays a single string.
        <span className="text-fixed-11 font-normal text-text-muted">
          1 strategy — not a blend
        </span>
      ) : (
        <span>
          Mean of{" "}
          <span className="font-mono tabular-nums">{n}</span> strategies ·{" "}
          <span className="font-mono tabular-nums">{formatDay(effStart)}</span>
          {" – "}
          <span className="font-mono tabular-nums">{formatDay(effEnd)}</span>
          {truncated ? (
            <span className="text-fixed-11 font-normal text-text-muted">
              {" · window truncated from full range"}
            </span>
          ) : null}
        </span>
      )}
      {n > 0 && leftOutCount > 0 ? (
        <span className="text-fixed-11 font-normal text-text-muted">
          {` · ${leftOutCount} selected ${leftOutCount === 1 ? "strategy" : "strategies"} not included`}
        </span>
      ) : null}
    </div>
  );
}
