import { DegradeLine } from "@/components/degrade/DegradeLine";
import { degradeSegments } from "@/lib/degrade-warnings";
import type { RecomputeNoteLine } from "@/lib/recompute-state";

/**
 * Phase 294 KEYREMOVAL (KEY-01, UI-SPEC S8.4): says which key removals and reconnects the
 * figures on screen do not include yet, one line per change in the order given.
 *
 * It decides nothing: which lines exist, and in what state, is `buildRecomputeNotes`. A
 * polite status, never an alert or a spinner (DESIGN.md: role=alert is for blocking errors).
 */
export function RecomputeNote({ lines }: { lines: RecomputeNoteLine[] | null }) {
  if (!lines || lines.length === 0) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="recompute-note"
      className="mt-3 mb-3 px-1 text-sm text-text-secondary [overflow-wrap:anywhere]"
    >
      {lines.map((line) => {
        const args = {
          label: line.keyLabel,
          action: line.action,
          changedAt: line.changedAt,
          figuresAt: line.figuresComputedAt,
          time: line.scheduleTimeUtc,
          day: line.nextRunDay,
        };
        // Two literal ids, one per state: the degrade scan reads ids as written.
        return line.state === "failed" ? (
          <DegradeLine
            key={line.keyId}
            id="allocation.recompute.failed"
            element="p"
            segments={degradeSegments("allocation.recompute.failed", args)}
          />
        ) : (
          <DegradeLine
            key={line.keyId}
            id="allocation.recompute.pending"
            element="p"
            segments={degradeSegments("allocation.recompute.pending", args)}
          />
        );
      })}
    </div>
  );
}
