import { cn } from "@/lib/utils";
import { labelOf } from "@/lib/display-labels";
import { TONE_CHIP, type Tone } from "@/lib/design-tokens/tone";

// Phase 199 CONTRAST: tone TEXT is picked so it reaches >= 4.5:1 on its own
// token tint over white. The hue is carried by the tint, not the ink: the raw
// badge tokens (indigo, violet, pink, grey, amber) are 1.99-4.27:1 on their own
// /10 tint, so those tones read text-text-secondary (or text-warning for the
// amber ones). Pinned by tests/a11y/badge-contrast.test.ts.
const colorMap: Record<string, string> = {
  "Long-Only": "bg-badge-directional/10 text-badge-directional",
  "Short-Only": "bg-badge-bidirectional/10 text-text-secondary",
  "Long-Short": "bg-badge-directional/10 text-badge-directional",
  "Market Neutral": "bg-badge-market-neutral/10 text-warning",
  "Delta Neutral": "bg-badge-delta-neutral/10 text-text-secondary",
  Arbitrage: "bg-badge-arbitrage/10 text-text-secondary",
  Other: "bg-badge-other/10 text-text-secondary",
};

const statusMap: Record<string, string> = {
  published: TONE_CHIP.positive,
  draft: TONE_CHIP.neutral,
  pending_review: TONE_CHIP.warning,
  archived: TONE_CHIP.neutral,
  // Phase 149 Delta 3: `private` is a real strategy status. It is a neutral,
  // owner-chosen state, so it takes the ink `archived` uses (DESIGN.md
  // semantic-color gate: never red or amber for a non-error status).
  private: TONE_CHIP.neutral,
  // contact_request statuses
  pending: TONE_CHIP.warning,
  intro_made: TONE_CHIP.accent,
  completed: TONE_CHIP.positive,
  declined: TONE_CHIP.negative,
};

// Exported so display-labels.test.ts can check its key set against the
// strategies_status_check and contact_requests_status_check CHECK sets.
export const statusLabelMap: Record<string, string> = {
  published: "Published",
  draft: "Draft",
  pending_review: "Pending review",
  archived: "Archived",
  // Phase 149 Delta 3 — see statusMap above.
  private: "Private",
  // contact_request statuses
  pending: "Pending",
  intro_made: "Intro made",
  completed: "Completed",
  declined: "Declined",
};

interface BadgeProps {
  label: string;
  type?: "strategy" | "status";
  /** For a word outside the two maps: `label` prints as given, in this tone. */
  tone?: Tone;
  className?: string;
}

/**
 * DESIGN.md badge: 4px radius, uppercase micro type. The caps are CSS only, so the
 * text stays sentence case for a screen reader and for copy and paste. Shared with
 * `OwnershipTag` and `YoursChip`, which sit in the same row.
 */
export const BADGE_ANATOMY =
  "inline-flex items-center rounded-sm px-2 py-0.5 text-fixed-11 font-medium uppercase tracking-wide";

export function Badge({ label, type = "strategy", tone, className = "" }: BadgeProps) {
  const styles = tone
    ? TONE_CHIP[tone]
    : type === "status"
      ? statusMap[label] ?? statusMap.draft
      : colorMap[label] ?? colorMap.Other;

  // A status outside the map reads "Unknown status", never the raw key.
  const displayLabel =
    type === "status" && !tone ? labelOf(statusLabelMap, label, "Unknown status") : label;

  return (
    <span
      className={cn(BADGE_ANATOMY, styles, className)}
    >
      {displayLabel}
    </span>
  );
}
