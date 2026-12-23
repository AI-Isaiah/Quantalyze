/**
 * The one keyboard focus ring (Phase 312 UIKIT). Solid accent is 6.4:1 on white;
 * the `ring-accent/50` and `/20` forms it replaces measured 2.2:1 and 1.35:1,
 * below the 3:1 that WCAG 1.4.11 asks of a focus indicator.
 *
 * `FOCUS_RING` sits outside the control with a 2px gap, so it stays visible around
 * an accent-filled button. Use `FOCUS_RING_INSET` where an `overflow-hidden`
 * ancestor would clip it.
 */
export const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2";

export const FOCUS_RING_INSET =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent";
