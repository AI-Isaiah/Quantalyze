/**
 * Tint and ink for a small tinted chip, one pair per meaning (Phase 312 UIKIT).
 * Each pair is at least 4.5:1 on a white surface; `tests/a11y/badge-contrast.test.ts`
 * reads this file and asserts it. A heavier tint fails: negative is 4.47:1 at /5.
 *
 * Meaning, per DESIGN.md: positive = success, warning = recoverable, negative =
 * permanent failure, accent = verified or action, neutral = steady state.
 */
export const TONE_CHIP = {
  positive: "bg-positive/5 text-positive",
  warning: "bg-warning/5 text-warning",
  negative: "bg-negative/4 text-negative",
  accent: "bg-accent/10 text-accent",
  neutral: "bg-badge-other/10 text-text-secondary",
} as const;

export type Tone = keyof typeof TONE_CHIP;
